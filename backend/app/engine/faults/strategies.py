"""Fault strategy catalog and Playwright-backed execution implementations."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Any

from playwright.async_api import Route

from backend.app.core.config import is_loopback_url
from backend.app.database.store import FaultlineStore
from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.verification.verifier import (
    OracleSnapshot,
    evaluate_experiment_invariant,
    query_sandbox_oracle,
)
from backend.app.models.domain import (
    ExperimentName,
    FaultStrategyMetadata,
    SandboxMode,
    VerificationResult,
)

STRATEGY_CATALOG: dict[ExperimentName, FaultStrategyMetadata] = {
    "baseline_normal": FaultStrategyMetadata(
        name="baseline_normal",
        title="Baseline Normal Order Submission",
        description="Submits a single order without fault injection to verify normal workflow and persistence.",
        injection_point="none",
        preconditions=["Sandbox UI loads with a valid client logical_operation_id"],
        execution_logic="Fill form -> Submit once -> Wait for confirmation -> Query oracle",
        expected_invariant="one_order_per_logical_operation (actual_count == 1)",
    ),
    "post_commit_response_loss": FaultStrategyMetadata(
        name="post_commit_response_loss",
        title="Post-Commit Response Loss (Signature Experiment)",
        description=(
            "Allows the order POST request to reach the server and commit to SQLite, then aborts the HTTP "
            "response before delivery to the browser, triggering an ambiguous failure and user retry with the "
            "same logical_operation_id."
        ),
        injection_point="POST /api/{mode}/orders response delivery to browser",
        preconditions=[
            "First request reaches server and commits at least 1 order to SQLite before fault abort",
            "Browser observes ambiguous network error and renders retry control",
            "User retries using identical logical_operation_id",
        ],
        execution_logic=(
            "Submit order -> route.fetch() commits on server -> verify oracle count >= 1 -> "
            "route.abort('failed') -> capture error screenshot -> disable fault -> click Retry -> verify final oracle count"
        ),
        expected_invariant="one_order_per_logical_operation (actual_count == 1)",
    ),
    "pre_request_interruption": FaultStrategyMetadata(
        name="pre_request_interruption",
        title="Pre-Request Network Interruption",
        description=(
            "Aborts the order POST request before it reaches the server, verifies zero committed records, "
            "then restores connectivity and retries the exact same logical operation."
        ),
        injection_point="POST /api/{mode}/orders prior to server dispatch",
        preconditions=[
            "Request is aborted before reaching server",
            "Oracle confirms 0 committed orders during fault",
        ],
        execution_logic=(
            "Submit order -> route.abort('internetdisconnected') without forwarding -> "
            "verify oracle count == 0 -> disable fault -> click Retry -> verify oracle count == 1"
        ),
        expected_invariant="aborted_before_delivery_no_commit (0 during fault, 1 after retry)",
    ),
    "delayed_response": FaultStrategyMetadata(
        name="delayed_response",
        title="Bounded Delayed Server Response",
        description=(
            "Forwards the real order POST to the server, holds response delivery for a bounded delay (ms), "
            "then fulfills the real response to verify client patience and single-commit consistency."
        ),
        injection_point="POST /api/{mode}/orders response delivery delay",
        preconditions=["Bounded delay > 0ms applied before fulfilling response"],
        execution_logic=(
            "Submit order -> route.fetch() -> sleep bounded delay -> route.fulfill(real_response) -> verify oracle count == 1"
        ),
        expected_invariant="delayed_response_single_commit (actual_count == 1)",
    ),
    "repeated_submission": FaultStrategyMetadata(
        name="repeated_submission",
        title="Accidental Double / Repeated Submission",
        description=(
            "Triggers two rapid submissions of the exact same logical_operation_id in the browser "
            "to evaluate whether backend database uniqueness protects against double-submit duplication."
        ),
        injection_point="Browser submit trigger dispatched twice consecutively",
        preconditions=["At least 2 POST /api/{mode}/orders requests dispatched with identical logical_operation_id"],
        execution_logic=(
            "Fill form -> dispatch 2 rapid clicks on Submit -> await both responses -> verify oracle count == 1"
        ),
        expected_invariant="one_order_per_logical_operation (actual_count == 1)",
    ),
    "refresh_during_operation": FaultStrategyMetadata(
        name="refresh_during_operation",
        title="Browser Page Refresh During In-Flight Operation",
        description=(
            "Refreshes the browser immediately after the order POST commits on the server but before the UI "
            "processes confirmation, then submits a recovery attempt with the preserved logical_operation_id."
        ),
        injection_point="Browser page reload while order response is pending",
        preconditions=[
            "Initial POST commits on server before page reload completes",
            "Browser reloads page and retains logical_operation_id via sessionStorage",
        ],
        execution_logic=(
            "Submit order -> route.fetch() commits on server -> page.reload() drops UI state -> "
            "re-submit recovery order -> verify oracle count == 1"
        ),
        expected_invariant="one_order_per_logical_operation (actual_count == 1)",
    ),
}


@dataclass
class StrategyExecutionOutcome:
    """Raw structured output returned by executing a fault strategy."""

    logical_operation_id: str
    verification: VerificationResult
    actual_outcome: str
    mid_fault_snapshot: OracleSnapshot | None
    final_snapshot: OracleSnapshot


def _save_oracle_evidence(
    *,
    run_id: str,
    store: FaultlineStore,
    filename: str,
    label: str,
    snapshot: OracleSnapshot,
) -> str:
    run_dir = store.run_artifacts_dir(run_id)
    (run_dir / filename).write_text(
        json.dumps(
            {
                "mode": snapshot.mode,
                "run_id": snapshot.run_id,
                "logical_operation_id": snapshot.logical_operation_id,
                "committed_count": snapshot.committed_count,
                "orders": snapshot.orders,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    item = store.register_evidence(
        run_id,
        kind="oracle_snapshot",
        label=label,
        filename=filename,
        content_type="application/json",
        metadata={"committed_count": snapshot.committed_count},
    )
    return item.evidence_id


async def execute_strategy(
    *,
    run_id: str,
    experiment: ExperimentName,
    sandbox_mode: SandboxMode,
    sandbox_base_url: str,
    item_name: str,
    quantity: int,
    customer_note: str,
    delay_ms: int,
    session: BrowserSession,
    store: FaultlineStore,
    started_monotonic: float,
) -> StrategyExecutionOutcome:
    """Execute one of the controlled experiments in an isolated BrowserSession."""
    import time

    assert session.page is not None
    page = session.page

    logical_op_id = await session.open_sandbox(sandbox_base_url, sandbox_mode)
    store.update_run(run_id, logical_operation_id=logical_op_id)
    await session.fill_order_form(
        item_name=item_name,
        quantity=quantity,
        customer_note=customer_note,
    )
    await session.collector.capture_screenshot(
        page, label="01 Initial populated order form", filename="01_initial_form.png"
    )

    mid_fault_snapshot: OracleSnapshot | None = None
    fault_injected = False
    retry_attempted = False
    browser_observed_error = False
    delay_applied_ms: int | None = None
    submissions_dispatched = 0
    refresh_executed = False

    if experiment == "baseline_normal":
        store.append_event(
            run_id,
            phase="browser",
            event_type="submit_order",
            message="Submitting normal baseline order without fault injection",
        )
        await page.locator('[data-testid="submit-order-btn"]').click()
        submissions_dispatched = 1
        ui_state = await session.wait_for_terminal_status()
        store.append_event(
            run_id,
            phase="browser",
            event_type="ui_terminal_state",
            message=f"Browser reached {ui_state['status']}: {ui_state['headline']}",
            data=ui_state,
        )
        await session.collector.capture_screenshot(
            page, label="02 Baseline confirmation", filename="02_baseline_result.png"
        )

    elif experiment == "post_commit_response_loss":
        fault_active = True
        server_commit_status: dict[str, Any] = {}

        async def _intercept_post_commit(route: Route) -> None:
            nonlocal fault_active, fault_injected, submissions_dispatched
            req = route.request
            if not is_loopback_url(req.url):
                await route.abort("blockedbyclient")
                return
            if req.method == "POST" and fault_active:
                fault_active = False
                submissions_dispatched += 1
                store.append_event(
                    run_id,
                    phase="fault",
                    event_type="intercept_post_commit_start",
                    message="Intercepted POST order request; forwarding to server via route.fetch()",
                    data={"url": req.url},
                )
                real_response = await route.fetch()
                server_commit_status["status"] = real_response.status
                try:
                    server_commit_status["body"] = await real_response.json()
                except Exception:
                    server_commit_status["body"] = {}
                store.append_event(
                    run_id,
                    phase="fault",
                    event_type="server_committed_before_abort",
                    message=(
                        f"Server returned HTTP {real_response.status}; aborting response delivery to browser"
                    ),
                    data={"server_status": real_response.status},
                )
                fault_injected = True
                await route.abort("failed")
                return

            if req.method == "POST":
                submissions_dispatched += 1
            await route.fallback()

        await page.route(f"**/api/{sandbox_mode}/orders", _intercept_post_commit)

        store.append_event(
            run_id,
            phase="browser",
            event_type="submit_initial_order",
            message="Submitting order (first attempt under post-commit response-loss fault)",
        )
        await page.locator('[data-testid="submit-order-btn"]').click()
        ui_after_fault = await session.wait_for_terminal_status()
        browser_observed_error = ui_after_fault["status"] == "error"
        store.append_event(
            run_id,
            phase="browser",
            event_type="browser_ambiguous_error",
            message=f"Browser state after fault: {ui_after_fault['status']} — {ui_after_fault['headline']}",
            data=ui_after_fault,
        )
        await session.collector.capture_screenshot(
            page,
            label="02 Browser error state after post-commit response loss",
            filename="02_after_fault_error.png",
        )

        # Independent oracle check BEFORE retry!
        mid_fault_snapshot = await query_sandbox_oracle(
            sandbox_base_url=sandbox_base_url,
            mode=sandbox_mode,
            run_id=run_id,
            logical_operation_id=logical_op_id,
        )
        _save_oracle_evidence(
            run_id=run_id,
            store=store,
            filename="oracle_before_retry.json",
            label="Independent oracle snapshot after fault (before retry)",
            snapshot=mid_fault_snapshot,
        )
        store.append_event(
            run_id,
            phase="oracle",
            event_type="oracle_mid_fault_check",
            message=f"Oracle confirmed committed_count={mid_fault_snapshot.committed_count} prior to retry",
            data={"committed_count": mid_fault_snapshot.committed_count},
        )

        # Remove route interceptor and click Retry with identical logical_operation_id
        await page.unroute(f"**/api/{sandbox_mode}/orders")
        retry_btn = page.locator('[data-testid="retry-order-btn"]')
        await retry_btn.wait_for(state="visible")
        store.append_event(
            run_id,
            phase="browser",
            event_type="retry_same_operation",
            message=f"Clicking Retry with identical logical_operation_id={logical_op_id}",
        )
        retry_attempted = True
        await retry_btn.click()
        ui_after_retry = await session.wait_for_terminal_status()
        store.append_event(
            run_id,
            phase="browser",
            event_type="ui_after_retry",
            message=f"Browser state after retry: {ui_after_retry['status']} — {ui_after_retry['headline']}",
            data=ui_after_retry,
        )
        await session.collector.capture_screenshot(
            page,
            label="03 Browser state after retry",
            filename="03_after_retry.png",
        )

    elif experiment == "pre_request_interruption":
        fault_active = True

        async def _intercept_pre_request(route: Route) -> None:
            nonlocal fault_active, fault_injected, submissions_dispatched
            req = route.request
            if not is_loopback_url(req.url):
                await route.abort("blockedbyclient")
                return
            if req.method == "POST" and fault_active:
                fault_active = False
                fault_injected = True
                submissions_dispatched += 1
                store.append_event(
                    run_id,
                    phase="fault",
                    event_type="abort_pre_request",
                    message="Aborted POST order request BEFORE reaching server (internetdisconnected)",
                    data={"url": req.url},
                )
                await route.abort("internetdisconnected")
                return
            if req.method == "POST":
                submissions_dispatched += 1
            await route.fallback()

        await page.route(f"**/api/{sandbox_mode}/orders", _intercept_pre_request)
        await page.locator('[data-testid="submit-order-btn"]').click()
        ui_after_abort = await session.wait_for_terminal_status()
        browser_observed_error = ui_after_abort["status"] == "error"
        await session.collector.capture_screenshot(
            page,
            label="02 Browser error after pre-request abort",
            filename="02_after_pre_request_abort.png",
        )

        mid_fault_snapshot = await query_sandbox_oracle(
            sandbox_base_url=sandbox_base_url,
            mode=sandbox_mode,
            run_id=run_id,
            logical_operation_id=logical_op_id,
        )
        _save_oracle_evidence(
            run_id=run_id,
            store=store,
            filename="oracle_during_pre_request_abort.json",
            label="Independent oracle snapshot after pre-request abort",
            snapshot=mid_fault_snapshot,
        )
        store.append_event(
            run_id,
            phase="oracle",
            event_type="oracle_mid_fault_check",
            message=f"Oracle confirmed committed_count={mid_fault_snapshot.committed_count} after pre-request abort",
            data={"committed_count": mid_fault_snapshot.committed_count},
        )

        await page.unroute(f"**/api/{sandbox_mode}/orders")
        retry_btn = page.locator('[data-testid="retry-order-btn"]')
        await retry_btn.wait_for(state="visible")
        retry_attempted = True
        await retry_btn.click()
        await session.wait_for_terminal_status()
        await session.collector.capture_screenshot(
            page,
            label="03 Browser state after retry recovery",
            filename="03_after_retry.png",
        )

    elif experiment == "delayed_response":
        delay_applied_ms = delay_ms
        fault_active = True

        async def _intercept_delay(route: Route) -> None:
            nonlocal fault_active, fault_injected, submissions_dispatched
            req = route.request
            if not is_loopback_url(req.url):
                await route.abort("blockedbyclient")
                return
            if req.method == "POST" and fault_active:
                fault_active = False
                submissions_dispatched += 1
                real_response = await route.fetch()
                store.append_event(
                    run_id,
                    phase="fault",
                    event_type="delaying_response",
                    message=f"Holding HTTP {real_response.status} response for {delay_ms}ms before fulfilling browser",
                    data={"delay_ms": delay_ms, "server_status": real_response.status},
                )
                await asyncio.sleep(delay_ms / 1000.0)
                fault_injected = True
                await route.fulfill(response=real_response)
                return
            await route.fallback()

        await page.route(f"**/api/{sandbox_mode}/orders", _intercept_delay)
        await page.locator('[data-testid="submit-order-btn"]').click()
        ui_state = await session.wait_for_terminal_status()
        store.append_event(
            run_id,
            phase="browser",
            event_type="ui_after_delay",
            message=f"Browser resolved after {delay_ms}ms delay: {ui_state['status']}",
            data=ui_state,
        )
        await session.collector.capture_screenshot(
            page,
            label="02 Browser state after delayed response",
            filename="02_after_delayed_response.png",
        )
        await page.unroute(f"**/api/{sandbox_mode}/orders")

    elif experiment == "repeated_submission":
        post_count = 0

        async def _count_posts(route: Route) -> None:
            nonlocal post_count
            if route.request.method == "POST":
                post_count += 1
            await route.fallback()

        await page.route(f"**/api/{sandbox_mode}/orders", _count_posts)
        submit_btn = page.locator('[data-testid="submit-order-btn"]')
        store.append_event(
            run_id,
            phase="fault",
            event_type="rapid_double_submission",
            message="Dispatching two rapid consecutive submissions with identical logical_operation_id",
        )
        await submit_btn.click()
        await submit_btn.click()
        submissions_dispatched = max(post_count, 2)
        await page.wait_for_function(
            """() => {
                const el = document.querySelector('[data-testid="order-status"]');
                return el && el.getAttribute('data-status') === 'success';
            }"""
        )
        # Allow any second in-flight response to settle
        await page.wait_for_timeout(400)
        submissions_dispatched = post_count
        await session.collector.capture_screenshot(
            page,
            label="02 Browser state after repeated submission",
            filename="02_after_repeated_submission.png",
        )
        await page.unroute(f"**/api/{sandbox_mode}/orders")

    elif experiment == "refresh_during_operation":
        commit_ready = asyncio.Event()
        release_route = asyncio.Event()

        async def _intercept_for_refresh(route: Route) -> None:
            nonlocal fault_injected, submissions_dispatched
            req = route.request
            if not is_loopback_url(req.url):
                await route.abort("blockedbyclient")
                return
            if req.method == "POST" and not fault_injected:
                submissions_dispatched += 1
                real_response = await route.fetch()
                fault_injected = True
                store.append_event(
                    run_id,
                    phase="fault",
                    event_type="server_committed_before_refresh",
                    message=f"Server committed (HTTP {real_response.status}); triggering page reload mid-response",
                    data={"server_status": real_response.status},
                )
                commit_ready.set()
                try:
                    await asyncio.wait_for(release_route.wait(), timeout=5.0)
                except asyncio.TimeoutError:
                    pass
                try:
                    await route.abort("aborted")
                except Exception:
                    pass
                return
            await route.fallback()

        await page.route(f"**/api/{sandbox_mode}/orders", _intercept_for_refresh)
        await page.locator('[data-testid="submit-order-btn"]').click()
        await asyncio.wait_for(commit_ready.wait(), timeout=10.0)
        release_route.set()
        await asyncio.sleep(0.05)
        await page.reload(wait_until="domcontentloaded")
        refresh_executed = True
        await page.unroute(f"**/api/{sandbox_mode}/orders")

        await page.wait_for_function(
            """() => {
                const el = document.querySelector('[data-testid="logical-op-id"]');
                return el && el.textContent && el.textContent.trim().startsWith('op-');
            }"""
        )
        await session.collector.capture_screenshot(
            page,
            label="02 Browser state immediately after mid-operation refresh",
            filename="02_after_refresh.png",
        )
        mid_fault_snapshot = await query_sandbox_oracle(
            sandbox_base_url=sandbox_base_url,
            mode=sandbox_mode,
            run_id=run_id,
            logical_operation_id=logical_op_id,
        )
        _save_oracle_evidence(
            run_id=run_id,
            store=store,
            filename="oracle_after_refresh.json",
            label="Independent oracle snapshot immediately after page refresh",
            snapshot=mid_fault_snapshot,
        )

        # User sees idle form after refresh without confirmation and re-submits
        await session.fill_order_form(
            item_name=item_name,
            quantity=quantity,
            customer_note=customer_note,
        )
        await page.locator('[data-testid="submit-order-btn"]').click()
        await session.wait_for_terminal_status()
        await session.collector.capture_screenshot(
            page,
            label="03 Browser state after post-refresh re-submission",
            filename="03_after_refresh_recovery.png",
        )

    else:
        raise ValueError(f"Unsupported experiment strategy: {experiment}")

    # Final independent oracle verification
    final_snapshot = await query_sandbox_oracle(
        sandbox_base_url=sandbox_base_url,
        mode=sandbox_mode,
        run_id=run_id,
        logical_operation_id=logical_op_id,
    )
    _save_oracle_evidence(
        run_id=run_id,
        store=store,
        filename="oracle_final.json",
        label="Final independent oracle database snapshot",
        snapshot=final_snapshot,
    )
    store.append_event(
        run_id,
        phase="oracle",
        event_type="oracle_final_check",
        message=f"Final oracle count={final_snapshot.committed_count} for logical_operation_id={logical_op_id}",
        data={
            "committed_count": final_snapshot.committed_count,
            "order_ids": [o["order_id"] for o in final_snapshot.orders],
        },
    )

    # Flush logs early so evidence_ids include all evidence items before verification
    log_items = session.collector.flush_logs()
    _ = log_items
    all_evidence_ids = [ev.evidence_id for ev in session.collector.evidence_items]
    duration_ms = int((time.monotonic() - started_monotonic) * 1000)

    verification = evaluate_experiment_invariant(
        run_id=run_id,
        experiment=experiment,
        final_snapshot=final_snapshot,
        evidence_ids=all_evidence_ids,
        duration_ms=duration_ms,
        mid_fault_snapshot=mid_fault_snapshot,
        fault_injected=fault_injected,
        retry_attempted=retry_attempted,
        browser_observed_error=browser_observed_error,
        delay_applied_ms=delay_applied_ms,
        submissions_dispatched=submissions_dispatched,
        refresh_executed=refresh_executed,
    )

    store.append_event(
        run_id,
        phase="verification",
        event_type="invariant_evaluated",
        message=f"Verifier outcome={verification.status.upper()} | actual_count={verification.actual_count} | {verification.details}",
        data=verification.model_dump(),
    )

    return StrategyExecutionOutcome(
        logical_operation_id=logical_op_id,
        verification=verification,
        actual_outcome=verification.details,
        mid_fault_snapshot=mid_fault_snapshot,
        final_snapshot=final_snapshot,
    )

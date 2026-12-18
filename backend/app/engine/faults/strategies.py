"""Generic fault strategy catalog and adapter-driven Playwright execution engine."""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass
from typing import Any

from playwright.async_api import Route

from backend.app.core.config import is_loopback_url
from backend.app.database.store import FaultlineStore
from backend.app.engine.adapters.base import WorkflowAdapter
from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.verification.verifier import OracleSnapshot, StateVerifier
from backend.app.models.domain import (
    ExperimentName,
    FaultStrategyMetadata,
    SandboxMode,
    VerificationResult,
)

STRATEGY_CATALOG: dict[ExperimentName, FaultStrategyMetadata] = {
    "baseline_normal": FaultStrategyMetadata(
        name="baseline_normal",
        title="Baseline Normal Operation",
        description="Submits a single operation without fault injection to verify normal workflow and persistence.",
        injection_point="none",
        preconditions=["Workflow UI loads with a valid client logical_operation_id"],
        execution_logic="Prepare inputs -> Submit once -> Wait for confirmation -> Query independent oracle",
        expected_invariant="one_record_per_logical_operation (actual_count == 1)",
    ),
    "post_commit_response_loss": FaultStrategyMetadata(
        name="post_commit_response_loss",
        title="Post-Commit Response Loss (Signature Experiment)",
        description=(
            "Allows the mutation request to reach the server and commit to SQLite, then aborts the HTTP "
            "response before delivery to the browser, triggering an ambiguous failure and user retry with the "
            "same logical_operation_id."
        ),
        injection_point="Primary mutation HTTP response delivery to browser",
        preconditions=[
            "First request reaches server and commits at least 1 record to SQLite before fault abort",
            "Browser observes ambiguous network error and renders retry/recover control",
            "User retries using identical logical_operation_id",
        ],
        execution_logic=(
            "Submit -> route.fetch() commits on server -> verify oracle count >= 1 -> "
            "route.abort('failed') -> capture error screenshot -> disable fault -> retry -> verify final oracle count"
        ),
        expected_invariant="one_record_per_logical_operation (actual_count == 1)",
    ),
    "pre_request_interruption": FaultStrategyMetadata(
        name="pre_request_interruption",
        title="Pre-Request Network Interruption",
        description=(
            "Aborts the mutation request before it reaches the server, verifies zero committed records, "
            "then restores connectivity and retries the exact same logical operation."
        ),
        injection_point="Primary mutation request prior to server dispatch",
        preconditions=[
            "Request is aborted before reaching server",
            "Oracle confirms 0 committed records during fault",
        ],
        execution_logic=(
            "Submit -> route.abort('internetdisconnected') without forwarding -> "
            "verify oracle count == 0 -> disable fault -> retry -> verify oracle count == 1"
        ),
        expected_invariant="aborted_before_delivery_no_commit (0 during fault, 1 after retry)",
    ),
    "delayed_response": FaultStrategyMetadata(
        name="delayed_response",
        title="Bounded Delayed Server Response",
        description=(
            "Forwards the real mutation request to the server, holds response delivery for a bounded delay (ms), "
            "then fulfills the real response to verify client patience and single-commit consistency."
        ),
        injection_point="Primary mutation response delivery delay",
        preconditions=["Bounded delay > 0ms applied before fulfilling response"],
        execution_logic=(
            "Submit -> route.fetch() -> sleep bounded delay -> route.fulfill(real_response) -> verify oracle count == 1"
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
        preconditions=["At least 2 mutation requests dispatched with identical logical_operation_id"],
        execution_logic=(
            "Prepare form -> dispatch 2 rapid clicks on Submit -> await responses -> verify oracle count == 1"
        ),
        expected_invariant="one_record_per_logical_operation (actual_count == 1)",
    ),
    "refresh_during_operation": FaultStrategyMetadata(
        name="refresh_during_operation",
        title="Browser Page Refresh During In-Flight Operation",
        description=(
            "Refreshes the browser immediately after the mutation commits on the server but before the UI "
            "processes confirmation, then submits a recovery attempt with the preserved logical_operation_id."
        ),
        injection_point="Browser page reload while mutation response is pending",
        preconditions=[
            "Initial mutation commits on server before page reload completes",
            "Browser reloads page and retains logical_operation_id via sessionStorage",
        ],
        execution_logic=(
            "Submit -> route.fetch() commits on server -> page.reload() drops UI state -> "
            "re-submit recovery operation -> verify oracle count == 1"
        ),
        expected_invariant="one_record_per_logical_operation (actual_count == 1)",
    ),
}


class FaultStrategy:
    """Named strategy abstraction binding metadata to adapter-driven execution."""

    def __init__(self, metadata: FaultStrategyMetadata) -> None:
        self.metadata = metadata

    async def execute(
        self,
        *,
        run_id: str,
        adapter: WorkflowAdapter,
        sandbox_mode: SandboxMode,
        sandbox_base_url: str,
        inputs: dict[str, Any],
        delay_ms: int,
        session: BrowserSession,
        store: FaultlineStore,
        started_monotonic: float,
    ) -> "StrategyExecutionOutcome":
        return await execute_strategy(
            run_id=run_id,
            experiment=self.metadata.name,
            adapter=adapter,
            sandbox_mode=sandbox_mode,
            sandbox_base_url=sandbox_base_url,
            inputs=inputs,
            delay_ms=delay_ms,
            session=session,
            store=store,
            started_monotonic=started_monotonic,
        )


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
    payload = snapshot.raw_payload or {
        "mode": snapshot.mode,
        "run_id": snapshot.run_id,
        "logical_operation_id": snapshot.logical_operation_id,
        "committed_count": snapshot.committed_count,
        "records": snapshot.orders,
    }
    (run_dir / filename).write_text(json.dumps(payload, indent=2), encoding="utf-8")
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
    adapter: WorkflowAdapter,
    sandbox_mode: SandboxMode,
    sandbox_base_url: str,
    inputs: dict[str, Any],
    delay_ms: int,
    session: BrowserSession,
    store: FaultlineStore,
    started_monotonic: float,
) -> StrategyExecutionOutcome:
    """Execute one of the controlled experiments through a generic WorkflowAdapter."""
    assert session.page is not None
    page = session.page
    cfg = adapter.config
    primary_invariant = cfg.business_invariants[0]
    mutation_pattern = adapter.mutation_url_pattern(sandbox_mode)
    mutation_method = adapter.mutation_method()

    logical_op_id = await adapter.prepare(
        session,
        sandbox_base_url=sandbox_base_url,
        mode=sandbox_mode,
        inputs=inputs,
    )
    store.update_run(run_id, logical_operation_id=logical_op_id)
    await session.collector.capture_screenshot(
        page, label="01 Initial populated workflow form", filename="01_initial_form.png"
    )

    mid_fault_snapshot: OracleSnapshot | None = None
    fault_injected = False
    retry_attempted = False
    browser_observed_error = False
    delay_applied_ms: int | None = None
    submissions_dispatched = 0
    refresh_executed = False
    server_status_before_fault: int | None = None
    browser_terminal_status: str | None = None

    try:
        if experiment == "baseline_normal":
            async def _observe_baseline(route: Route) -> None:
                nonlocal server_status_before_fault, submissions_dispatched
                req = route.request
                if not is_loopback_url(req.url):
                    await route.abort("blockedbyclient")
                    return
                if req.method == mutation_method:
                    submissions_dispatched += 1
                    resp = await route.fetch()
                    server_status_before_fault = resp.status
                    await route.fulfill(response=resp)
                    return
                await route.fallback()

            await page.route(mutation_pattern, _observe_baseline)
            store.append_event(
                run_id,
                phase="browser",
                event_type="submit_operation",
                message=f"Submitting normal baseline operation on workflow={cfg.workflow_id}",
            )
            await adapter.submit_operation(session)
            ui_state = await adapter.wait_for_terminal_status(session)
            browser_terminal_status = ui_state["status"]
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
            await page.unroute(mutation_pattern)

        elif experiment == "post_commit_response_loss":
            fault_active = True

            async def _intercept_post_commit(route: Route) -> None:
                nonlocal fault_active, fault_injected, submissions_dispatched, server_status_before_fault
                req = route.request
                if not is_loopback_url(req.url):
                    await route.abort("blockedbyclient")
                    return
                if req.method == mutation_method and fault_active:
                    fault_active = False
                    submissions_dispatched += 1
                    store.append_event(
                        run_id,
                        phase="fault",
                        event_type="intercept_post_commit_start",
                        message=f"Intercepted {mutation_method} mutation request; forwarding via route.fetch()",
                        data={"url": req.url},
                    )
                    real_response = await route.fetch()
                    server_status_before_fault = real_response.status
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

                if req.method == mutation_method:
                    submissions_dispatched += 1
                await route.fallback()

            await page.route(mutation_pattern, _intercept_post_commit)
            store.append_event(
                run_id,
                phase="browser",
                event_type="submit_initial_operation",
                message="Submitting operation (first attempt under post-commit response-loss fault)",
            )
            await adapter.submit_operation(session)
            ui_after_fault = await adapter.wait_for_terminal_status(session)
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

            mid_fault_snapshot = await adapter.query_independent_state(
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

            await page.unroute(mutation_pattern)
            store.append_event(
                run_id,
                phase="browser",
                event_type="retry_same_operation",
                message=f"Retrying operation with identical logical_operation_id={logical_op_id}",
            )
            retry_attempted = True
            await adapter.retry_operation(session, inputs)
            ui_after_retry = await adapter.wait_for_terminal_status(session)
            browser_terminal_status = ui_after_retry["status"]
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
                if req.method == mutation_method and fault_active:
                    fault_active = False
                    fault_injected = True
                    submissions_dispatched += 1
                    store.append_event(
                        run_id,
                        phase="fault",
                        event_type="abort_pre_request",
                        message=f"Aborted {mutation_method} request BEFORE reaching server (internetdisconnected)",
                        data={"url": req.url},
                    )
                    await route.abort("internetdisconnected")
                    return
                if req.method == mutation_method:
                    submissions_dispatched += 1
                await route.fallback()

            await page.route(mutation_pattern, _intercept_pre_request)
            await adapter.submit_operation(session)
            ui_after_abort = await adapter.wait_for_terminal_status(session)
            browser_observed_error = ui_after_abort["status"] == "error"
            await session.collector.capture_screenshot(
                page,
                label="02 Browser error after pre-request abort",
                filename="02_after_pre_request_abort.png",
            )

            mid_fault_snapshot = await adapter.query_independent_state(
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

            await page.unroute(mutation_pattern)
            retry_attempted = True
            await adapter.retry_operation(session, inputs)
            ui_after_retry = await adapter.wait_for_terminal_status(session)
            browser_terminal_status = ui_after_retry["status"]
            await session.collector.capture_screenshot(
                page,
                label="03 Browser state after retry recovery",
                filename="03_after_retry.png",
            )

        elif experiment == "delayed_response":
            delay_applied_ms = delay_ms
            fault_active = True

            async def _intercept_delay(route: Route) -> None:
                nonlocal fault_active, fault_injected, submissions_dispatched, server_status_before_fault
                req = route.request
                if not is_loopback_url(req.url):
                    await route.abort("blockedbyclient")
                    return
                if req.method == mutation_method and fault_active:
                    fault_active = False
                    submissions_dispatched += 1
                    real_response = await route.fetch()
                    server_status_before_fault = real_response.status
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

            await page.route(mutation_pattern, _intercept_delay)
            await adapter.submit_operation(session)
            ui_state = await adapter.wait_for_terminal_status(session)
            browser_terminal_status = ui_state["status"]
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
            await page.unroute(mutation_pattern)

        elif experiment == "repeated_submission":
            post_count = 0

            async def _count_posts(route: Route) -> None:
                nonlocal post_count
                if route.request.method == mutation_method:
                    post_count += 1
                await route.fallback()

            await page.route(mutation_pattern, _count_posts)
            store.append_event(
                run_id,
                phase="fault",
                event_type="rapid_double_submission",
                message="Dispatching two rapid consecutive submissions with identical logical_operation_id",
            )
            await adapter.submit_operation(session)
            await adapter.submit_operation(session)
            ui_state = await adapter.wait_for_terminal_status(session)
            browser_terminal_status = ui_state["status"]
            await page.wait_for_timeout(400)
            submissions_dispatched = post_count
            await session.collector.capture_screenshot(
                page,
                label="02 Browser state after repeated submission",
                filename="02_after_repeated_submission.png",
            )
            await page.unroute(mutation_pattern)

        elif experiment == "refresh_during_operation":
            commit_ready = asyncio.Event()
            release_route = asyncio.Event()

            async def _intercept_for_refresh(route: Route) -> None:
                nonlocal fault_injected, submissions_dispatched, server_status_before_fault
                req = route.request
                if not is_loopback_url(req.url):
                    await route.abort("blockedbyclient")
                    return
                if req.method == mutation_method and not fault_injected:
                    submissions_dispatched += 1
                    real_response = await route.fetch()
                    server_status_before_fault = real_response.status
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

            await page.route(mutation_pattern, _intercept_for_refresh)
            await adapter.submit_operation(session)
            await asyncio.wait_for(commit_ready.wait(), timeout=10.0)
            release_route.set()
            await asyncio.sleep(0.05)
            await page.reload(wait_until="domcontentloaded")
            refresh_executed = True
            await page.unroute(mutation_pattern)

            await page.wait_for_function(
                """([sel, prefix]) => {
                    const el = document.querySelector(sel);
                    return Boolean(el && el.textContent && el.textContent.trim().startsWith(prefix));
                }""",
                arg=[cfg.logical_operation_id_selector, cfg.logical_operation_id_prefix],
            )
            await session.collector.capture_screenshot(
                page,
                label="02 Browser state immediately after mid-operation refresh",
                filename="02_after_refresh.png",
            )
            mid_fault_snapshot = await adapter.query_independent_state(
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

            await adapter.retry_operation(session, inputs)
            ui_state = await adapter.wait_for_terminal_status(session)
            browser_terminal_status = ui_state["status"]
            await session.collector.capture_screenshot(
                page,
                label="03 Browser state after post-refresh re-submission",
                filename="03_after_refresh_recovery.png",
            )

        else:
            raise ValueError(f"Unsupported experiment strategy: {experiment}")
    finally:
        await adapter.cleanup(session)

    final_snapshot = await adapter.query_independent_state(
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
            "record_ids": [
                o.get("order_id") or o.get("reservation_id") or o.get("id")
                for o in final_snapshot.orders
            ],
        },
    )

    session.collector.flush_logs()
    all_evidence_ids = [ev.evidence_id for ev in session.collector.evidence_items]
    duration_ms = int((time.monotonic() - started_monotonic) * 1000)

    verifier = StateVerifier()
    verification = verifier.evaluate(
        run_id=run_id,
        workflow_id=cfg.workflow_id,
        experiment=experiment,
        invariant_id=primary_invariant.invariant_id,
        expected_min_count=primary_invariant.expected_min_count,
        expected_max_count=primary_invariant.expected_max_count,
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
        server_status_before_fault=server_status_before_fault,
        browser_terminal_status=browser_terminal_status,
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

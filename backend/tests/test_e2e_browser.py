"""Real Playwright Chromium end-to-end resilience tests against the local HTTP sandbox."""

from __future__ import annotations

import pytest

from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore
from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.experiments.runner import RunManager
from backend.app.models.domain import RunCreateRequest


@pytest.mark.asyncio
async def test_e2e_test_a_normal_operation_passes(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """TEST A: Normal operation passes in both vulnerable and protected modes."""
    settings, store = faultline_env
    manager = RunManager(settings=settings, store=store)

    for mode in ("vulnerable", "protected"):
        req = RunCreateRequest(sandbox_mode=mode, experiment="baseline_normal")
        run = manager.create_run_record(req)
        completed = await manager.execute_run(run.run_id, req)

        assert completed.lifecycle_status == "completed"
        assert completed.verification is not None
        assert completed.verification.status == "passed"
        assert completed.verification.actual_count == 1
        assert len(completed.evidence_ids) >= 3  # screenshots + network_log + console_log + oracle


@pytest.mark.asyncio
async def test_e2e_test_b_post_commit_response_loss_vulnerable_reproduces_bug(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """TEST B: Signature experiment in vulnerable mode reproduces actual duplicate order (count=2, FAIL)."""
    settings, store = faultline_env
    manager = RunManager(settings=settings, store=store)

    req = RunCreateRequest(sandbox_mode="vulnerable", experiment="post_commit_response_loss")
    run = manager.create_run_record(req)
    completed = await manager.execute_run(run.run_id, req)

    assert completed.lifecycle_status == "completed"
    assert completed.verification is not None
    assert completed.verification.preconditions_met is True
    assert completed.verification.actual_count == 2
    assert completed.verification.expected_max_count == 1
    assert completed.verification.status == "failed"

    evidence = store.list_evidence(run.run_id)
    screenshots = [e for e in evidence if e.kind == "screenshot"]
    assert len(screenshots) == 3  # initial form, after fault error, after retry
    for item in evidence:
        _, resolved = store.resolve_evidence_file(run.run_id, item.evidence_id)
        assert resolved.exists() and resolved.stat().st_size > 0

    report = store.get_report(run.run_id)
    assert report is not None
    assert report.bug_reproduced is True
    assert report.verification_result.actual_count == 2


@pytest.mark.asyncio
async def test_e2e_test_c_post_commit_response_loss_protected_passes(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """TEST C: Signature experiment in protected mode commits strictly 1 order (count=1, PASS)."""
    settings, store = faultline_env
    manager = RunManager(settings=settings, store=store)

    req = RunCreateRequest(sandbox_mode="protected", experiment="post_commit_response_loss")
    run = manager.create_run_record(req)
    completed = await manager.execute_run(run.run_id, req)

    assert completed.lifecycle_status == "completed"
    assert completed.verification is not None
    assert completed.verification.preconditions_met is True
    assert completed.verification.actual_count == 1
    assert completed.verification.expected_max_count == 1
    assert completed.verification.status == "passed"

    report = store.get_report(run.run_id)
    assert report is not None
    assert report.bug_reproduced is False


@pytest.mark.asyncio
async def test_e2e_test_d_pre_request_interruption_leaves_zero_orders_before_retry(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """TEST D: Pre-request abort leaves 0 committed orders during fault and 1 after retry."""
    settings, store = faultline_env
    manager = RunManager(settings=settings, store=store)

    req = RunCreateRequest(sandbox_mode="vulnerable", experiment="pre_request_interruption")
    run = manager.create_run_record(req)
    completed = await manager.execute_run(run.run_id, req)

    assert completed.lifecycle_status == "completed"
    assert completed.verification is not None
    assert completed.verification.preconditions_met is True
    assert completed.verification.status == "passed"
    assert completed.verification.actual_count == 1


@pytest.mark.asyncio
async def test_e2e_additional_fault_strategies(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """Verify delayed_response, repeated_submission, and refresh_during_operation end-to-end."""
    settings, store = faultline_env
    manager = RunManager(settings=settings, store=store)

    # 1. Delayed response (bounded 600ms delay)
    delayed_req = RunCreateRequest(
        sandbox_mode="protected",
        experiment="delayed_response",
        delay_ms=600,
    )
    delayed_run = manager.create_run_record(delayed_req)
    delayed_done = await manager.execute_run(delayed_run.run_id, delayed_req)
    assert delayed_done.verification is not None
    assert delayed_done.verification.status == "passed"
    assert delayed_done.verification.actual_count == 1

    # 2. Repeated submission: vulnerable fails (>=2), protected passes (1)
    rep_vuln_req = RunCreateRequest(sandbox_mode="vulnerable", experiment="repeated_submission")
    rep_vuln = await manager.execute_run(manager.create_run_record(rep_vuln_req).run_id, rep_vuln_req)
    assert rep_vuln.verification is not None
    assert rep_vuln.verification.status == "failed"
    assert rep_vuln.verification.actual_count >= 2

    rep_prot_req = RunCreateRequest(sandbox_mode="protected", experiment="repeated_submission")
    rep_prot = await manager.execute_run(manager.create_run_record(rep_prot_req).run_id, rep_prot_req)
    assert rep_prot.verification is not None
    assert rep_prot.verification.status == "passed"
    assert rep_prot.verification.actual_count == 1

    # 3. Refresh during operation: vulnerable fails (2), protected passes (1)
    ref_vuln_req = RunCreateRequest(sandbox_mode="vulnerable", experiment="refresh_during_operation")
    ref_vuln = await manager.execute_run(manager.create_run_record(ref_vuln_req).run_id, ref_vuln_req)
    assert ref_vuln.verification is not None
    assert ref_vuln.verification.status == "failed"
    assert ref_vuln.verification.actual_count == 2

    ref_prot_req = RunCreateRequest(sandbox_mode="protected", experiment="refresh_during_operation")
    ref_prot = await manager.execute_run(manager.create_run_record(ref_prot_req).run_id, ref_prot_req)
    assert ref_prot.verification is not None
    assert ref_prot.verification.status == "passed"
    assert ref_prot.verification.actual_count == 1


@pytest.mark.asyncio
async def test_browser_blocks_non_loopback_requests(
    faultline_env: tuple[Settings, FaultlineStore],
) -> None:
    """Verify Playwright loopback guard aborts external requests."""
    settings, store = faultline_env
    run_id = "run-loopback-guard"

    async with BrowserSession(run_id=run_id, store=store, headless=True) as session:
        await session.open_sandbox(settings.sandbox_base_url, "protected")
        assert session.page is not None
        blocked = await session.page.evaluate(
            """async () => {
                try {
                    await fetch("https://example.com/should-be-blocked");
                    return false;
                } catch (e) {
                    return true;
                }
            }"""
        )
        assert blocked is True
        assert any("example.com" in u for u in session.collector.blocked_external_urls)

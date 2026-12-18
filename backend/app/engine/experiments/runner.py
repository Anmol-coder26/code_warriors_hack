"""Run manager orchestrating browser experiments, persistence, and report generation."""

from __future__ import annotations

import time
import uuid

from backend.app.core.config import Settings, is_loopback_url
from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.faults.strategies import STRATEGY_CATALOG, execute_strategy
from backend.app.models.domain import (
    RunCreateRequest,
    RunRecord,
    VerificationResult,
)
from backend.app.reporting.generator import build_bug_report


class RunManager:
    """Coordinates run creation, browser execution, verification, persistence, and reporting."""

    def __init__(self, *, settings: Settings, store: FaultlineStore) -> None:
        self.settings = settings
        self.store = store

    def create_run_record(self, request: RunCreateRequest) -> RunRecord:
        """Persist a new queued RunRecord."""
        run_id = f"run-{uuid.uuid4().hex[:12]}"
        target_url = f"{self.settings.sandbox_base_url}/{request.sandbox_mode}"
        if not is_loopback_url(target_url):
            raise ValueError(f"Refusing non-loopback target URL: {target_url}")

        record = RunRecord(
            run_id=run_id,
            sandbox_mode=request.sandbox_mode,
            experiment=request.experiment,
            target_url=target_url,
            lifecycle_status="queued",
            strategy_metadata=STRATEGY_CATALOG[request.experiment],
            created_at=utc_now_iso(),
        )
        self.store.create_run(record)
        self.store.append_event(
            run_id,
            phase="setup",
            event_type="run_created",
            message=f"Created run {run_id} for {request.experiment} against {request.sandbox_mode} sandbox",
            data=request.model_dump(),
        )
        return record

    async def execute_run(self, run_id: str, request: RunCreateRequest) -> RunRecord:
        """Execute an existing run end-to-end and persist verification + report."""
        started_monotonic = time.monotonic()
        self.store.update_run(
            run_id,
            lifecycle_status="running",
            started_at=utc_now_iso(),
        )
        self.store.append_event(
            run_id,
            phase="setup",
            event_type="run_started",
            message=f"Starting browser session for {request.experiment}",
        )

        try:
            async with BrowserSession(
                run_id=run_id,
                store=self.store,
                headless=self.settings.playwright_headless,
                timeout_ms=self.settings.playwright_timeout_ms,
            ) as session:
                outcome = await execute_strategy(
                    run_id=run_id,
                    experiment=request.experiment,
                    sandbox_mode=request.sandbox_mode,
                    sandbox_base_url=self.settings.sandbox_base_url,
                    item_name=request.item_name,
                    quantity=request.quantity,
                    customer_note=request.customer_note,
                    delay_ms=request.delay_ms,
                    session=session,
                    store=self.store,
                    started_monotonic=started_monotonic,
                )

            evidence_items = self.store.list_evidence(run_id)
            evidence_ids = [ev.evidence_id for ev in evidence_items]
            # Ensure verification carries exact persisted evidence_ids
            verification = outcome.verification.model_copy(update={"evidence_ids": evidence_ids})

            completed = self.store.update_run(
                run_id,
                lifecycle_status="completed",
                logical_operation_id=outcome.logical_operation_id,
                verification=verification,
                actual_outcome=outcome.actual_outcome,
                completed_at=utc_now_iso(),
                evidence_ids=evidence_ids,
            )
            assert completed is not None

            events = self.store.list_events(run_id)
            report = build_bug_report(
                run=completed,
                events=events,
                evidence=evidence_items,
                ai_mode="gemini" if self.settings.ai_enabled else "deterministic_planner",
                ai_interpretation=None,
            )
            self.store.save_report(report)
            self.store.append_event(
                run_id,
                phase="cleanup",
                event_type="run_completed",
                message=f"Run completed with verification status={verification.status}",
            )
            return completed

        except Exception as exc:
            duration_ms = int((time.monotonic() - started_monotonic) * 1000)
            evidence_items = self.store.list_evidence(run_id)
            evidence_ids = [ev.evidence_id for ev in evidence_items]
            blocked_verification = VerificationResult(
                run_id=run_id,
                experiment=request.experiment,
                invariant=STRATEGY_CATALOG[request.experiment].expected_invariant,
                expected_max_count=1,
                expected_min_count=1,
                actual_count=0,
                status="blocked",
                preconditions_met=False,
                details=f"Run blocked due to runtime error: {exc}",
                evidence_ids=evidence_ids,
                duration_ms=duration_ms,
            )
            self.store.append_event(
                run_id,
                phase="error",
                event_type="runtime_error",
                message=f"Run failed with runtime error: {exc}",
            )
            updated = self.store.update_run(
                run_id,
                lifecycle_status="error",
                verification=blocked_verification,
                actual_outcome=blocked_verification.details,
                runtime_error=str(exc),
                completed_at=utc_now_iso(),
                evidence_ids=evidence_ids,
            )
            assert updated is not None
            return updated

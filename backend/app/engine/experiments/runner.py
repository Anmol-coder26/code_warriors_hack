"""Generic ExperimentRunner, concurrency-bounded RunManager, and reproducibility engine."""

from __future__ import annotations

import asyncio
import time
import uuid
from typing import Any

from backend.app.core.config import Settings, is_loopback_url
from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.engine.adapters.declarative import DeclarativeWorkflowAdapter
from backend.app.engine.browser.runner import BrowserSession
from backend.app.engine.faults.strategies import STRATEGY_CATALOG, execute_strategy
from backend.app.models.domain import (
    ReproducibilityResult,
    RunCreateRequest,
    RunLifecycleStatus,
    RunRecord,
    VerificationResult,
)
from backend.app.reporting.generator import build_bug_report
from backend.app.workflows.registry import WorkflowRegistry


class ExperimentRunner:
    """Executes a single validated workflow experiment through a DeclarativeWorkflowAdapter."""

    def __init__(self, *, settings: Settings, store: FaultlineStore) -> None:
        self.settings = settings
        self.store = store

    async def run(
        self,
        *,
        run_id: str,
        adapter: DeclarativeWorkflowAdapter,
        request: RunCreateRequest,
        started_monotonic: float,
    ):
        merged_inputs: dict[str, Any] = {
            "item_name": request.item_name,
            "quantity": request.quantity,
            "customer_note": request.customer_note,
            **request.inputs,
        }
        async with BrowserSession(
            run_id=run_id,
            store=self.store,
            headless=self.settings.playwright_headless,
            timeout_ms=min(self.settings.playwright_timeout_ms, adapter.config.timeout_ms),
        ) as session:
            return await execute_strategy(
                run_id=run_id,
                experiment=request.experiment,
                adapter=adapter,
                sandbox_mode=request.sandbox_mode,
                sandbox_base_url=self.settings.sandbox_base_url,
                inputs=merged_inputs,
                delay_ms=request.delay_ms,
                session=session,
                store=self.store,
                started_monotonic=started_monotonic,
            )


class RunManager:
    """Coordinates workflow lookup, bounded concurrency, persistence, repeatability, and reporting."""

    def __init__(
        self,
        *,
        settings: Settings,
        store: FaultlineStore,
        workflow_registry: WorkflowRegistry | None = None,
        max_concurrent_browsers: int = 2,
    ) -> None:
        self.settings = settings
        self.store = store
        self.workflow_registry = workflow_registry or WorkflowRegistry()
        self.experiment_runner = ExperimentRunner(settings=settings, store=store)
        self._semaphore = asyncio.Semaphore(max(1, max_concurrent_browsers))

    def _get_adapter(self, workflow_id: str) -> DeclarativeWorkflowAdapter:
        cfg = self.workflow_registry.get(workflow_id)
        return DeclarativeWorkflowAdapter(cfg)

    def create_run_record(self, request: RunCreateRequest) -> RunRecord:
        """Validate workflow/target and persist a new queued RunRecord."""
        adapter = self._get_adapter(request.workflow_id)
        cfg = adapter.config
        if request.sandbox_mode not in cfg.supported_modes:
            raise ValueError(
                f"Sandbox mode '{request.sandbox_mode}' is not supported by workflow '{cfg.workflow_id}'"
            )
        if request.experiment not in cfg.supported_faults:
            raise ValueError(
                f"Experiment '{request.experiment}' is not supported by workflow '{cfg.workflow_id}'"
            )

        run_id = f"run-{uuid.uuid4().hex[:12]}"
        target_url = cfg.resolve_target_url(
            base_url=self.settings.sandbox_base_url,
            mode=request.sandbox_mode,
            run_id=run_id,
            authorized_base_url=self.settings.sandbox_base_url,
        )
        if not is_loopback_url(target_url):
            raise ValueError(f"Refusing non-loopback target URL: {target_url}")

        record = RunRecord(
            run_id=run_id,
            workflow_id=cfg.workflow_id,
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
            message=(
                f"Created run {run_id} for workflow={cfg.workflow_id}, "
                f"experiment={request.experiment}, mode={request.sandbox_mode}"
            ),
            data=request.model_dump(),
        )
        return record

    async def execute_run(self, run_id: str, request: RunCreateRequest) -> RunRecord:
        """Execute an existing run under bounded browser concurrency and persist report."""
        started_monotonic = time.monotonic()
        adapter = self._get_adapter(request.workflow_id)

        async with self._semaphore:
            self.store.update_run(
                run_id,
                lifecycle_status="running",
                started_at=utc_now_iso(),
            )
            self.store.append_event(
                run_id,
                phase="setup",
                event_type="run_started",
                message=f"Starting browser session for {request.workflow_id}/{request.experiment}",
            )

            try:
                outcome = await self.experiment_runner.run(
                    run_id=run_id,
                    adapter=adapter,
                    request=request,
                    started_monotonic=started_monotonic,
                )

                evidence_items = self.store.list_evidence(run_id)
                evidence_ids = [ev.evidence_id for ev in evidence_items]
                verification = outcome.verification.model_copy(update={"evidence_ids": evidence_ids})

                lifecycle: RunLifecycleStatus
                if verification.status in {"passed", "failed"}:
                    lifecycle = "completed"
                elif verification.status == "inconclusive":
                    lifecycle = "inconclusive"
                elif verification.status == "blocked":
                    lifecycle = "blocked"
                else:
                    lifecycle = "completed"

                completed = self.store.update_run(
                    run_id,
                    lifecycle_status=lifecycle,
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
                    ai_mode="llm_agent" if self.settings.ai_enabled else "rule_based",
                    ai_interpretation=None,
                    store=self.store,
                )
                self.store.save_report(report)
                self.store.append_event(
                    run_id,
                    phase="cleanup",
                    event_type="run_completed",
                    message=(
                        f"Run finished (lifecycle={lifecycle}, verification={verification.status})"
                    ),
                )
                return completed

            except Exception as exc:
                duration_ms = int((time.monotonic() - started_monotonic) * 1000)
                evidence_items = self.store.list_evidence(run_id)
                evidence_ids = [ev.evidence_id for ev in evidence_items]
                primary_inv = adapter.config.business_invariants[0].invariant_id
                blocked_verification = VerificationResult(
                    run_id=run_id,
                    workflow_id=request.workflow_id,
                    experiment=request.experiment,
                    invariant=primary_inv,
                    expected_max_count=1,
                    expected_min_count=1,
                    actual_count=0,
                    status="blocked",
                    preconditions_met=False,
                    failure_stage="verification_failure",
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
                    lifecycle_status="blocked",
                    verification=blocked_verification,
                    actual_outcome=blocked_verification.details,
                    runtime_error=str(exc),
                    completed_at=utc_now_iso(),
                    evidence_ids=evidence_ids,
                )
                assert updated is not None
                return updated

    async def repeat_run(
        self,
        *,
        source_run_id: str,
        repeat_count: int = 3,
        compare_protected: bool = True,
    ) -> ReproducibilityResult:
        """Repeat an existing experiment with fresh run IDs and optionally compare protected mode."""
        source_run = self.store.get_run(source_run_id)
        if source_run is None:
            raise KeyError(f"Source run '{source_run_id}' not found")

        attempt_runs: list[dict[str, Any]] = []
        fault_confirmed_count = 0
        reproduced_count = 0
        passed_count = 0
        inconclusive_count = 0
        blocked_count = 0

        for idx in range(1, repeat_count + 1):
            req = RunCreateRequest(
                workflow_id=source_run.workflow_id,
                sandbox_mode=source_run.sandbox_mode,
                experiment=source_run.experiment,
            )
            created = self.create_run_record(req)
            done = await self.execute_run(created.run_id, req)
            ver = done.verification
            status_val = ver.status if ver else "not_executed"
            if ver and ver.preconditions_met:
                fault_confirmed_count += 1
            if status_val == "failed":
                reproduced_count += 1
            elif status_val == "passed":
                passed_count += 1
            elif status_val == "inconclusive":
                inconclusive_count += 1
            elif status_val == "blocked":
                blocked_count += 1

            attempt_runs.append(
                {
                    "attempt": idx,
                    "run_id": done.run_id,
                    "logical_operation_id": done.logical_operation_id,
                    "status": status_val,
                    "actual_count": ver.actual_count if ver else None,
                    "expected_max_count": ver.expected_max_count if ver else None,
                    "preconditions_met": ver.preconditions_met if ver else False,
                    "details": done.actual_outcome,
                }
            )

        reproduction_label = (
            f"Reproduced in {reproduced_count} of {repeat_count} attempts"
            if reproduced_count > 0
            else f"Passed in {passed_count} of {repeat_count} attempts (0 reproductions)"
        )

        protected_comparison: dict[str, Any] | None = None
        if compare_protected and source_run.sandbox_mode != "protected":
            comp_req = RunCreateRequest(
                workflow_id=source_run.workflow_id,
                sandbox_mode="protected",
                experiment=source_run.experiment,
            )
            comp_created = self.create_run_record(comp_req)
            comp_done = await self.execute_run(comp_created.run_id, comp_req)
            comp_ver = comp_done.verification
            protected_comparison = {
                "run_id": comp_done.run_id,
                "sandbox_mode": "protected",
                "logical_operation_id": comp_done.logical_operation_id,
                "status": comp_ver.status if comp_ver else "not_executed",
                "actual_count": comp_ver.actual_count if comp_ver else None,
                "expected_max_count": comp_ver.expected_max_count if comp_ver else None,
                "details": comp_done.actual_outcome,
            }

        return ReproducibilityResult(
            source_run_id=source_run_id,
            workflow_id=source_run.workflow_id,
            sandbox_mode=source_run.sandbox_mode,
            experiment=source_run.experiment,
            total_attempts=repeat_count,
            fault_confirmed_count=fault_confirmed_count,
            reproduced_count=reproduced_count,
            passed_count=passed_count,
            inconclusive_count=inconclusive_count,
            blocked_count=blocked_count,
            reproduction_label=reproduction_label,
            attempt_runs=attempt_runs,
            protected_comparison=protected_comparison,
        )

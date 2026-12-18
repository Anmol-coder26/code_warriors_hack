"""Explicitly allowlisted tool registry with Pydantic-validated arguments."""

from __future__ import annotations

from typing import Any, Callable, Awaitable

import httpx
from pydantic import BaseModel, Field

from backend.app.core.config import Settings, is_loopback_url
from backend.app.database.store import FaultlineStore
from backend.app.engine.experiments.runner import RunManager
from backend.app.engine.faults.strategies import STRATEGY_CATALOG
from backend.app.models.domain import ExperimentName, RunCreateRequest, SandboxMode
from backend.app.reporting.generator import build_bug_report


class EmptyArgs(BaseModel):
    pass


class RunToolArgs(BaseModel):
    sandbox_mode: SandboxMode
    item_name: str = Field(default="Mechanical Keyboard", min_length=1, max_length=100)
    quantity: int = Field(default=1, ge=1, le=50)
    delay_ms: int = Field(default=2500, ge=250, le=10000)


class RunIdArgs(BaseModel):
    run_id: str = Field(..., min_length=1, max_length=64)


class AgentToolSpec(BaseModel):
    """Metadata describing an allowlisted agent tool."""

    name: str
    description: str
    args_schema: dict[str, Any]


class AllowlistedToolRegistry:
    """Strict allowlist of tools callable by the FAULTLINE investigation agent."""

    def __init__(self, *, settings: Settings, store: FaultlineStore, run_manager: RunManager) -> None:
        self.settings = settings
        self.store = store
        self.run_manager = run_manager
        self._handlers: dict[str, tuple[type[BaseModel], str, Callable[[BaseModel], Awaitable[dict[str, Any]]]]] = {
            "inspect_workflow": (
                EmptyArgs,
                "Check loopback sandbox health and inspect available experiment strategies.",
                self._inspect_workflow,
            ),
            "run_baseline": (
                RunToolArgs,
                "Execute normal baseline order submission without fault injection.",
                lambda args: self._run_experiment("baseline_normal", args),  # type: ignore[arg-type]
            ),
            "inject_pre_request_failure": (
                RunToolArgs,
                "Execute pre_request_interruption fault experiment.",
                lambda args: self._run_experiment("pre_request_interruption", args),  # type: ignore[arg-type]
            ),
            "inject_post_commit_response_loss": (
                RunToolArgs,
                "Execute signature post_commit_response_loss fault experiment.",
                lambda args: self._run_experiment("post_commit_response_loss", args),  # type: ignore[arg-type]
            ),
            "test_duplicate_submission": (
                RunToolArgs,
                "Execute repeated_submission fault experiment.",
                lambda args: self._run_experiment("repeated_submission", args),  # type: ignore[arg-type]
            ),
            "test_delayed_response": (
                RunToolArgs,
                "Execute delayed_response fault experiment.",
                lambda args: self._run_experiment("delayed_response", args),  # type: ignore[arg-type]
            ),
            "test_refresh_during_operation": (
                RunToolArgs,
                "Execute refresh_during_operation fault experiment.",
                lambda args: self._run_experiment("refresh_during_operation", args),  # type: ignore[arg-type]
            ),
            "verify_operation_state": (
                RunIdArgs,
                "Read independently verified database invariant result for a completed run_id.",
                self._verify_operation_state,  # type: ignore[arg-type]
            ),
            "collect_evidence": (
                RunIdArgs,
                "List captured screenshot, network, console, and oracle evidence items for a run_id.",
                self._collect_evidence,  # type: ignore[arg-type]
            ),
            "generate_report": (
                RunIdArgs,
                "Build and persist the sanitized BugReport for a run_id.",
                self._generate_report,  # type: ignore[arg-type]
            ),
        }

    def list_specs(self) -> list[AgentToolSpec]:
        return [
            AgentToolSpec(
                name=name,
                description=desc,
                args_schema=model_cls.model_json_schema(),
            )
            for name, (model_cls, desc, _) in self._handlers.items()
        ]

    async def invoke(self, tool_name: str, raw_args: dict[str, Any]) -> dict[str, Any]:
        if tool_name not in self._handlers:
            raise ValueError(f"Tool '{tool_name}' is not in the explicit allowlist.")
        model_cls, _, handler = self._handlers[tool_name]
        validated = model_cls.model_validate(raw_args)
        return await handler(validated)

    async def _inspect_workflow(self, _: BaseModel) -> dict[str, Any]:
        base = self.settings.sandbox_base_url
        if not is_loopback_url(base):
            raise ValueError("Sandbox URL must be loopback")
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{base}/api/health")
            resp.raise_for_status()
            health = resp.json()
        recent_runs = [
            {
                "run_id": r.run_id,
                "sandbox_mode": r.sandbox_mode,
                "experiment": r.experiment,
                "status": r.verification.status if r.verification else r.lifecycle_status,
            }
            for r in self.store.list_runs(limit=5)
        ]
        return {
            "sandbox_health": health,
            "available_experiments": list(STRATEGY_CATALOG.keys()),
            "recent_runs": recent_runs,
        }

    async def _run_experiment(self, experiment: ExperimentName, args: RunToolArgs) -> dict[str, Any]:
        req = RunCreateRequest(
            sandbox_mode=args.sandbox_mode,
            experiment=experiment,
            item_name=args.item_name,
            quantity=args.quantity,
            delay_ms=args.delay_ms,
        )
        run = self.run_manager.create_run_record(req)
        completed = await self.run_manager.execute_run(run.run_id, req)
        return {
            "run_id": completed.run_id,
            "experiment": completed.experiment,
            "sandbox_mode": completed.sandbox_mode,
            "lifecycle_status": completed.lifecycle_status,
            "logical_operation_id": completed.logical_operation_id,
            "verification": completed.verification.model_dump() if completed.verification else None,
            "evidence_count": len(completed.evidence_ids),
        }

    async def _verify_operation_state(self, args: RunIdArgs) -> dict[str, Any]:
        run = self.store.get_run(args.run_id)
        if run is None:
            raise ValueError(f"Run '{args.run_id}' not found")
        return {
            "run_id": run.run_id,
            "logical_operation_id": run.logical_operation_id,
            "verification": run.verification.model_dump() if run.verification else None,
        }

    async def _collect_evidence(self, args: RunIdArgs) -> dict[str, Any]:
        evidence = self.store.list_evidence(args.run_id)
        events = self.store.list_events(args.run_id)
        return {
            "run_id": args.run_id,
            "evidence_items": [e.model_dump() for e in evidence],
            "event_count": len(events),
        }

    async def _generate_report(self, args: RunIdArgs) -> dict[str, Any]:
        run = self.store.get_run(args.run_id)
        if run is None:
            raise ValueError(f"Run '{args.run_id}' not found")
        existing = self.store.get_report(args.run_id)
        if existing is not None:
            return existing.model_dump()
        report = build_bug_report(
            run=run,
            events=self.store.list_events(args.run_id),
            evidence=self.store.list_evidence(args.run_id),
            ai_mode="gemini" if self.settings.ai_enabled else "deterministic_planner",
            store=self.store,
        )
        self.store.save_report(report)
        return report.model_dump()

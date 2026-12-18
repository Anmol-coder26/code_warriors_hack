"""Functional developer CLI executing real FAULTLINE workflows via the core engine."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from typing import Sequence

import httpx

from backend.app.core.config import Settings, get_settings
from backend.app.database.store import FaultlineStore
from backend.app.engine.experiments.runner import RunManager
from backend.app.engine.faults.strategies import STRATEGY_CATALOG
from backend.app.models.domain import RunCreateRequest
from backend.app.reporting.generator import render_markdown_report
from backend.app.workflows.registry import WorkflowRegistry


def _ensure_sandbox_reachable(settings: Settings) -> None:
    try:
        r = httpx.get(f"{settings.sandbox_base_url}/api/health", timeout=2.0)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}")
    except Exception as exc:
        raise SystemExit(
            f"Error: Local sandbox is unreachable at {settings.sandbox_base_url} ({exc}). "
            "Start it first with: uvicorn sandbox.app:app --host 127.0.0.1 --port 8001"
        ) from exc


def _build_services(settings: Settings) -> tuple[FaultlineStore, WorkflowRegistry, RunManager]:
    store = FaultlineStore(settings.faultline_db_path, settings.faultline_artifacts_dir)
    wf_registry = WorkflowRegistry()
    run_manager = RunManager(settings=settings, store=store, workflow_registry=wf_registry)
    return store, wf_registry, run_manager


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="faultline",
        description="FAULTLINE autonomous software resilience testing CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("workflows", help="List validated declarative workflows")
    sub.add_parser("experiments", help="List supported fault injection strategies")

    run_p = sub.add_parser("run", help="Execute a real Playwright experiment")
    run_p.add_argument("--workflow", default="ordering_sandbox", help="Workflow ID (default: ordering_sandbox)")
    run_p.add_argument("--mode", required=True, choices=["vulnerable", "protected"], help="Sandbox mode")
    run_p.add_argument(
        "--experiment",
        required=True,
        choices=list(STRATEGY_CATALOG.keys()),
        help="Fault experiment to execute",
    )
    run_p.add_argument("--delay-ms", type=int, default=2500, help="Delay in ms for delayed_response")

    rep_p = sub.add_parser("repeat", help="Repeat an existing run and optionally compare protected mode")
    rep_p.add_argument("--run-id", required=True, help="Existing source run_id to repeat")
    rep_p.add_argument("--count", type=int, default=3, help="Number of repeat attempts (1-5)")
    rep_p.add_argument(
        "--no-compare-protected",
        action="store_true",
        help="Skip protected-mode regression comparison",
    )

    rpt_p = sub.add_parser("report", help="Retrieve a persisted bug report")
    rpt_p.add_argument("--run-id", required=True, help="Run ID")
    rpt_p.add_argument("--format", choices=["json", "markdown"], default="json", help="Output format")

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    settings = get_settings()
    store, wf_registry, run_manager = _build_services(settings)

    if args.command == "workflows":
        payload = [
            {
                "workflow_id": w.workflow_id,
                "name": w.name,
                "supported_modes": w.supported_modes,
                "supported_faults": w.supported_faults,
                "invariants": [i.invariant_id for i in w.business_invariants],
            }
            for w in wf_registry.list_workflows()
        ]
        print(json.dumps(payload, indent=2))
        return 0

    if args.command == "experiments":
        payload = [s.model_dump() for s in STRATEGY_CATALOG.values()]
        print(json.dumps(payload, indent=2))
        return 0

    if args.command == "run":
        _ensure_sandbox_reachable(settings)
        req = RunCreateRequest(
            workflow_id=args.workflow,
            sandbox_mode=args.mode,
            experiment=args.experiment,
            delay_ms=args.delay_ms,
        )
        run = run_manager.create_run_record(req)
        done = asyncio.run(run_manager.execute_run(run.run_id, req))
        print(done.model_dump_json(indent=2))
        return 0

    if args.command == "repeat":
        _ensure_sandbox_reachable(settings)
        result = asyncio.run(
            run_manager.repeat_run(
                source_run_id=args.run_id,
                repeat_count=args.count,
                compare_protected=not args.no_compare_protected,
            )
        )
        print(result.model_dump_json(indent=2))
        return 0

    if args.command == "report":
        report = store.get_report(args.run_id)
        if report is None:
            print(f"Report not found for run_id={args.run_id}", file=sys.stderr)
            return 1
        if args.format == "markdown":
            print(render_markdown_report(report))
        else:
            print(report.model_dump_json(indent=2))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())

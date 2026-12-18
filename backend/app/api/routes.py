"""FastAPI endpoints for FAULTLINE workflows, orchestration, repeatability, evidence, reporting, and agent."""

from __future__ import annotations

import asyncio
import json
from typing import Any, Literal

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from backend.app.agent.orchestrator import InvestigationAgent
from backend.app.agent.registry import AgentToolSpec, AllowlistedToolRegistry
from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore
from backend.app.engine.experiments.runner import RunManager
from backend.app.engine.faults.strategies import STRATEGY_CATALOG
from backend.app.models.domain import (
    BugReport,
    EvidenceItem,
    FaultStrategyMetadata,
    ReproducibilityResult,
    RunCreateRequest,
    RunRecord,
    RunRepeatRequest,
    SandboxMode,
    WorkflowEvent,
)
from backend.app.reporting.generator import render_markdown_report
from backend.app.workflows.schema import WorkflowConfig


class HealthResponse(BaseModel):
    status: str
    service: str
    execution_mode: str
    ai_mode: str
    ai_enabled: bool
    sandbox_base_url: str
    sandbox_reachable: bool
    workflow_count: int


class AgentInvestigateRequest(BaseModel):
    workflow_id: str = Field(default="ordering_sandbox", min_length=2, max_length=64)
    sandbox_mode: SandboxMode
    objective: str = Field(
        default="Investigate whether target workflow preserves business invariants under fault conditions.",
        min_length=4,
        max_length=400,
    )
    max_iterations: int = Field(default=6, ge=1, le=10)
    max_experiments: int = Field(default=5, ge=1, le=6)


class AgentSessionResponse(BaseModel):
    session_id: str
    workflow_id: str = "ordering_sandbox"
    sandbox_mode: SandboxMode
    execution_mode: str = "rule_based"
    planner_mode: str
    ai_enabled: bool = False
    provider_fallback_reason: str | None = None
    experiments_executed: int = 0
    status: str
    created_at: str
    completed_at: str | None = None
    steps: list[dict[str, Any]]
    summary: str | None = None


def build_api_router(
    *,
    settings: Settings,
    store: FaultlineStore,
    run_manager: RunManager,
    registry: AllowlistedToolRegistry,
    agent: InvestigationAgent,
) -> APIRouter:
    """Create the /api router bound to application services."""
    router = APIRouter(prefix="/api", tags=["faultline"])
    background_tasks_registry: set[asyncio.Task[Any]] = set()

    @router.get("/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        sandbox_ok = False
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                r = await client.get(f"{settings.sandbox_base_url}/api/health")
                sandbox_ok = r.status_code == 200
        except Exception:
            sandbox_ok = False
        return HealthResponse(
            status="ok",
            service="faultline-backend",
            execution_mode="llm_agent" if settings.ai_enabled else "rule_based",
            ai_mode="gemini" if settings.ai_enabled else "deterministic_planner",
            ai_enabled=settings.ai_enabled,
            sandbox_base_url=settings.sandbox_base_url,
            sandbox_reachable=sandbox_ok,
            workflow_count=len(run_manager.workflow_registry.list_workflows()),
        )

    @router.get("/workflows", response_model=list[WorkflowConfig])
    def list_workflows() -> list[WorkflowConfig]:
        return run_manager.workflow_registry.list_workflows()

    @router.get("/experiments", response_model=list[FaultStrategyMetadata])
    def list_experiments() -> list[FaultStrategyMetadata]:
        return list(STRATEGY_CATALOG.values())

    @router.post("/runs", response_model=RunRecord)
    async def create_run(
        payload: RunCreateRequest,
        response: Response,
        wait: bool = Query(default=False, description="If true, wait for execution to finish before returning."),
    ) -> RunRecord:
        try:
            run = run_manager.create_run_record(payload)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        if wait:
            completed = await run_manager.execute_run(run.run_id, payload)
            response.status_code = status.HTTP_201_CREATED
            return completed

        task = asyncio.create_task(run_manager.execute_run(run.run_id, payload))
        background_tasks_registry.add(task)
        task.add_done_callback(background_tasks_registry.discard)
        response.status_code = status.HTTP_202_ACCEPTED
        return run

    @router.post("/runs/{run_id}/repeat", response_model=ReproducibilityResult)
    async def repeat_run(run_id: str, payload: RunRepeatRequest) -> ReproducibilityResult:
        try:
            return await run_manager.repeat_run(
                source_run_id=run_id,
                repeat_count=payload.repeat_count,
                compare_protected=payload.compare_protected,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/runs", response_model=list[RunRecord])
    def list_runs(limit: int = Query(default=50, ge=1, le=200)) -> list[RunRecord]:
        return store.list_runs(limit=limit)

    @router.get("/runs/{run_id}", response_model=RunRecord)
    def get_run(run_id: str) -> RunRecord:
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")
        return run

    @router.get("/runs/{run_id}/events", response_model=list[WorkflowEvent])
    def get_run_events(run_id: str) -> list[WorkflowEvent]:
        if store.get_run(run_id) is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")
        return store.list_events(run_id)

    @router.get("/runs/{run_id}/stream")
    async def stream_run_events(run_id: str, request: Request) -> StreamingResponse:
        if store.get_run(run_id) is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")

        async def _event_stream():
            sent_ids: set[str] = set()
            while True:
                if await request.is_disconnected():
                    break
                events = store.list_events(run_id)
                for ev in events:
                    if ev.event_id not in sent_ids:
                        sent_ids.add(ev.event_id)
                        yield f"event: workflow_event\ndata: {ev.model_dump_json()}\n\n"
                run = store.get_run(run_id)
                if run and run.lifecycle_status in {"completed", "failed", "blocked", "inconclusive", "error"}:
                    yield f"event: run_status\ndata: {json.dumps({'run_id': run_id, 'lifecycle_status': run.lifecycle_status})}\n\n"
                    break
                await asyncio.sleep(0.3)

        return StreamingResponse(_event_stream(), media_type="text/event-stream")

    @router.get("/runs/{run_id}/evidence", response_model=list[EvidenceItem])
    def get_run_evidence(run_id: str) -> list[EvidenceItem]:
        if store.get_run(run_id) is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")
        return store.list_evidence(run_id)

    @router.get("/runs/{run_id}/evidence/{evidence_id}/file")
    def download_evidence_file(run_id: str, evidence_id: str) -> FileResponse:
        if store.get_run(run_id) is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")
        try:
            item, file_path = store.resolve_evidence_file(run_id, evidence_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return FileResponse(path=str(file_path), media_type=item.content_type, filename=item.filename)

    @router.get("/runs/{run_id}/report")
    def get_run_report(
        run_id: str,
        format: Literal["json", "markdown"] = Query(default="json"),
    ) -> Any:
        run = store.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")
        report = store.get_report(run_id)
        if report is None:
            raise HTTPException(
                status_code=409,
                detail=f"Report not yet available for run '{run_id}' (lifecycle_status={run.lifecycle_status})",
            )
        if format == "markdown":
            return PlainTextResponse(
                content=render_markdown_report(report),
                media_type="text/markdown; charset=utf-8",
            )
        return report

    @router.get("/agent/tools", response_model=list[AgentToolSpec])
    def list_agent_tools() -> list[AgentToolSpec]:
        return registry.list_specs()

    @router.post("/agent/investigate", response_model=AgentSessionResponse)
    async def run_agent_investigation(payload: AgentInvestigateRequest) -> AgentSessionResponse:
        try:
            run_manager.workflow_registry.get(payload.workflow_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        result = await agent.investigate(
            workflow_id=payload.workflow_id,
            sandbox_mode=payload.sandbox_mode,
            objective=payload.objective,
            max_iterations=payload.max_iterations,
            max_experiments=payload.max_experiments,
        )
        return AgentSessionResponse(**result)

    @router.get("/agent/sessions", response_model=list[AgentSessionResponse])
    def list_agent_sessions(limit: int = Query(default=20, ge=1, le=100)) -> list[AgentSessionResponse]:
        sessions = store.list_agent_sessions(limit=limit)
        return [
            AgentSessionResponse(
                **s,
                execution_mode="llm_agent" if s["planner_mode"] == "gemini" else "rule_based",
                ai_enabled=(s["planner_mode"] == "gemini"),
            )
            for s in sessions
        ]

    @router.get("/agent/sessions/{session_id}", response_model=AgentSessionResponse)
    def get_agent_session(session_id: str) -> AgentSessionResponse:
        s = store.get_agent_session(session_id)
        if s is None:
            raise HTTPException(status_code=404, detail=f"Agent session '{session_id}' not found")
        return AgentSessionResponse(
            **s,
            execution_mode="llm_agent" if s["planner_mode"] == "gemini" else "rule_based",
            ai_enabled=(s["planner_mode"] == "gemini"),
        )

    return router

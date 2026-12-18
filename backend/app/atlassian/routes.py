"""Authenticated Forge Remote API routes (/api/forge) isolated per Atlassian installation."""

from __future__ import annotations

import asyncio
import base64
import json
import time
import uuid
from collections import defaultdict, deque
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field

from backend.app.atlassian.auth import ForgeContext, ForgeTokenVerifier
from backend.app.atlassian.mapper import (
    JiraIssueContextInput,
    RequirementMappingResult,
    map_issue_to_invariant,
)
from backend.app.atlassian.store import (
    ForgeInvestigationRecord,
    ForgeStore,
    JiraBugLinkRecord,
    ReleaseConfidenceAssessment,
)
from backend.app.core.config import Settings
from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.engine.experiments.runner import RunManager
from backend.app.models.domain import (
    BugReport,
    ExperimentName,
    RunCreateRequest,
    RunRecord,
    SandboxMode,
)
from backend.app.reporting.generator import build_bug_report, render_markdown_report


class ForgeHealthResponse(BaseModel):
    status: str
    service: str = "faultline-forge-remote"
    forge_auth_required: bool
    forge_app_id_configured: bool
    installation_id: str
    auth_mode: str
    ai_mode: str
    sandbox_reachable: bool
    workflow_count: int


class ForgeStartInvestigationRequest(BaseModel):
    issue: JiraIssueContextInput
    workflow_id: str = Field(..., min_length=2, max_length=64)
    sandbox_mode: SandboxMode = "vulnerable"
    experiment: ExperimentName = "post_commit_response_loss"
    inputs: dict[str, str | int] = Field(default_factory=dict)
    source_requirement: str = Field(default="", max_length=2000)
    source_field: str = Field(default="description", max_length=64)
    proposed_invariant_id: str = Field(default="", max_length=128)


class ForgeBugPreviewRequest(BaseModel):
    investigation_id: str
    project_key: str = Field(default="", max_length=40)
    issue_type: str = Field(default="Bug", max_length=64)
    allow_duplicate: bool = False


class ForgeBugPreviewResponse(BaseModel):
    investigation_id: str
    run_id: str
    source_issue_key: str
    eligible: bool
    duplicate_detected: bool
    existing_bug: JiraBugLinkRecord | None = None
    project_key: str
    issue_type: str
    summary: str
    description_markdown: str
    violated_invariant: str | None = None
    expected_behaviour: str
    observed_behaviour: str
    reproduction_steps: list[str]


class ForgeBugRecordRequest(BaseModel):
    investigation_id: str
    bug_issue_key: str = Field(..., min_length=2, max_length=64)
    bug_issue_url: str | None = None
    project_key: str = Field(default="", max_length=40)
    invariant_id: str = Field(default="", max_length=128)


class ForgeRepeatRequest(BaseModel):
    repeat_count: int = Field(default=3, ge=1, le=5)
    compare_protected: bool = Field(default=True)


def build_forge_router(
    *,
    settings: Settings,
    store: FaultlineStore,
    forge_store: ForgeStore,
    run_manager: RunManager,
) -> APIRouter:
    """Create the /api/forge router protected by FIT verification and per-installation isolation."""
    router = APIRouter(prefix="/api/forge", tags=["forge-remote"])
    verifier = ForgeTokenVerifier(settings=settings)
    background_tasks: set[asyncio.Task[Any]] = set()
    rate_windows: dict[str, deque[float]] = defaultdict(deque)

    async def _auth(request: Request) -> ForgeContext:
        ctx = await verifier.authenticate_request(request)
        now = time.monotonic()
        dq = rate_windows[ctx.installation_id]
        while dq and (now - dq[0]) > 60.0:
            dq.popleft()
        if len(dq) >= settings.forge_rate_limit_rpm:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Per-installation rate limit exceeded.",
            )
        dq.append(now)
        return ctx

    def _require_investigation(ctx: ForgeContext, investigation_id: str) -> ForgeInvestigationRecord:
        inv = forge_store.get_investigation(
            installation_id=ctx.installation_id,
            investigation_id=investigation_id,
        )
        if inv is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Investigation '{investigation_id}' not found for this installation.",
            )
        return inv

    def _build_full_detail(ctx: ForgeContext, inv: ForgeInvestigationRecord) -> dict[str, Any]:
        run: RunRecord | None = store.get_run(inv.run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"Underlying run '{inv.run_id}' missing")
        events = store.list_events(inv.run_id)
        evidence = store.list_evidence(inv.run_id)
        report: BugReport | None = None
        if run.verification is not None:
            report = build_bug_report(
                run=run,
                events=events,
                evidence=evidence,
                ai_mode="gemini" if settings.ai_enabled else "rule_based",
                store=store,
            )
        confidence: ReleaseConfidenceAssessment = forge_store.compute_release_confidence(
            installation_id=ctx.installation_id,
            issue_key=inv.issue_key,
            store=store,
        )
        existing_bug = forge_store.find_existing_bug_for_run(
            installation_id=ctx.installation_id,
            source_issue_key=inv.issue_key,
            run_id=inv.run_id,
        )
        return {
            "investigation": inv.model_dump(),
            "run": run.model_dump(),
            "events": [e.model_dump() for e in events],
            "evidence": [ev.model_dump() for ev in evidence],
            "report": report.model_dump() if report else None,
            "release_confidence": confidence.model_dump(),
            "linked_bug": existing_bug.model_dump() if existing_bug else None,
        }

    @router.get("/health", response_model=ForgeHealthResponse)
    async def forge_health(request: Request) -> ForgeHealthResponse:
        ctx = await _auth(request)
        sandbox_ok = False
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                r = await client.get(f"{settings.sandbox_base_url}/api/health")
                sandbox_ok = r.status_code == 200
        except Exception:
            sandbox_ok = False
        return ForgeHealthResponse(
            status="ok",
            forge_auth_required=settings.forge_auth_required,
            forge_app_id_configured=bool(settings.forge_app_id.strip()),
            installation_id=ctx.installation_id,
            auth_mode=ctx.auth_mode,
            ai_mode="gemini" if settings.ai_enabled else "deterministic_rule_mapper",
            sandbox_reachable=sandbox_ok,
            workflow_count=len(run_manager.workflow_registry.list_workflows()),
        )

    @router.get("/workflows")
    async def forge_workflows(request: Request) -> list[dict[str, Any]]:
        await _auth(request)
        return [w.model_dump() for w in run_manager.workflow_registry.list_workflows()]

    @router.post("/map-issue", response_model=RequirementMappingResult)
    async def forge_map_issue(
        issue: JiraIssueContextInput,
        request: Request,
    ) -> RequirementMappingResult:
        await _auth(request)
        return await map_issue_to_invariant(
            issue=issue,
            registry=run_manager.workflow_registry,
            settings=settings,
        )

    @router.post("/investigations")
    async def forge_start_investigation(
        payload: ForgeStartInvestigationRequest,
        request: Request,
        response: Response,
        wait: bool = Query(default=False),
    ) -> dict[str, Any]:
        ctx = await _auth(request)
        recent_count = forge_store.count_recent_investigations(
            installation_id=ctx.installation_id,
            window_seconds=3600,
        )
        if recent_count >= settings.forge_max_runs_per_install_hour:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"Hourly execution budget reached ({settings.forge_max_runs_per_install_hour} runs/hour) "
                    "for this installation."
                ),
            )

        run_req = RunCreateRequest(
            workflow_id=payload.workflow_id,
            sandbox_mode=payload.sandbox_mode,
            experiment=payload.experiment,
            inputs=payload.inputs,
        )
        try:
            run = run_manager.create_run_record(run_req)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        inv_id = f"finv-{uuid.uuid4().hex[:12]}"
        inv = ForgeInvestigationRecord(
            investigation_id=inv_id,
            installation_id=ctx.installation_id,
            issue_key=payload.issue.issue_key,
            project_key=payload.issue.project_key,
            issue_summary=payload.issue.summary,
            source_requirement=payload.source_requirement or payload.issue.summary,
            source_field=payload.source_field,
            proposed_invariant_id=payload.proposed_invariant_id,
            workflow_id=payload.workflow_id,
            sandbox_mode=payload.sandbox_mode,
            experiment=payload.experiment,
            run_id=run.run_id,
            created_by=ctx.principal_account_id,
            created_at=utc_now_iso(),
        )
        forge_store.create_investigation(inv)

        if wait:
            await run_manager.execute_run(run.run_id, run_req)
            response.status_code = status.HTTP_201_CREATED
            return _build_full_detail(ctx, inv)

        task = asyncio.create_task(run_manager.execute_run(run.run_id, run_req))
        background_tasks.add(task)
        task.add_done_callback(background_tasks.discard)
        response.status_code = status.HTTP_202_ACCEPTED
        return _build_full_detail(ctx, inv)

    @router.get("/investigations/{investigation_id}")
    async def forge_get_investigation(
        investigation_id: str,
        request: Request,
    ) -> dict[str, Any]:
        ctx = await _auth(request)
        inv = _require_investigation(ctx, investigation_id)
        return _build_full_detail(ctx, inv)

    @router.get("/investigations/{investigation_id}/evidence/{evidence_id}")
    async def forge_get_evidence_content(
        investigation_id: str,
        evidence_id: str,
        request: Request,
    ) -> dict[str, Any]:
        ctx = await _auth(request)
        inv = _require_investigation(ctx, investigation_id)
        try:
            item, path = store.resolve_evidence_file(inv.run_id, evidence_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        if item.kind == "screenshot":
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            return {
                "evidence": item.model_dump(),
                "encoding": "base64",
                "data_uri": f"data:{item.content_type};base64,{encoded}",
            }

        raw_text = path.read_text(encoding="utf-8")
        try:
            parsed: Any = json.loads(raw_text)
        except json.JSONDecodeError:
            parsed = raw_text
        return {
            "evidence": item.model_dump(),
            "encoding": "json",
            "payload": parsed,
        }

    @router.post("/investigations/{investigation_id}/repeat")
    async def forge_repeat_investigation(
        investigation_id: str,
        payload: ForgeRepeatRequest,
        request: Request,
    ) -> dict[str, Any]:
        ctx = await _auth(request)
        inv = _require_investigation(ctx, investigation_id)
        try:
            result = await run_manager.repeat_run(
                source_run_id=inv.run_id,
                repeat_count=payload.repeat_count,
                compare_protected=payload.compare_protected,
            )
            return result.model_dump()
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/investigations/{investigation_id}/compare-protected")
    async def forge_compare_protected(
        investigation_id: str,
        request: Request,
    ) -> dict[str, Any]:
        ctx = await _auth(request)
        inv = _require_investigation(ctx, investigation_id)
        run_req = RunCreateRequest(
            workflow_id=inv.workflow_id,
            sandbox_mode="protected",
            experiment=inv.experiment,  # type: ignore[arg-type]
        )
        prot_run = run_manager.create_run_record(run_req)
        prot_inv = ForgeInvestigationRecord(
            investigation_id=f"finv-{uuid.uuid4().hex[:12]}",
            installation_id=ctx.installation_id,
            issue_key=inv.issue_key,
            project_key=inv.project_key,
            issue_summary=inv.issue_summary,
            source_requirement=inv.source_requirement,
            source_field=inv.source_field,
            proposed_invariant_id=inv.proposed_invariant_id,
            workflow_id=inv.workflow_id,
            sandbox_mode="protected",
            experiment=inv.experiment,
            run_id=prot_run.run_id,
            created_by=ctx.principal_account_id,
            created_at=utc_now_iso(),
        )
        forge_store.create_investigation(prot_inv)
        await run_manager.execute_run(prot_run.run_id, run_req)
        return _build_full_detail(ctx, prot_inv)

    @router.get("/issues/{issue_key}")
    async def forge_issue_summary(issue_key: str, request: Request) -> dict[str, Any]:
        ctx = await _auth(request)
        invs = forge_store.list_investigations(
            installation_id=ctx.installation_id,
            issue_key=issue_key,
            limit=50,
        )
        enriched = []
        for inv in invs:
            run = store.get_run(inv.run_id)
            enriched.append(
                {
                    **inv.model_dump(),
                    "run": run.model_dump() if run else None,
                }
            )
        confidence = forge_store.compute_release_confidence(
            installation_id=ctx.installation_id,
            issue_key=issue_key,
            store=store,
        )
        bug_links = forge_store.list_bug_links(
            installation_id=ctx.installation_id,
            source_issue_key=issue_key,
        )
        return {
            "issue_key": issue_key,
            "installation_id": ctx.installation_id,
            "investigations": enriched,
            "release_confidence": confidence.model_dump(),
            "bug_links": [b.model_dump() for b in bug_links],
        }

    @router.get("/workbench")
    async def forge_workbench_summary(request: Request) -> dict[str, Any]:
        ctx = await _auth(request)
        invs = forge_store.list_investigations(installation_id=ctx.installation_id, limit=60)
        enriched = []
        for inv in invs:
            run = store.get_run(inv.run_id)
            enriched.append(
                {
                    **inv.model_dump(),
                    "run": run.model_dump() if run else None,
                }
            )
        bug_links = forge_store.list_bug_links(installation_id=ctx.installation_id)
        return {
            "installation_id": ctx.installation_id,
            "investigations": enriched,
            "bug_links": [b.model_dump() for b in bug_links],
            "workflows": [w.model_dump() for w in run_manager.workflow_registry.list_workflows()],
        }

    @router.post("/bugs/preview", response_model=ForgeBugPreviewResponse)
    async def forge_preview_bug(
        payload: ForgeBugPreviewRequest,
        request: Request,
    ) -> ForgeBugPreviewResponse:
        ctx = await _auth(request)
        inv = _require_investigation(ctx, payload.investigation_id)
        run = store.get_run(inv.run_id)
        if run is None or run.verification is None:
            raise HTTPException(
                status_code=400,
                detail="Cannot preview Jira bug before independent verification finishes.",
            )
        existing = forge_store.find_existing_bug_for_run(
            installation_id=ctx.installation_id,
            source_issue_key=inv.issue_key,
            run_id=inv.run_id,
        )
        events = store.list_events(inv.run_id)
        evidence = store.list_evidence(inv.run_id)
        report = build_bug_report(
            run=run,
            events=events,
            evidence=evidence,
            ai_mode="gemini" if settings.ai_enabled else "rule_based",
            store=store,
        )
        md = render_markdown_report(report)
        project_key = payload.project_key or inv.project_key or inv.issue_key.split("-")[0]
        summary = (
            f"[FAULTLINE] {inv.issue_key}: {run.verification.invariant} violated under {inv.experiment} "
            f"(observed {run.verification.actual_count}, expected max {run.verification.expected_max_count})"
        )[:240]

        description_md = (
            f"h2. FAULTLINE Verified Resilience Finding\n\n"
            f"* *Source Jira Issue:* {inv.issue_key}\n"
            f"* *Source Requirement ({inv.source_field}):* {inv.source_requirement}\n"
            f"* *Workflow / Mode:* `{inv.workflow_id}` (`{inv.sandbox_mode}`)\n"
            f"* *Fault Strategy:* `{inv.experiment}`\n"
            f"* *Investigation / Run ID:* `{inv.investigation_id}` / `{inv.run_id}`\n"
            f"* *Violated Invariant:* `{run.verification.invariant}`\n"
            f"* *Expected Behavior:* {report.expected_behaviour}\n"
            f"* *Observed Behavior:* {report.observed_behaviour}\n\n"
            f"h3. Reproduction Steps\n"
            + "\n".join(f"# {step}" for step in report.reproduction_steps)
            + f"\n\nh3. Suggested Remediation (Evidence-Grounded)\n"
            + "\n".join(f"* {rem}" for rem in report.suggested_remediation)
            + f"\n\n_Created with developer approval via FAULTLINE for Jira. Source issue {inv.issue_key} remains unchanged._"
        )

        duplicate_detected = existing is not None and not payload.allow_duplicate
        return ForgeBugPreviewResponse(
            investigation_id=inv.investigation_id,
            run_id=inv.run_id,
            source_issue_key=inv.issue_key,
            eligible=run.verification.status == "failed",
            duplicate_detected=duplicate_detected,
            existing_bug=existing,
            project_key=project_key,
            issue_type=payload.issue_type,
            summary=summary,
            description_markdown=description_md if md else description_md,
            violated_invariant=run.verification.invariant,
            expected_behaviour=report.expected_behaviour,
            observed_behaviour=report.observed_behaviour,
            reproduction_steps=report.reproduction_steps,
        )

    @router.post("/bugs/record", response_model=JiraBugLinkRecord)
    async def forge_record_bug(
        payload: ForgeBugRecordRequest,
        request: Request,
    ) -> JiraBugLinkRecord:
        ctx = await _auth(request)
        inv = _require_investigation(ctx, payload.investigation_id)
        link = JiraBugLinkRecord(
            link_id=f"jbug-{uuid.uuid4().hex[:12]}",
            installation_id=ctx.installation_id,
            source_issue_key=inv.issue_key,
            investigation_id=inv.investigation_id,
            run_id=inv.run_id,
            bug_issue_key=payload.bug_issue_key,
            bug_issue_url=payload.bug_issue_url,
            project_key=payload.project_key or inv.project_key,
            invariant_id=payload.invariant_id or inv.proposed_invariant_id,
            created_by=ctx.principal_account_id,
            created_at=utc_now_iso(),
        )
        return forge_store.record_bug_link(link)

    return router

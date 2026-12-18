"""Generate JSON and Markdown reports from verified FAULTLINE experiment runs."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

from backend.app.database.store import FaultlineStore, utc_now_iso
from backend.app.models.domain import (
    BugReport,
    EvidenceItem,
    RunRecord,
    WorkflowEvent,
)


def _load_network_observations(
    store: FaultlineStore | None,
    run_id: str,
    evidence: list[EvidenceItem],
) -> list[dict[str, Any]]:
    if store is None:
        return []
    for item in evidence:
        if item.kind == "network_log":
            try:
                _, path = store.resolve_evidence_file(run_id, item.evidence_id)
                payload = json.loads(path.read_text(encoding="utf-8"))
                return list(payload.get("events", []))[:40]
            except Exception:
                return []
    return []


def build_bug_report(
    *,
    run: RunRecord,
    events: list[WorkflowEvent],
    evidence: list[EvidenceItem],
    ai_mode: str = "deterministic_planner",
    ai_interpretation: str | None = None,
    store: FaultlineStore | None = None,
) -> BugReport:
    """Build a structured BugReport strictly grounded in verified run facts."""
    verification = run.verification
    if verification is None:
        raise ValueError(f"Cannot build bug report for run {run.run_id} without verification result")

    bug_reproduced = verification.status == "failed"

    if run.experiment == "post_commit_response_loss":
        expected_behaviour = (
            "If an initial order commits on the server and its HTTP response is lost before reaching the browser, "
            "retrying the exact same logical_operation_id must preserve idempotency and commit at most 1 order."
        )
        reproduction_steps = [
            f"1. Open target sandbox in '{run.sandbox_mode}' mode ({run.target_url}).",
            f"2. Submit an order with client-generated logical_operation_id={run.logical_operation_id}.",
            "3. Allow the POST request to reach the server and commit to SQLite, then abort response delivery to the browser.",
            "4. Confirm via the independent backend oracle that the initial order committed in SQLite.",
            "5. Clear the fault interceptor and click 'Retry Same Operation' in the browser using the same logical_operation_id.",
            "6. Re-query the independent backend oracle and evaluate committed order count against expected_max_count=1.",
        ]
    elif run.experiment == "pre_request_interruption":
        expected_behaviour = (
            "When a network drop aborts the order request before reaching the server, 0 orders commit during the "
            "interruption, and a subsequent retry commits exactly 1 order."
        )
        reproduction_steps = [
            f"1. Open target sandbox in '{run.sandbox_mode}' mode.",
            "2. Submit order while pre-request network abort is active.",
            "3. Confirm via independent oracle that 0 orders committed.",
            "4. Restore network and click Retry; verify final committed count equals 1.",
        ]
    elif run.experiment == "delayed_response":
        expected_behaviour = (
            "When the server response is delayed within configured bounds, the client waits cleanly and "
            "commits exactly 1 order."
        )
        reproduction_steps = [
            f"1. Open target sandbox in '{run.sandbox_mode}' mode.",
            "2. Inject bounded response delay on POST /api/{mode}/orders.",
            "3. Wait for client resolution and verify final oracle committed count equals 1.",
        ]
    elif run.experiment == "repeated_submission":
        expected_behaviour = (
            "Rapid consecutive submissions carrying the same logical_operation_id must result in at most 1 committed order."
        )
        reproduction_steps = [
            f"1. Open target sandbox in '{run.sandbox_mode}' mode.",
            "2. Dispatch rapid repeated clicks on the Submit Order button for the same logical_operation_id.",
            "3. Verify final oracle committed count equals 1.",
        ]
    elif run.experiment == "refresh_during_operation":
        expected_behaviour = (
            "Refreshing the browser mid-transaction and re-submitting with the preserved logical_operation_id "
            "must result in at most 1 committed order."
        )
        reproduction_steps = [
            f"1. Open target sandbox in '{run.sandbox_mode}' mode.",
            "2. Submit order, allow server commit, and reload browser page before UI confirmation renders.",
            "3. Re-submit recovery request with preserved logical_operation_id and verify final oracle count equals 1.",
        ]
    else:
        expected_behaviour = "Normal workflow submission commits exactly 1 order."
        reproduction_steps = [
            f"1. Open target sandbox in '{run.sandbox_mode}' mode.",
            "2. Submit one order and verify oracle committed count equals 1.",
        ]

    screenshot_refs = [
        {
            "evidence_id": item.evidence_id,
            "label": item.label,
            "filename": item.filename,
            "download_url": f"/api/runs/{run.run_id}/evidence/{item.evidence_id}/file",
        }
        for item in evidence
        if item.kind == "screenshot"
    ]

    verified_facts = [
        f"Target sandbox mode: {run.sandbox_mode}",
        f"Experiment executed: {run.experiment}",
        f"Logical operation ID: {run.logical_operation_id or 'unavailable'}",
        f"Independent oracle final committed count: {verification.actual_count} (expected max: {verification.expected_max_count})",
        f"Deterministic verifier status: {verification.status}",
        f"Verifier preconditions met: {verification.preconditions_met}",
    ]
    for ev in events:
        if ev.phase in {"fault", "oracle", "verification"}:
            verified_facts.append(f"[{ev.timestamp}] ({ev.phase}) {ev.message}")

    if bug_reproduced:
        summary = (
            f"BUG REPRODUCED ({run.experiment} on {run.sandbox_mode}): "
            f"Expected at most {verification.expected_max_count} committed order for logical operation "
            f"{run.logical_operation_id}, but independent oracle observed {verification.actual_count}."
        )
        suggested_remediation = [
            "Advice (not auto-applied): Enforce a database-level UNIQUE constraint on (run_id, logical_operation_id) or idempotency_key.",
            "Advice: Perform atomic idempotency lookup/insert inside a single transaction and return the original committed record on replay.",
            "Advice: Pair backend idempotency with in-flight UI submission state while never relying solely on frontend button locks.",
        ]
    elif verification.status == "passed":
        summary = (
            f"NO BUG REPRODUCED — INVARIANT PRESERVED ({run.experiment} on {run.sandbox_mode}): "
            f"Independent oracle verified committed count={verification.actual_count}."
        )
        suggested_remediation = [
            "No defect observed for this scenario; keep database-level idempotency constraints and regression tests active."
        ]
    else:
        summary = (
            f"INCONCLUSIVE OR BLOCKED ({run.experiment} on {run.sandbox_mode}): "
            f"Status={verification.status}. {verification.details}"
        )
        suggested_remediation = [
            "Inspect captured workflow events and evidence artifacts to resolve preconditions or runtime errors before drawing conclusions."
        ]

    return BugReport(
        report_id=f"rep-{uuid.uuid4().hex[:12]}",
        run_id=run.run_id,
        generated_at=utc_now_iso(),
        experiment=run.experiment,
        sandbox_mode=run.sandbox_mode,
        target_url=run.target_url,
        summary=summary,
        bug_reproduced=bug_reproduced,
        expected_behaviour=expected_behaviour,
        observed_behaviour=verification.details,
        business_invariant=verification.invariant,
        verification_result=verification,
        reproduction_steps=reproduction_steps,
        timestamps={
            "created_at": run.created_at,
            "started_at": run.started_at,
            "completed_at": run.completed_at,
        },
        network_observations=_load_network_observations(store, run.run_id, evidence),
        screenshot_references=screenshot_refs,
        verified_facts=verified_facts,
        ai_interpretation=ai_interpretation,
        ai_mode=ai_mode,
        suggested_remediation=suggested_remediation,
    )


def render_markdown_report(report: BugReport) -> str:
    """Export a BugReport as human-readable Markdown."""
    lines = [
        f"# FAULTLINE Experiment Report — `{report.experiment}`",
        "",
        f"- **Report ID:** `{report.report_id}`",
        f"- **Run ID:** `{report.run_id}`",
        f"- **Sandbox Mode:** `{report.sandbox_mode}`",
        f"- **Target URL:** `{report.target_url}`",
        f"- **Bug Reproduced:** `{report.bug_reproduced}`",
        f"- **Verification Status:** `{report.verification_result.status.upper()}`",
        f"- **Business Invariant:** `{report.business_invariant}`",
        f"- **Actual Committed Count:** `{report.verification_result.actual_count}` (Expected Max: `{report.verification_result.expected_max_count}`)",
        "",
        "## Summary",
        report.summary,
        "",
        "## Expected vs Observed Behaviour (Independently Verified)",
        f"- **Expected:** {report.expected_behaviour}",
        f"- **Observed:** {report.observed_behaviour}",
        "",
        "## Reproduction Steps",
        *report.reproduction_steps,
        "",
        "## Independently Verified Facts",
        *[f"- {fact}" for fact in report.verified_facts],
        "",
        "## Screenshot Evidence",
    ]
    if report.screenshot_references:
        for ref in report.screenshot_references:
            lines.append(f"- **{ref['label']}**: `{ref['filename']}` (`{ref['download_url']}`)")
    else:
        lines.append("- None captured.")

    lines.extend(
        [
            "",
            f"## AI / Planner Interpretation (`{report.ai_mode}`)",
            report.ai_interpretation or "No separate LLM interpretation generated for this run.",
            "",
            "## Suggested Remediation (Advisory Only)",
            *[f"- {item}" for item in report.suggested_remediation],
            "",
        ]
    )
    return "\n".join(lines)

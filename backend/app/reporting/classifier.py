"""Deterministic evidence-based bug classification derived solely from verified runtime state."""

from __future__ import annotations

from backend.app.models.domain import (
    BugCategory,
    BugClassification,
    EvidenceItem,
    RunRecord,
    SeverityLevel,
    WorkflowEvent,
)


def classify_run_outcome(
    *,
    run: RunRecord,
    events: list[WorkflowEvent],
    evidence: list[EvidenceItem],
) -> BugClassification:
    """Classify verified experiment outcomes using documented deterministic criteria.

    Severity criteria (no arbitrary numeric scores):
    - high: Persisted state corruption occurred (e.g., duplicate committed records or capacity drain).
    - medium: Retry/confirmation/UI mismatch or server error without persisted duplicate corruption.
    - low: Experiment ended inconclusive due to incomplete evidence or unmet fault preconditions.
    - none: Business invariant held and preconditions were satisfied.
    """
    verification = run.verification
    if verification is None:
        return BugClassification(
            categories=["incomplete_evidence"],
            severity="low",
            severity_rationale="Run has no verification record yet.",
            affected_operation=run.logical_operation_id,
            violated_invariant=None,
            supporting_evidence_ids=[e.evidence_id for e in evidence],
            reproduction_conditions=[],
        )

    categories: list[BugCategory] = []
    severity: SeverityLevel = "none"
    rationale = "Business invariant preserved under verified fault conditions."
    violated_invariant: str | None = None

    if verification.status == "passed":
        return BugClassification(
            categories=[],
            severity="none",
            severity_rationale=rationale,
            affected_operation=run.logical_operation_id,
            violated_invariant=None,
            supporting_evidence_ids=list(verification.evidence_ids),
            reproduction_conditions=[
                f"workflow={run.workflow_id}",
                f"mode={run.sandbox_mode}",
                f"experiment={run.experiment}",
            ],
        )

    if verification.status in {"inconclusive", "blocked", "not_executed"}:
        categories.append("incomplete_evidence")
        if verification.failure_stage == "server_side_failure":
            categories.append("unexpected_server_error")
        return BugClassification(
            categories=categories,
            severity="low",
            severity_rationale=(
                "Assigned 'low' because preconditions or runtime execution prevented definitive invariant proof "
                f"(status={verification.status}, stage={verification.failure_stage})."
            ),
            affected_operation=run.logical_operation_id,
            violated_invariant=None,
            supporting_evidence_ids=list(verification.evidence_ids),
            reproduction_conditions=[
                f"workflow={run.workflow_id}",
                f"mode={run.sandbox_mode}",
                f"experiment={run.experiment}",
            ],
        )

    # verification.status == "failed"
    violated_invariant = verification.invariant
    categories.append("invariant_violation")

    if verification.actual_count > verification.expected_max_count:
        categories.append("duplicate_operation")
        if run.experiment in {"post_commit_response_loss", "refresh_during_operation", "repeated_submission"}:
            categories.append("incorrect_retry_handling")
        if run.experiment == "post_commit_response_loss":
            categories.append("lost_confirmation")
        severity = "high"
        rationale = (
            "Assigned 'high' per documented criterion: persisted database state was corrupted by duplicate "
            f"committed records ({verification.actual_count} > max {verification.expected_max_count}) for a single logical operation."
        )
    elif verification.failure_stage == "server_side_failure":
        categories.append("unexpected_server_error")
        severity = "medium"
        rationale = (
            "Assigned 'medium' per documented criterion: server returned >=500 error without duplicate persisted corruption."
        )
    elif verification.failure_stage == "client_side_display_failure":
        categories.append("frontend_backend_state_mismatch")
        categories.append("lost_confirmation")
        severity = "medium"
        rationale = (
            "Assigned 'medium' per documented criterion: backend committed cleanly while browser UI reported an error state."
        )
    else:
        categories.append("incorrect_retry_handling")
        severity = "medium"
        rationale = (
            "Assigned 'medium' per documented criterion: invariant violated without exceeding expected max count."
        )

    conditions = [
        f"workflow={run.workflow_id}",
        f"sandbox_mode={run.sandbox_mode}",
        f"experiment={run.experiment}",
        f"logical_operation_id={run.logical_operation_id}",
    ]
    for ev in events:
        if ev.phase == "fault":
            conditions.append(f"fault_event={ev.event_type}")

    return BugClassification(
        categories=categories,
        severity=severity,
        severity_rationale=rationale,
        affected_operation=run.logical_operation_id,
        violated_invariant=violated_invariant,
        supporting_evidence_ids=list(verification.evidence_ids),
        reproduction_conditions=conditions,
    )

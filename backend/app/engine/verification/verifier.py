"""Independent database/oracle verification engine for FAULTLINE.

This module determines PASS / FAIL / INCONCLUSIVE / BLOCKED exclusively from
actual committed records queried from the independent backend oracle, never
from browser UI text or AI interpretations.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import httpx

from backend.app.models.domain import SandboxMode, VerificationResult


@dataclass(frozen=True)
class OracleSnapshot:
    """Committed state observed from the independent backend oracle."""

    mode: SandboxMode
    run_id: str
    logical_operation_id: str
    committed_count: int
    orders: list[dict[str, Any]]
    raw_payload: dict[str, Any] = field(default_factory=dict)


async def query_sandbox_oracle(
    *,
    sandbox_base_url: str,
    mode: SandboxMode,
    run_id: str,
    logical_operation_id: str,
    timeout_seconds: float = 10.0,
) -> OracleSnapshot:
    """Query the default ordering read-only sandbox oracle endpoint."""
    url = f"{sandbox_base_url.rstrip('/')}/api/oracle/runs/{run_id}/operations/{logical_operation_id}"
    async with httpx.AsyncClient(timeout=timeout_seconds) as client:
        resp = await client.get(url, params={"mode": mode})
        resp.raise_for_status()
        payload = resp.json()
    return OracleSnapshot(
        mode=mode,
        run_id=run_id,
        logical_operation_id=logical_operation_id,
        committed_count=int(payload["committed_count"]),
        orders=list(payload.get("orders", [])),
        raw_payload=payload,
    )


def _first_record_id(snapshot: OracleSnapshot) -> str:
    if not snapshot.orders:
        return "none"
    rec = snapshot.orders[0]
    return str(rec.get("order_id") or rec.get("reservation_id") or rec.get("id") or "record")


def evaluate_experiment_invariant(
    *,
    run_id: str,
    experiment: str,
    final_snapshot: OracleSnapshot,
    evidence_ids: list[str],
    duration_ms: int,
    mid_fault_snapshot: OracleSnapshot | None = None,
    fault_injected: bool = False,
    retry_attempted: bool = False,
    browser_observed_error: bool = False,
    delay_applied_ms: int | None = None,
    submissions_dispatched: int = 1,
    refresh_executed: bool = False,
    workflow_id: str = "ordering_sandbox",
    invariant_id: str | None = None,
    expected_min_count: int = 1,
    expected_max_count: int = 1,
    server_status_before_fault: int | None = None,
    browser_terminal_status: str | None = None,
) -> VerificationResult:
    """Evaluate business invariants solely from independent runtime & DB observations."""
    actual_count = final_snapshot.committed_count
    default_invariant = invariant_id or "one_order_per_logical_operation"

    if experiment == "baseline_normal":
        invariant = default_invariant
        preconditions_met = submissions_dispatched >= 1
        if not preconditions_met:
            status = "inconclusive"
            failure_stage = "before_request_failure"
            details = "Baseline precondition failed: no mutation submission was dispatched."
        elif server_status_before_fault is not None and server_status_before_fault >= 500:
            status = "failed"
            failure_stage = "server_side_failure"
            details = f"Server returned HTTP {server_status_before_fault} during baseline operation."
        elif expected_min_count <= actual_count <= expected_max_count:
            if browser_terminal_status == "error":
                status = "failed"
                failure_stage = "client_side_display_failure"
                details = (
                    f"Server committed {actual_count} record(s), but browser displayed an error state."
                )
            else:
                status = "passed"
                failure_stage = None
                details = (
                    f"Baseline normal submission committed exactly {actual_count} record "
                    f"({_first_record_id(final_snapshot)})."
                )
        else:
            status = "failed"
            failure_stage = "verification_failure"
            details = (
                f"Expected between {expected_min_count} and {expected_max_count} committed records, "
                f"found {actual_count}."
            )
        return VerificationResult(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=expected_max_count,
            expected_min_count=expected_min_count,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            failure_stage=failure_stage,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "post_commit_response_loss":
        invariant = default_invariant
        committed_before_fault = mid_fault_snapshot.committed_count if mid_fault_snapshot else 0

        if server_status_before_fault is not None and server_status_before_fault >= 500:
            return VerificationResult(
                run_id=run_id,
                workflow_id=workflow_id,
                experiment=experiment,
                invariant=invariant,
                expected_max_count=expected_max_count,
                expected_min_count=expected_min_count,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                failure_stage="server_side_failure",
                details=(
                    f"Inconclusive: server returned HTTP {server_status_before_fault} instead of committing "
                    "before response interruption."
                ),
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )

        preconditions_met = (
            fault_injected
            and committed_before_fault >= 1
            and browser_observed_error
            and retry_attempted
        )
        if not fault_injected or committed_before_fault < 1:
            return VerificationResult(
                run_id=run_id,
                workflow_id=workflow_id,
                experiment=experiment,
                invariant=invariant,
                expected_max_count=expected_max_count,
                expected_min_count=expected_min_count,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                failure_stage="verification_failure",
                details=(
                    "Inconclusive: initial operation did not commit before response-loss fault "
                    f"(committed_before_fault={committed_before_fault}, fault_injected={fault_injected})."
                ),
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )
        if not browser_observed_error or not retry_attempted:
            return VerificationResult(
                run_id=run_id,
                workflow_id=workflow_id,
                experiment=experiment,
                invariant=invariant,
                expected_max_count=expected_max_count,
                expected_min_count=expected_min_count,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                failure_stage="client_side_display_failure",
                details=(
                    "Inconclusive: browser error/retry sequence did not complete "
                    f"(browser_observed_error={browser_observed_error}, retry_attempted={retry_attempted})."
                ),
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )

        if expected_min_count <= actual_count <= expected_max_count:
            status = "passed"
            failure_stage = None
            details = (
                f"PASS: Initial request committed (count={committed_before_fault}), response was aborted to browser, "
                f"retry executed with identical logical_operation_id, and final DB count remained {actual_count}."
            )
        elif actual_count > expected_max_count:
            status = "failed"
            failure_stage = "post_commit_response_failure"
            details = (
                f"FAIL (Duplicate Operation Reproduced): Initial request committed (count={committed_before_fault}), "
                f"response was lost before reaching browser, retry re-executed operation, resulting in {actual_count} "
                f"committed records for 1 logical operation (expected max {expected_max_count})."
            )
        else:
            status = "inconclusive"
            failure_stage = "verification_failure"
            details = f"Inconclusive: final committed count {actual_count} inconsistent with pre-fault commit={committed_before_fault}."

        return VerificationResult(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=expected_max_count,
            expected_min_count=expected_min_count,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            failure_stage=failure_stage,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "pre_request_interruption":
        invariant = "aborted_before_delivery_no_commit"
        committed_during_fault = mid_fault_snapshot.committed_count if mid_fault_snapshot else -1
        preconditions_met = fault_injected and committed_during_fault >= 0 and retry_attempted
        if not preconditions_met:
            return VerificationResult(
                run_id=run_id,
                workflow_id=workflow_id,
                experiment=experiment,
                invariant=invariant,
                expected_max_count=expected_max_count,
                expected_min_count=expected_min_count,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                failure_stage="before_request_failure",
                details="Inconclusive: pre-request fault preconditions or retry did not complete.",
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )
        if committed_during_fault != 0:
            status = "failed"
            failure_stage = "before_request_failure"
            details = (
                f"FAIL: Pre-request abort still resulted in {committed_during_fault} committed record(s) before retry."
            )
        elif expected_min_count <= actual_count <= expected_max_count:
            status = "passed"
            failure_stage = None
            details = (
                f"PASS: Aborted-before-delivery request left 0 committed records; subsequent retry committed {actual_count}."
            )
        else:
            status = "failed"
            failure_stage = "verification_failure"
            details = (
                f"FAIL: Pre-request abort left 0 records, but final count after retry was {actual_count}."
            )
        return VerificationResult(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=expected_max_count,
            expected_min_count=expected_min_count,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            failure_stage=failure_stage,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "delayed_response":
        invariant = "delayed_response_single_commit"
        preconditions_met = fault_injected and (delay_applied_ms or 0) > 0
        if not preconditions_met:
            status = "inconclusive"
            failure_stage = "verification_failure"
            details = "Inconclusive: bounded delay fault was not applied."
        elif expected_min_count <= actual_count <= expected_max_count:
            status = "passed"
            failure_stage = None
            details = (
                f"PASS: Under {delay_applied_ms}ms response delay, client waited cleanly and DB committed {actual_count} record."
            )
        else:
            status = "failed"
            failure_stage = "duplicate_submission"
            details = (
                f"FAIL: Under {delay_applied_ms}ms response delay, DB committed {actual_count} records (expected max {expected_max_count})."
            )
        return VerificationResult(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=expected_max_count,
            expected_min_count=expected_min_count,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            failure_stage=failure_stage,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "repeated_submission":
        invariant = default_invariant
        preconditions_met = submissions_dispatched >= 2
        if not preconditions_met:
            status = "inconclusive"
            failure_stage = "verification_failure"
            details = (
                f"Inconclusive: expected at least 2 submissions for repeated_submission, observed {submissions_dispatched}."
            )
        elif expected_min_count <= actual_count <= expected_max_count:
            status = "passed"
            failure_stage = None
            details = (
                f"PASS: {submissions_dispatched} submissions with identical logical_operation_id produced {actual_count} committed record."
            )
        else:
            status = "failed"
            failure_stage = "duplicate_submission"
            details = (
                f"FAIL (Repeated Submission Duplicate): {submissions_dispatched} submissions produced "
                f"{actual_count} committed records for 1 logical operation (expected max {expected_max_count})."
            )
        return VerificationResult(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=expected_max_count,
            expected_min_count=expected_min_count,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            failure_stage=failure_stage,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "refresh_during_operation":
        invariant = default_invariant
        preconditions_met = refresh_executed
        if not preconditions_met:
            status = "inconclusive"
            failure_stage = "verification_failure"
            details = "Inconclusive: browser refresh during operation was not executed."
        elif expected_min_count <= actual_count <= expected_max_count:
            status = "passed"
            failure_stage = None
            details = (
                f"PASS: Page refresh mid-operation + recovery preserved single committed record (count={actual_count})."
            )
        elif actual_count > expected_max_count:
            status = "failed"
            failure_stage = "post_commit_response_failure"
            details = (
                f"FAIL (Refresh + Retry Duplicate): Page refresh mid-operation followed by recovery submit "
                f"created {actual_count} committed records (expected max {expected_max_count})."
            )
        else:
            status = "inconclusive"
            failure_stage = "verification_failure"
            details = "Inconclusive: 0 committed records observed after refresh and recovery."
        return VerificationResult(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=expected_max_count,
            expected_min_count=expected_min_count,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            failure_stage=failure_stage,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    return VerificationResult(
        run_id=run_id,
        workflow_id=workflow_id,
        experiment=experiment,
        invariant="unknown",
        expected_max_count=expected_max_count,
        expected_min_count=expected_min_count,
        actual_count=actual_count,
        status="not_executed",
        preconditions_met=False,
        failure_stage="verification_failure",
        details=f"Unknown experiment '{experiment}'.",
        evidence_ids=list(evidence_ids),
        duration_ms=duration_ms,
    )


class StateVerifier:
    """Adapter-aware independent verification engine."""

    def evaluate(
        self,
        *,
        run_id: str,
        workflow_id: str,
        experiment: str,
        invariant_id: str,
        expected_min_count: int,
        expected_max_count: int,
        final_snapshot: OracleSnapshot,
        evidence_ids: list[str],
        duration_ms: int,
        mid_fault_snapshot: OracleSnapshot | None = None,
        fault_injected: bool = False,
        retry_attempted: bool = False,
        browser_observed_error: bool = False,
        delay_applied_ms: int | None = None,
        submissions_dispatched: int = 1,
        refresh_executed: bool = False,
        server_status_before_fault: int | None = None,
        browser_terminal_status: str | None = None,
    ) -> VerificationResult:
        return evaluate_experiment_invariant(
            run_id=run_id,
            workflow_id=workflow_id,
            experiment=experiment,
            invariant_id=invariant_id,
            expected_min_count=expected_min_count,
            expected_max_count=expected_max_count,
            final_snapshot=final_snapshot,
            evidence_ids=evidence_ids,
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

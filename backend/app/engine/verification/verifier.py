"""Independent database/oracle verification engine for FAULTLINE.

This module determines PASS / FAIL / INCONCLUSIVE / BLOCKED exclusively from
actual committed records queried from the independent backend oracle, never
from browser UI text or AI interpretations.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from backend.app.models.domain import SandboxMode, VerificationResult


@dataclass(frozen=True)
class OracleSnapshot:
    """Committed state observed from the independent sandbox oracle."""

    mode: SandboxMode
    run_id: str
    logical_operation_id: str
    committed_count: int
    orders: list[dict[str, Any]]


async def query_sandbox_oracle(
    *,
    sandbox_base_url: str,
    mode: SandboxMode,
    run_id: str,
    logical_operation_id: str,
    timeout_seconds: float = 10.0,
) -> OracleSnapshot:
    """Query the read-only sandbox oracle endpoint for actual committed orders."""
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
    )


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
) -> VerificationResult:
    """Evaluate business invariants solely from independent runtime & DB observations."""
    actual_count = final_snapshot.committed_count

    if experiment == "baseline_normal":
        invariant = "one_order_per_logical_operation"
        preconditions_met = submissions_dispatched >= 1
        if not preconditions_met:
            status = "inconclusive"
            details = "Baseline precondition failed: no order submission was dispatched."
        elif actual_count == 1:
            status = "passed"
            details = f"Baseline normal submission committed exactly 1 order ({final_snapshot.orders[0]['order_id']})."
        else:
            status = "failed"
            details = f"Expected exactly 1 committed order in baseline, found {actual_count}."
        return VerificationResult(
            run_id=run_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=1,
            expected_min_count=1,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "post_commit_response_loss":
        invariant = "one_order_per_logical_operation"
        committed_before_fault = mid_fault_snapshot.committed_count if mid_fault_snapshot else 0
        preconditions_met = (
            fault_injected
            and committed_before_fault >= 1
            and browser_observed_error
            and retry_attempted
        )
        if not fault_injected or committed_before_fault < 1:
            return VerificationResult(
                run_id=run_id,
                experiment=experiment,
                invariant=invariant,
                expected_max_count=1,
                expected_min_count=1,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                details=(
                    "Inconclusive: initial order did not commit to the database before response-loss fault "
                    f"(committed_before_fault={committed_before_fault}, fault_injected={fault_injected})."
                ),
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )
        if not browser_observed_error or not retry_attempted:
            return VerificationResult(
                run_id=run_id,
                experiment=experiment,
                invariant=invariant,
                expected_max_count=1,
                expected_min_count=1,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                details=(
                    "Inconclusive: browser error/retry sequence did not complete "
                    f"(browser_observed_error={browser_observed_error}, retry_attempted={retry_attempted})."
                ),
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )

        if actual_count == 1:
            status = "passed"
            details = (
                f"PASS: Initial request committed (count={committed_before_fault}), response was aborted to browser, "
                f"retry executed with identical logical_operation_id, and final DB count remained 1."
            )
        elif actual_count > 1:
            status = "failed"
            details = (
                f"FAIL (Duplicate Order Bug Reproduced): Initial request committed (count={committed_before_fault}), "
                f"response was lost before reaching browser, retry re-executed operation, resulting in {actual_count} "
                "committed orders for 1 logical operation (expected max 1)."
            )
        else:
            status = "inconclusive"
            details = f"Inconclusive: final committed count unexpectedly 0 after pre-fault commit={committed_before_fault}."

        return VerificationResult(
            run_id=run_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=1,
            expected_min_count=1,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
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
                experiment=experiment,
                invariant=invariant,
                expected_max_count=1,
                expected_min_count=1,
                actual_count=actual_count,
                status="inconclusive",
                preconditions_met=False,
                details="Inconclusive: pre-request fault preconditions or retry did not complete.",
                evidence_ids=list(evidence_ids),
                duration_ms=duration_ms,
            )
        if committed_during_fault != 0:
            status = "failed"
            details = (
                f"FAIL: Pre-request abort still resulted in {committed_during_fault} committed order(s) "
                "before retry."
            )
        elif actual_count == 1:
            status = "passed"
            details = (
                "PASS: Aborted-before-delivery request left 0 committed orders; "
                "subsequent retry committed exactly 1 order."
            )
        else:
            status = "failed"
            details = (
                f"FAIL: Pre-request abort left 0 orders, but final count after retry was {actual_count} (expected 1)."
            )
        return VerificationResult(
            run_id=run_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=1,
            expected_min_count=1,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "delayed_response":
        invariant = "delayed_response_single_commit"
        preconditions_met = fault_injected and (delay_applied_ms or 0) > 0
        if not preconditions_met:
            status = "inconclusive"
            details = "Inconclusive: bounded delay fault was not applied."
        elif actual_count == 1:
            status = "passed"
            details = (
                f"PASS: Under {delay_applied_ms}ms response delay, client waited cleanly and DB committed exactly 1 order."
            )
        else:
            status = "failed"
            details = (
                f"FAIL: Under {delay_applied_ms}ms response delay, DB committed {actual_count} orders (expected 1)."
            )
        return VerificationResult(
            run_id=run_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=1,
            expected_min_count=1,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "repeated_submission":
        invariant = "one_order_per_logical_operation"
        preconditions_met = submissions_dispatched >= 2
        if not preconditions_met:
            status = "inconclusive"
            details = (
                f"Inconclusive: expected at least 2 submissions for repeated_submission, observed {submissions_dispatched}."
            )
        elif actual_count == 1:
            status = "passed"
            details = (
                f"PASS: {submissions_dispatched} submissions with identical logical_operation_id produced exactly 1 committed order."
            )
        else:
            status = "failed"
            details = (
                f"FAIL (Repeated Submission Duplicate): {submissions_dispatched} submissions produced "
                f"{actual_count} committed orders for 1 logical operation."
            )
        return VerificationResult(
            run_id=run_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=1,
            expected_min_count=1,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    if experiment == "refresh_during_operation":
        invariant = "one_order_per_logical_operation"
        preconditions_met = refresh_executed
        if not preconditions_met:
            status = "inconclusive"
            details = "Inconclusive: browser refresh during operation was not executed."
        elif actual_count == 1:
            status = "passed"
            details = (
                "PASS: Page refresh mid-operation + recovery retry preserved single committed order (count=1)."
            )
        elif actual_count > 1:
            status = "failed"
            details = (
                f"FAIL (Refresh + Retry Duplicate): Page refresh mid-operation followed by recovery retry "
                f"created {actual_count} committed orders (expected max 1)."
            )
        else:
            status = "inconclusive"
            details = "Inconclusive: 0 committed orders observed after refresh and recovery."
        return VerificationResult(
            run_id=run_id,
            experiment=experiment,
            invariant=invariant,
            expected_max_count=1,
            expected_min_count=1,
            actual_count=actual_count,
            status=status,
            preconditions_met=preconditions_met,
            details=details,
            evidence_ids=list(evidence_ids),
            duration_ms=duration_ms,
        )

    return VerificationResult(
        run_id=run_id,
        experiment=experiment,
        invariant="unknown",
        expected_max_count=1,
        expected_min_count=1,
        actual_count=actual_count,
        status="not_executed",
        preconditions_met=False,
        details=f"Unknown experiment '{experiment}'.",
        evidence_ids=list(evidence_ids),
        duration_ms=duration_ms,
    )

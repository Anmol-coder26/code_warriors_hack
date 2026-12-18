"""Pydantic models for workflows, experiments, runs, verification, classification, reproducibility, and reports."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

SandboxMode = Literal["vulnerable", "protected"]
VerificationStatus = Literal["passed", "failed", "blocked", "inconclusive", "not_executed"]
RunLifecycleStatus = Literal[
    "queued",
    "running",
    "completed",
    "failed",
    "blocked",
    "inconclusive",
    "error",
]
ExperimentName = Literal[
    "baseline_normal",
    "post_commit_response_loss",
    "pre_request_interruption",
    "delayed_response",
    "repeated_submission",
    "refresh_during_operation",
]
BugCategory = Literal[
    "duplicate_operation",
    "incorrect_retry_handling",
    "lost_confirmation",
    "frontend_backend_state_mismatch",
    "unexpected_server_error",
    "invariant_violation",
    "incomplete_evidence",
]
SeverityLevel = Literal["high", "medium", "low", "none"]
AgentExecutionMode = Literal["llm_agent", "rule_based"]


class FaultStrategyMetadata(BaseModel):
    """Structured definition of a fault strategy."""

    name: ExperimentName
    title: str
    description: str
    injection_point: str
    preconditions: list[str]
    execution_logic: str
    expected_invariant: str


class VerificationResult(BaseModel):
    """Independent verification outcome derived solely from runtime & DB state."""

    run_id: str
    workflow_id: str = "ordering_sandbox"
    experiment: str
    invariant: str
    expected_max_count: int = 1
    expected_min_count: int = 1
    actual_count: int = 0
    status: VerificationStatus = "not_executed"
    preconditions_met: bool = False
    failure_stage: str | None = None
    details: str = ""
    evidence_ids: list[str] = Field(default_factory=list)
    duration_ms: int | None = None


class BugClassification(BaseModel):
    """Deterministic evidence-based bug classification (no invented numeric scores)."""

    categories: list[BugCategory] = Field(default_factory=list)
    severity: SeverityLevel = "none"
    severity_rationale: str = ""
    affected_operation: str | None = None
    violated_invariant: str | None = None
    supporting_evidence_ids: list[str] = Field(default_factory=list)
    reproduction_conditions: list[str] = Field(default_factory=list)


class WorkflowEvent(BaseModel):
    """Chronological event captured during an experiment run."""

    event_id: str
    run_id: str
    timestamp: str
    phase: Literal["setup", "browser", "fault", "oracle", "verification", "cleanup", "error"]
    event_type: str
    message: str
    data: dict[str, Any] = Field(default_factory=dict)


class EvidenceItem(BaseModel):
    """Metadata for an artifact captured during an experiment run."""

    evidence_id: str
    run_id: str
    kind: Literal["screenshot", "network_log", "console_log", "oracle_snapshot"]
    label: str
    filename: str
    content_type: str
    created_at: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class RunCreateRequest(BaseModel):
    """API payload to trigger an experiment run."""

    workflow_id: str = Field(default="ordering_sandbox", min_length=2, max_length=64)
    sandbox_mode: SandboxMode
    experiment: ExperimentName
    inputs: dict[str, str | int] = Field(default_factory=dict)
    item_name: str = Field(default="Mechanical Keyboard", min_length=1, max_length=100)
    quantity: int = Field(default=1, ge=1, le=50)
    customer_note: str = Field(default="FAULTLINE test order", max_length=240)
    delay_ms: int = Field(default=2500, ge=250, le=10000)


class RunRepeatRequest(BaseModel):
    """API payload to repeat an existing experiment for reproducibility & comparison."""

    repeat_count: int = Field(default=3, ge=1, le=5)
    compare_protected: bool = Field(default=True)


class ReproducibilityResult(BaseModel):
    """Measured reproducibility and optional protected-mode regression comparison."""

    source_run_id: str
    workflow_id: str
    sandbox_mode: SandboxMode
    experiment: ExperimentName
    total_attempts: int
    fault_confirmed_count: int
    reproduced_count: int
    passed_count: int
    inconclusive_count: int
    blocked_count: int
    reproduction_label: str
    attempt_runs: list[dict[str, Any]]
    protected_comparison: dict[str, Any] | None = None


class RunRecord(BaseModel):
    """Complete persisted experiment run record."""

    run_id: str
    workflow_id: str = "ordering_sandbox"
    sandbox_mode: SandboxMode
    experiment: ExperimentName
    target_url: str
    logical_operation_id: str | None = None
    lifecycle_status: RunLifecycleStatus = "queued"
    verification: VerificationResult | None = None
    strategy_metadata: FaultStrategyMetadata | None = None
    actual_outcome: str | None = None
    runtime_error: str | None = None
    created_at: str
    started_at: str | None = None
    completed_at: str | None = None
    evidence_ids: list[str] = Field(default_factory=list)


class BugReport(BaseModel):
    """Evidence-backed report separating verified findings, explanations, and remediation."""

    report_id: str
    run_id: str
    workflow_id: str = "ordering_sandbox"
    generated_at: str
    experiment: str
    sandbox_mode: SandboxMode
    target_url: str
    summary: str
    bug_reproduced: bool
    classification: BugClassification | None = None
    expected_behaviour: str
    observed_behaviour: str
    business_invariant: str
    verification_result: VerificationResult
    reproduction_steps: list[str]
    timestamps: dict[str, str | None]
    network_observations: list[dict[str, Any]]
    screenshot_references: list[dict[str, str]]
    verified_facts: list[str]
    verified_finding: str = ""
    potential_explanation: str | None = None
    ai_interpretation: str | None = None
    ai_mode: str = "rule_based"
    suggested_remediation: list[str]

export type SandboxMode = "vulnerable" | "protected";

export type VerificationStatus =
  | "passed"
  | "failed"
  | "blocked"
  | "inconclusive"
  | "not_executed";

export type RunLifecycleStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "blocked"
  | "inconclusive"
  | "error";

export interface WorkflowConfigSummary {
  workflow_id: string;
  name: string;
  description: string;
  is_reference_fixture: boolean;
  supported_modes: SandboxMode[];
  supported_faults: ExperimentName[];
  default_inputs: Record<string, string | number>;
}

export type ExperimentName =
  | "baseline_normal"
  | "post_commit_response_loss"
  | "pre_request_interruption"
  | "delayed_response"
  | "repeated_submission"
  | "refresh_during_operation";

export interface HealthResponse {
  status: string;
  service: string;
  execution_mode: string;
  ai_mode: string;
  ai_enabled: boolean;
  sandbox_base_url: string;
  sandbox_reachable: boolean;
  workflow_count: number;
}

export interface FaultStrategyMetadata {
  name: ExperimentName;
  title: string;
  description: string;
  injection_point: string;
  preconditions: string[];
  execution_logic: string;
  expected_invariant: string;
}

export interface VerificationResult {
  run_id: string;
  workflow_id: string;
  experiment: string;
  invariant: string;
  expected_max_count: number;
  expected_min_count: number;
  actual_count: number;
  status: VerificationStatus;
  preconditions_met: boolean;
  failure_stage?: string | null;
  details: string;
  evidence_ids: string[];
  duration_ms: number | null;
}

export interface BugClassification {
  categories: string[];
  severity: "high" | "medium" | "low" | "none";
  severity_rationale: string;
  affected_operation: string | null;
  violated_invariant: string | null;
  supporting_evidence_ids: string[];
  reproduction_conditions: string[];
}

export interface ReproducibilityResult {
  source_run_id: string;
  workflow_id: string;
  sandbox_mode: SandboxMode;
  experiment: ExperimentName;
  total_attempts: number;
  fault_confirmed_count: number;
  reproduced_count: number;
  passed_count: number;
  inconclusive_count: number;
  blocked_count: number;
  reproduction_label: string;
  attempt_runs: Record<string, unknown>[];
  protected_comparison: Record<string, unknown> | null;
}

export interface RunRecord {
  run_id: string;
  workflow_id: string;
  sandbox_mode: SandboxMode;
  experiment: ExperimentName;
  target_url: string;
  logical_operation_id: string | null;
  lifecycle_status: RunLifecycleStatus;
  verification: VerificationResult | null;
  strategy_metadata: FaultStrategyMetadata | null;
  actual_outcome: string | null;
  runtime_error: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  evidence_ids: string[];
}

export interface WorkflowEvent {
  event_id: string;
  run_id: string;
  timestamp: string;
  phase: string;
  event_type: string;
  message: string;
  data: Record<string, unknown>;
}

export interface EvidenceItem {
  evidence_id: string;
  run_id: string;
  kind: "screenshot" | "network_log" | "console_log" | "oracle_snapshot";
  label: string;
  filename: string;
  content_type: string;
  created_at: string;
  metadata: Record<string, unknown>;
}

export interface BugReport {
  report_id: string;
  run_id: string;
  workflow_id: string;
  generated_at: string;
  experiment: string;
  sandbox_mode: SandboxMode;
  target_url: string;
  summary: string;
  bug_reproduced: boolean;
  classification: BugClassification | null;
  expected_behaviour: string;
  observed_behaviour: string;
  business_invariant: string;
  verification_result: VerificationResult;
  reproduction_steps: string[];
  timestamps: Record<string, string | null>;
  network_observations: Record<string, unknown>[];
  screenshot_references: {
    evidence_id: string;
    label: string;
    filename: string;
    download_url: string;
  }[];
  verified_facts: string[];
  verified_finding: string;
  potential_explanation: string | null;
  ai_interpretation: string | null;
  ai_mode: string;
  suggested_remediation: string[];
}

export interface AgentSession {
  session_id: string;
  workflow_id?: string;
  sandbox_mode: SandboxMode;
  execution_mode?: string;
  planner_mode: string;
  ai_enabled: boolean;
  status: string;
  created_at: string;
  completed_at: string | null;
  steps: {
    iteration: number;
    action: string;
    tool_name?: string;
    tool_args?: Record<string, unknown>;
    rationale: string;
    result?: Record<string, unknown>;
    timestamp: string;
  }[];
  summary: string | null;
}

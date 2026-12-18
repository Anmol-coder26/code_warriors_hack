export interface ExtractedRequirement {
  text: string;
  source_field: "acceptance_criteria" | "description" | "summary";
  source_label: string;
}

export interface RequirementMappingResult {
  supported: boolean;
  status_message: string;
  issue_key: string;
  extracted_requirements: ExtractedRequirement[];
  proposed_invariant_id?: string | null;
  proposed_invariant_description?: string | null;
  recommended_workflow_id?: string | null;
  recommended_workflow_name?: string | null;
  recommended_experiment?: string | null;
  recommended_sandbox_mode: "vulnerable" | "protected";
  recommended_inputs: Record<string, string | number>;
  rationale: string;
  mapping_mode: "gemini_structured" | "deterministic_rule_mapper";
  available_workflows: string[];
}

export interface JiraIssueDetails {
  issue_key: string;
  summary: string;
  description: string;
  acceptance_criteria: string;
  labels: string[];
  issue_type: string;
  project_key: string;
  project_name: string;
  linked_issues: Array<{
    key: string;
    summary: string;
    relationship: string;
    status: string;
  }>;
  browse_url: string;
}

export interface RunVerification {
  run_id: string;
  workflow_id: string;
  experiment: string;
  invariant: string;
  expected_max_count: number;
  expected_min_count: number;
  actual_count: number;
  status: string;
  details: string;
}

export interface RunRecord {
  run_id: string;
  workflow_id: string;
  sandbox_mode: "vulnerable" | "protected";
  experiment: string;
  logical_operation_id?: string | null;
  lifecycle_status: string;
  verification?: RunVerification | null;
  actual_outcome?: string | null;
  runtime_error?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export interface EvidenceItem {
  evidence_id: string;
  run_id: string;
  kind: "screenshot" | "network_log" | "console_log" | "oracle_snapshot";
  label: string;
  filename: string;
  content_type: string;
  created_at: string;
}

export interface WorkflowEvent {
  event_id: string;
  timestamp: string;
  phase: string;
  event_type: string;
  message: string;
}

export interface EvaluatedCondition {
  investigation_id: string;
  run_id: string;
  workflow_id: string;
  sandbox_mode: "vulnerable" | "protected";
  experiment: string;
  invariant_id: string;
  verification_status: string;
  actual_count?: number | null;
  expected_max_count?: number | null;
  completed_at?: string | null;
}

export interface ReleaseConfidenceAssessment {
  issue_key: string;
  status: "VERIFIED FOR TESTED CONDITIONS" | "INVARIANT VIOLATED" | "INCONCLUSIVE" | "NOT TESTED";
  summary: string;
  evaluated_conditions: EvaluatedCondition[];
  disclosure: string;
}

export interface JiraBugLinkRecord {
  link_id: string;
  source_issue_key: string;
  investigation_id: string;
  run_id: string;
  bug_issue_key: string;
  bug_issue_url?: string | null;
  project_key: string;
  invariant_id: string;
  created_at: string;
}

export interface ForgeInvestigationRecord {
  investigation_id: string;
  installation_id: string;
  issue_key: string;
  project_key: string;
  issue_summary: string;
  source_requirement: string;
  source_field: string;
  proposed_invariant_id: string;
  workflow_id: string;
  sandbox_mode: "vulnerable" | "protected";
  experiment: string;
  run_id: string;
  created_at: string;
  run?: RunRecord | null;
}

export interface InvestigationDetail {
  investigation: ForgeInvestigationRecord;
  run: RunRecord;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  report?: {
    summary: string;
    expected_behaviour: string;
    observed_behaviour: string;
    business_invariant: string;
    reproduction_steps: string[];
    suggested_remediation: string[];
  } | null;
  release_confidence: ReleaseConfidenceAssessment;
  linked_bug?: JiraBugLinkRecord | null;
}

export interface BugPreviewResponse {
  investigation_id: string;
  run_id: string;
  source_issue_key: string;
  eligible: boolean;
  duplicate_detected: boolean;
  existing_bug?: JiraBugLinkRecord | null;
  project_key: string;
  issue_type: string;
  summary: string;
  description_markdown: string;
  violated_invariant?: string | null;
  expected_behaviour: string;
  observed_behaviour: string;
  reproduction_steps: string[];
}

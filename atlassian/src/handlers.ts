import { createLinkedJiraBug, fetchJiraIssueContext, JiraIssueDetails } from "./jiraClient.js";
import { callFaultlineRemote } from "./remoteClient.js";

export interface IssueRecommendationBundle {
  issue: JiraIssueDetails;
  mapping: Record<string, unknown>;
  issue_history: Record<string, unknown>;
}

export async function handleGetIssueContext(issueKey: string): Promise<IssueRecommendationBundle> {
  const issue = await fetchJiraIssueContext(issueKey);
  const [mapping, issueHistory] = await Promise.all([
    callFaultlineRemote<Record<string, unknown>>("/api/forge/map-issue", {
      method: "POST",
      body: issue,
    }),
    callFaultlineRemote<Record<string, unknown>>(
      `/api/forge/issues/${encodeURIComponent(issue.issue_key)}`
    ),
  ]);
  return { issue, mapping, issue_history: issueHistory };
}

export async function handleRecommendInvestigation(issueKey: string) {
  const issue = await fetchJiraIssueContext(issueKey);
  const mapping = await callFaultlineRemote<Record<string, unknown>>("/api/forge/map-issue", {
    method: "POST",
    body: issue,
  });
  return { issue_key: issue.issue_key, issue_summary: issue.summary, ...mapping };
}

export async function handleStartInvestigation(params: {
  issueKey: string;
  workflowId?: string;
  sandboxMode?: "vulnerable" | "protected";
  experiment?: string;
  inputs?: Record<string, string | number>;
  wait?: boolean;
}) {
  const issue = await fetchJiraIssueContext(params.issueKey);
  let workflowId = params.workflowId;
  let experiment = params.experiment;
  let sourceReq = issue.summary;
  let sourceField = "summary";
  let invariantId = "";
  let inputs = params.inputs ?? {};

  if (!workflowId || !experiment) {
    const mapping = await callFaultlineRemote<{
      supported: boolean;
      status_message: string;
      recommended_workflow_id?: string;
      recommended_experiment?: string;
      recommended_inputs?: Record<string, string | number>;
      proposed_invariant_id?: string;
      extracted_requirements?: Array<{ text: string; source_field: string }>;
    }>("/api/forge/map-issue", {
      method: "POST",
      body: issue,
    });
    if (!mapping.supported || !mapping.recommended_workflow_id || !mapping.recommended_experiment) {
      return {
        started: false,
        reason: mapping.status_message || "No supported investigation available.",
        mapping,
      };
    }
    workflowId = workflowId ?? mapping.recommended_workflow_id;
    experiment = experiment ?? mapping.recommended_experiment;
    invariantId = mapping.proposed_invariant_id ?? "";
    inputs = Object.keys(inputs).length > 0 ? inputs : (mapping.recommended_inputs ?? {});
    const primaryReq = mapping.extracted_requirements?.[0];
    if (primaryReq) {
      sourceReq = primaryReq.text;
      sourceField = primaryReq.source_field;
    }
  }

  const suffix = params.wait ? "?wait=true" : "";
  return callFaultlineRemote<Record<string, unknown>>(`/api/forge/investigations${suffix}`, {
    method: "POST",
    body: {
      issue,
      workflow_id: workflowId,
      sandbox_mode: params.sandboxMode ?? "vulnerable",
      experiment,
      inputs,
      source_requirement: sourceReq,
      source_field: sourceField,
      proposed_invariant_id: invariantId,
    },
  });
}

export async function handleGetInvestigationStatus(investigationId: string) {
  return callFaultlineRemote<Record<string, unknown>>(
    `/api/forge/investigations/${encodeURIComponent(investigationId)}`
  );
}

export async function handleInspectEvidenceContent(investigationId: string, evidenceId: string) {
  return callFaultlineRemote<Record<string, unknown>>(
    `/api/forge/investigations/${encodeURIComponent(investigationId)}/evidence/${encodeURIComponent(evidenceId)}`
  );
}

export async function handleReproduceFinding(params: {
  investigationId: string;
  repeatCount?: number;
  compareProtected?: boolean;
}) {
  return callFaultlineRemote<Record<string, unknown>>(
    `/api/forge/investigations/${encodeURIComponent(params.investigationId)}/repeat`,
    {
      method: "POST",
      body: {
        repeat_count: Math.min(Math.max(params.repeatCount ?? 3, 1), 5),
        compare_protected: params.compareProtected ?? true,
      },
    }
  );
}

export async function handleCompareProtected(investigationId: string) {
  return callFaultlineRemote<Record<string, unknown>>(
    `/api/forge/investigations/${encodeURIComponent(investigationId)}/compare-protected`,
    { method: "POST", body: {} }
  );
}

export async function handlePreviewJiraBug(params: {
  investigationId: string;
  allowDuplicate?: boolean;
}) {
  return callFaultlineRemote<Record<string, unknown>>("/api/forge/bugs/preview", {
    method: "POST",
    body: {
      investigation_id: params.investigationId,
      allow_duplicate: Boolean(params.allowDuplicate),
    },
  });
}

export async function handlePublishJiraBug(params: {
  investigationId: string;
  confirmPublish?: boolean;
  allowDuplicate?: boolean;
}) {
  const preview = await callFaultlineRemote<{
    investigation_id: string;
    run_id: string;
    source_issue_key: string;
    eligible: boolean;
    duplicate_detected: boolean;
    existing_bug?: { bug_issue_key: string; bug_issue_url?: string };
    project_key: string;
    issue_type: string;
    summary: string;
    description_markdown: string;
    violated_invariant?: string;
  }>("/api/forge/bugs/preview", {
    method: "POST",
    body: {
      investigation_id: params.investigationId,
      allow_duplicate: Boolean(params.allowDuplicate),
    },
  });

  if (!preview.eligible) {
    return {
      created: false,
      reason: "Investigation did not fail invariant verification; refusing to log false-positive bug.",
      preview,
    };
  }

  if (preview.duplicate_detected && !params.allowDuplicate) {
    return {
      created: false,
      duplicate_prevented: true,
      reason: `A linked Jira bug (${preview.existing_bug?.bug_issue_key}) already exists for this finding.`,
      preview,
    };
  }

  if (!params.confirmPublish) {
    return {
      created: false,
      requires_confirmation: true,
      reason: "Preview generated cleanly. Pass confirmPublish=true after developer approval to create Jira issue.",
      preview,
    };
  }

  const created = await createLinkedJiraBug({
    sourceIssueKey: preview.source_issue_key,
    projectKey: preview.project_key,
    summary: preview.summary,
    descriptionText: preview.description_markdown,
  });

  const link = await callFaultlineRemote<Record<string, unknown>>("/api/forge/bugs/record", {
    method: "POST",
    body: {
      investigation_id: preview.investigation_id,
      bug_issue_key: created.bug_issue_key,
      bug_issue_url: created.bug_issue_url,
      project_key: preview.project_key,
      invariant_id: preview.violated_invariant ?? "",
    },
  });

  return {
    created: true,
    ...created,
    link,
  };
}

export async function handleGetWorkbenchSummary() {
  return callFaultlineRemote<Record<string, unknown>>("/api/forge/workbench");
}

import Resolver from "@forge/resolver";

import {
  handleCompareProtected,
  handleGetInvestigationStatus,
  handleGetIssueContext,
  handleGetWorkbenchSummary,
  handleInspectEvidenceContent,
  handlePreviewJiraBug,
  handlePublishJiraBug,
  handleRecommendInvestigation,
  handleReproduceFinding,
  handleStartInvestigation,
} from "./handlers.js";

const resolver = new Resolver();

resolver.define("getIssueInvestigationContext", async ({ payload, context }) => {
  const issueKey = String(payload?.issueKey ?? context?.extension?.issue?.key ?? "").trim();
  if (!issueKey) throw new Error("Missing Jira issueKey in resolver context.");
  return handleGetIssueContext(issueKey);
});

resolver.define("recommendInvestigation", async ({ payload, context }) => {
  const issueKey = String(payload?.issueKey ?? context?.extension?.issue?.key ?? "").trim();
  if (!issueKey) throw new Error("Missing Jira issueKey.");
  return handleRecommendInvestigation(issueKey);
});

resolver.define("startInvestigation", async ({ payload, context }) => {
  const issueKey = String(payload?.issueKey ?? context?.extension?.issue?.key ?? "").trim();
  if (!issueKey) throw new Error("Missing Jira issueKey.");
  return handleStartInvestigation({
    issueKey,
    workflowId: payload?.workflowId ? String(payload.workflowId) : undefined,
    sandboxMode: payload?.sandboxMode === "protected" ? "protected" : "vulnerable",
    experiment: payload?.experiment ? String(payload.experiment) : undefined,
    inputs: (payload?.inputs as Record<string, string | number> | undefined) ?? undefined,
    wait: Boolean(payload?.wait),
  });
});

resolver.define("getInvestigationStatus", async ({ payload }) => {
  const investigationId = String(payload?.investigationId ?? "").trim();
  if (!investigationId) throw new Error("Missing investigationId.");
  return handleGetInvestigationStatus(investigationId);
});

resolver.define("inspectEvidenceContent", async ({ payload }) => {
  const investigationId = String(payload?.investigationId ?? "").trim();
  const evidenceId = String(payload?.evidenceId ?? "").trim();
  if (!investigationId || !evidenceId) throw new Error("Missing investigationId or evidenceId.");
  return handleInspectEvidenceContent(investigationId, evidenceId);
});

resolver.define("reproduceFinding", async ({ payload }) => {
  const investigationId = String(payload?.investigationId ?? "").trim();
  if (!investigationId) throw new Error("Missing investigationId.");
  return handleReproduceFinding({
    investigationId,
    repeatCount: typeof payload?.repeatCount === "number" ? payload.repeatCount : 3,
    compareProtected: payload?.compareProtected !== false,
  });
});

resolver.define("compareProtectedExecution", async ({ payload }) => {
  const investigationId = String(payload?.investigationId ?? "").trim();
  if (!investigationId) throw new Error("Missing investigationId.");
  return handleCompareProtected(investigationId);
});

resolver.define("previewJiraBug", async ({ payload }) => {
  const investigationId = String(payload?.investigationId ?? "").trim();
  if (!investigationId) throw new Error("Missing investigationId.");
  return handlePreviewJiraBug({
    investigationId,
    allowDuplicate: Boolean(payload?.allowDuplicate),
  });
});

resolver.define("publishJiraBug", async ({ payload }) => {
  const investigationId = String(payload?.investigationId ?? "").trim();
  if (!investigationId) throw new Error("Missing investigationId.");
  return handlePublishJiraBug({
    investigationId,
    confirmPublish: Boolean(payload?.confirmPublish),
    allowDuplicate: Boolean(payload?.allowDuplicate),
  });
});

resolver.define("getWorkbenchSummary", async () => {
  return handleGetWorkbenchSummary();
});

export const handler = resolver.getDefinitions();

// Action entrypoints for Forge Rovo MCP (rovo:mcp) and Rovo Release Confidence Agent (rovo:agent)
function extractInputs(event: unknown): Record<string, unknown> {
  const ev = (event ?? {}) as { payload?: { inputs?: Record<string, unknown> }; inputs?: Record<string, unknown> };
  return ev.payload?.inputs ?? ev.inputs ?? (ev as Record<string, unknown>);
}

export async function actionGetIssueContext(event: unknown) {
  const inputs = extractInputs(event);
  const issueKey = String(inputs.issueKey ?? "").trim();
  if (!issueKey) return { error: "issueKey is required (e.g. PROJ-12)" };
  return handleGetIssueContext(issueKey);
}

export async function actionRecommendInvestigation(event: unknown) {
  const inputs = extractInputs(event);
  const issueKey = String(inputs.issueKey ?? "").trim();
  if (!issueKey) return { error: "issueKey is required (e.g. PROJ-12)" };
  return handleRecommendInvestigation(issueKey);
}

export async function actionStartInvestigation(event: unknown) {
  const inputs = extractInputs(event);
  const issueKey = String(inputs.issueKey ?? "").trim();
  if (!issueKey) return { error: "issueKey is required." };
  return handleStartInvestigation({
    issueKey,
    workflowId: inputs.workflowId ? String(inputs.workflowId) : undefined,
    sandboxMode: inputs.sandboxMode === "protected" ? "protected" : "vulnerable",
    experiment: inputs.experiment ? String(inputs.experiment) : undefined,
    wait: false,
  });
}

export async function actionGetInvestigationStatus(event: unknown) {
  const inputs = extractInputs(event);
  const investigationId = String(inputs.investigationId ?? "").trim();
  if (!investigationId) return { error: "investigationId is required." };
  return handleGetInvestigationStatus(investigationId);
}

export async function actionInspectVerifiedFinding(event: unknown) {
  const inputs = extractInputs(event);
  const investigationId = String(inputs.investigationId ?? "").trim();
  if (!investigationId) return { error: "investigationId is required." };
  const detail = await handleGetInvestigationStatus(investigationId);
  return {
    investigation: detail.investigation,
    verification: (detail.run as Record<string, unknown> | undefined)?.verification ?? null,
    release_confidence: detail.release_confidence,
    report: detail.report,
    evidence: detail.evidence,
  };
}

export async function actionReproduceFinding(event: unknown) {
  const inputs = extractInputs(event);
  const investigationId = String(inputs.investigationId ?? "").trim();
  if (!investigationId) return { error: "investigationId is required." };
  return handleReproduceFinding({
    investigationId,
    repeatCount: typeof inputs.repeatCount === "number" ? inputs.repeatCount : 2,
    compareProtected: inputs.compareProtected !== false,
  });
}

export async function actionCompareProtected(event: unknown) {
  const inputs = extractInputs(event);
  const investigationId = String(inputs.investigationId ?? "").trim();
  if (!investigationId) return { error: "investigationId is required." };
  return handleCompareProtected(investigationId);
}

export async function actionPublishJiraBug(event: unknown) {
  const inputs = extractInputs(event);
  const investigationId = String(inputs.investigationId ?? "").trim();
  if (!investigationId) return { error: "investigationId is required." };
  return handlePublishJiraBug({
    investigationId,
    confirmPublish: Boolean(inputs.confirmPublish),
    allowDuplicate: Boolean(inputs.allowDuplicate),
  });
}

import type {
  AgentSession,
  BugReport,
  EvidenceItem,
  ExperimentName,
  FaultStrategyMetadata,
  HealthResponse,
  ReproducibilityResult,
  RunRecord,
  SandboxMode,
  WorkflowConfigSummary,
  WorkflowEvent,
} from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`HTTP ${resp.status}: ${text || resp.statusText}`);
  }
  return (await resp.json()) as T;
}

export function evidenceFileUrl(runId: string, evidenceId: string): string {
  return `${API_BASE}/api/runs/${encodeURIComponent(runId)}/evidence/${encodeURIComponent(evidenceId)}/file`;
}

export function reportDownloadUrl(runId: string, format: "json" | "markdown"): string {
  return `${API_BASE}/api/runs/${encodeURIComponent(runId)}/report?format=${format}`;
}

export const api = {
  getHealth: () => requestJson<HealthResponse>("/api/health"),
  getWorkflows: () => requestJson<WorkflowConfigSummary[]>("/api/workflows"),
  getExperiments: () => requestJson<FaultStrategyMetadata[]>("/api/experiments"),
  listRuns: () => requestJson<RunRecord[]>("/api/runs?limit=50"),
  getRun: (runId: string) => requestJson<RunRecord>(`/api/runs/${encodeURIComponent(runId)}`),
  getRunEvents: (runId: string) =>
    requestJson<WorkflowEvent[]>(`/api/runs/${encodeURIComponent(runId)}/events`),
  getRunEvidence: (runId: string) =>
    requestJson<EvidenceItem[]>(`/api/runs/${encodeURIComponent(runId)}/evidence`),
  getRunReport: (runId: string) =>
    requestJson<BugReport>(`/api/runs/${encodeURIComponent(runId)}/report?format=json`),
  createRun: (payload: {
    workflow_id: string;
    sandbox_mode: SandboxMode;
    experiment: ExperimentName;
    item_name: string;
    quantity: number;
    delay_ms: number;
  }) =>
    requestJson<RunRecord>("/api/runs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  repeatRun: (runId: string, repeatCount = 3, compareProtected = true) =>
    requestJson<ReproducibilityResult>(`/api/runs/${encodeURIComponent(runId)}/repeat`, {
      method: "POST",
      body: JSON.stringify({ repeat_count: repeatCount, compare_protected: compareProtected }),
    }),
  runAgentInvestigation: (workflowId: string, sandboxMode: SandboxMode, maxIterations = 6) =>
    requestJson<AgentSession>("/api/agent/investigate", {
      method: "POST",
      body: JSON.stringify({
        workflow_id: workflowId,
        sandbox_mode: sandboxMode,
        max_iterations: maxIterations,
      }),
    }),
  listAgentSessions: () => requestJson<AgentSession[]>("/api/agent/sessions?limit=10"),
  fetchEvidenceJson: async (runId: string, evidenceId: string): Promise<unknown> => {
    const resp = await fetch(evidenceFileUrl(runId, evidenceId));
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.json();
  },
};

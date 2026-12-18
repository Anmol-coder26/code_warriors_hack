import type {
  AgentSession,
  AgentToolSpec,
  BugReport,
  EvidenceItem,
  ExperimentName,
  FaultStrategyMetadata,
  HealthResponse,
  ReproducibilityResult,
  RunRecord,
  SandboxMode,
  WorkflowConfig,
  WorkflowEvent,
} from "./types";

export const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export const DEFAULT_GET_TIMEOUT_MS = 10000;
export const LONG_OPERATION_TIMEOUT_MS = 120000;

export class ApiError extends Error {
  status: number | null;
  isTimeout: boolean;
  isNetworkError: boolean;

  constructor(
    message: string,
    opts?: { status?: number | null; isTimeout?: boolean; isNetworkError?: boolean }
  ) {
    super(message);
    this.name = "ApiError";
    this.status = opts?.status ?? null;
    this.isTimeout = opts?.isTimeout ?? false;
    this.isNetworkError = opts?.isNetworkError ?? false;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(`Request timed out after ${Math.round(timeoutMs / 1000)}s`, {
        isTimeout: true,
      });
    }
    throw new ApiError(
      err instanceof Error ? err.message : "Network connection failed",
      { isNetworkError: true }
    );
  } finally {
    window.clearTimeout(timer);
  }
}

async function requestJson<T>(
  path: string,
  opts?: {
    init?: RequestInit;
    timeoutMs?: number;
    retries?: number;
  }
): Promise<T> {
  const method = (opts?.init?.method ?? "GET").toUpperCase();
  const maxRetries = opts?.retries ?? (method === "GET" ? 1 : 0);
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_GET_TIMEOUT_MS;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetchWithTimeout(
        `${API_BASE}${path}`,
        {
          headers: { "Content-Type": "application/json", ...(opts?.init?.headers ?? {}) },
          ...opts?.init,
        },
        timeoutMs
      );
      if (!resp.ok) {
        const text = await resp.text();
        let detail = text || resp.statusText;
        try {
          const parsed = JSON.parse(text) as { detail?: string };
          if (parsed.detail) detail = parsed.detail;
        } catch {
          // keep raw text
        }
        throw new ApiError(`HTTP ${resp.status}: ${detail}`, { status: resp.status });
      }
      return (await resp.json()) as T;
    } catch (err) {
      lastError = err;
      const shouldRetry =
        attempt < maxRetries &&
        err instanceof ApiError &&
        (err.isNetworkError || (err.status !== null && err.status >= 500));
      if (!shouldRetry) {
        throw err;
      }
      await new Promise((r) => window.setTimeout(r, 250));
    }
  }
  throw lastError;
}

export function evidenceFileUrl(runId: string, evidenceId: string): string {
  return `${API_BASE}/api/runs/${encodeURIComponent(runId)}/evidence/${encodeURIComponent(
    evidenceId
  )}/file`;
}

export function reportDownloadUrl(runId: string, format: "json" | "markdown"): string {
  return `${API_BASE}/api/runs/${encodeURIComponent(runId)}/report?format=${format}`;
}

export function subscribeRunStream(
  runId: string,
  handlers: {
    onEvent: (event: WorkflowEvent) => void;
    onTerminalStatus: (lifecycleStatus: string) => void;
    onError: () => void;
  }
): () => void {
  const url = `${API_BASE}/api/runs/${encodeURIComponent(runId)}/stream`;
  const source = new EventSource(url);

  source.addEventListener("workflow_event", (msg) => {
    try {
      const parsed = JSON.parse((msg as MessageEvent<string>).data) as WorkflowEvent;
      handlers.onEvent(parsed);
    } catch {
      // ignore malformed frame
    }
  });

  source.addEventListener("run_status", (msg) => {
    try {
      const parsed = JSON.parse((msg as MessageEvent<string>).data) as {
        lifecycle_status: string;
      };
      handlers.onTerminalStatus(parsed.lifecycle_status);
    } finally {
      source.close();
    }
  });

  source.onerror = () => {
    source.close();
    handlers.onError();
  };

  return () => {
    source.close();
  };
}

export const api = {
  getHealth: () => requestJson<HealthResponse>("/api/health", { timeoutMs: 5000 }),
  getWorkflows: () => requestJson<WorkflowConfig[]>("/api/workflows"),
  getExperiments: () => requestJson<FaultStrategyMetadata[]>("/api/experiments"),
  listRuns: (limit = 100) => requestJson<RunRecord[]>(`/api/runs?limit=${limit}`),
  getRun: (runId: string) => requestJson<RunRecord>(`/api/runs/${encodeURIComponent(runId)}`),
  getRunEvents: (runId: string) =>
    requestJson<WorkflowEvent[]>(`/api/runs/${encodeURIComponent(runId)}/events`),
  getRunEvidence: (runId: string) =>
    requestJson<EvidenceItem[]>(`/api/runs/${encodeURIComponent(runId)}/evidence`),
  getRunReport: (runId: string) =>
    requestJson<BugReport>(`/api/runs/${encodeURIComponent(runId)}/report?format=json`),
  getRunReportMarkdown: async (runId: string): Promise<string> => {
    const resp = await fetchWithTimeout(
      `${API_BASE}/api/runs/${encodeURIComponent(runId)}/report?format=markdown`,
      undefined,
      DEFAULT_GET_TIMEOUT_MS
    );
    if (!resp.ok) {
      throw new ApiError(`HTTP ${resp.status}: Failed to fetch markdown report`, {
        status: resp.status,
      });
    }
    return resp.text();
  },
  createRun: (
    payload: {
      workflow_id: string;
      sandbox_mode: SandboxMode;
      experiment: ExperimentName;
      inputs?: Record<string, string | number>;
      item_name?: string;
      quantity?: number;
      customer_note?: string;
      delay_ms?: number;
    },
    wait = false
  ) =>
    requestJson<RunRecord>(`/api/runs${wait ? "?wait=true" : ""}`, {
      init: {
        method: "POST",
        body: JSON.stringify(payload),
      },
      timeoutMs: wait ? LONG_OPERATION_TIMEOUT_MS : DEFAULT_GET_TIMEOUT_MS,
    }),
  repeatRun: (runId: string, repeatCount = 3, compareProtected = true) =>
    requestJson<ReproducibilityResult>(`/api/runs/${encodeURIComponent(runId)}/repeat`, {
      init: {
        method: "POST",
        body: JSON.stringify({ repeat_count: repeatCount, compare_protected: compareProtected }),
      },
      timeoutMs: LONG_OPERATION_TIMEOUT_MS,
    }),
  getAgentTools: () => requestJson<AgentToolSpec[]>("/api/agent/tools"),
  runAgentInvestigation: (payload: {
    workflow_id: string;
    sandbox_mode: SandboxMode;
    objective: string;
    max_iterations: number;
    max_experiments: number;
  }) =>
    requestJson<AgentSession>("/api/agent/investigate", {
      init: {
        method: "POST",
        body: JSON.stringify(payload),
      },
      timeoutMs: LONG_OPERATION_TIMEOUT_MS,
    }),
  listAgentSessions: () => requestJson<AgentSession[]>("/api/agent/sessions?limit=20"),
  fetchEvidenceJson: async (runId: string, evidenceId: string): Promise<unknown> => {
    const resp = await fetchWithTimeout(
      evidenceFileUrl(runId, evidenceId),
      undefined,
      DEFAULT_GET_TIMEOUT_MS
    );
    if (!resp.ok) {
      throw new ApiError(`HTTP ${resp.status}: Failed to fetch evidence`, { status: resp.status });
    }
    return resp.json();
  },
};

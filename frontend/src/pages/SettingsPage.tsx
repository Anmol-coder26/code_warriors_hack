import { API_BASE, DEFAULT_GET_TIMEOUT_MS, LONG_OPERATION_TIMEOUT_MS } from "../api";
import type { HealthResponse, WorkflowConfig } from "../types";

interface SettingsPageProps {
  health: HealthResponse | null;
  workflows: WorkflowConfig[];
  backendReachable: boolean;
  onRefresh: () => void;
}

export function SettingsPage({
  health,
  workflows,
  backendReachable,
  onRefresh,
}: SettingsPageProps) {
  const uniqueOrigins = Array.from(new Set(workflows.flatMap((w) => w.allowed_origins)));

  return (
    <div className="max-w-3xl space-y-5">
      <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Backend & Sandbox Diagnostics
          </h2>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-200 hover:border-slate-500"
          >
            Re-check Health
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Backend API Endpoint</div>
            <div className="mt-1 font-mono text-slate-200">
              {API_BASE || "http://127.0.0.1:8000 (via Vite /api proxy)"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              Status: {backendReachable ? "Connected (200 OK)" : "Disconnected"}
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Controlled Sandbox Target</div>
            <div className="mt-1 font-mono text-slate-200">
              {health?.sandbox_base_url ?? "http://127.0.0.1:8001"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">
              Reachable: {health ? String(health.sandbox_reachable) : "unknown"}
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Agent Execution Mode</div>
            <div className="mt-1 font-mono text-slate-200">
              {health?.execution_mode ?? "unknown"} ({health?.ai_mode ?? "unknown"})
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Configured server-side via GEMINI_API_KEY in backend/.env.
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Frontend HTTP Timeouts</div>
            <div className="mt-1 font-mono text-slate-200">
              GET: {DEFAULT_GET_TIMEOUT_MS}ms | Long Ops: {LONG_OPERATION_TIMEOUT_MS}ms
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Idempotent GETs perform 1 transient retry on network/5xx error.
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 space-y-2">
        <h2 className="text-sm font-semibold text-slate-100">
          Security & Loopback Target Policy
        </h2>
        <p className="text-xs text-slate-400">
          FAULTLINE enforces loopback-only execution. Arbitrary external target URLs are rejected
          by backend schema validation and Playwright route guards.
        </p>
        <div className="mt-2 rounded border border-slate-800 bg-[#090b10] p-3 font-mono text-xs text-emerald-300">
          Allowed origins: {uniqueOrigins.length > 0 ? uniqueOrigins.join(", ") : "127.0.0.1 / localhost"}
        </div>
      </section>
    </div>
  );
}

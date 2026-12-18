import { API_BASE, DEFAULT_GET_TIMEOUT_MS, LONG_OPERATION_TIMEOUT_MS } from "../api";
import { Button, Card } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
import type {
  FaultStrategyMetadata,
  HealthResponse,
  SandboxMode,
  ThemeMode,
  UserPreferences,
  WorkflowConfig,
} from "../types";

interface SettingsPageProps {
  health: HealthResponse | null;
  workflows: WorkflowConfig[];
  experiments: FaultStrategyMetadata[];
  backendReachable: boolean;
  preferences: UserPreferences;
  onUpdatePreferences: (next: UserPreferences) => void;
  onRefresh: () => void;
}

export function SettingsPage({
  health,
  workflows,
  experiments,
  backendReachable,
  preferences,
  onUpdatePreferences,
  onRefresh,
}: SettingsPageProps) {
  const { pushToast } = useToast();
  const uniqueOrigins = Array.from(new Set(workflows.flatMap((w) => w.allowed_origins)));

  const updatePref = (patch: Partial<UserPreferences>, notice: string) => {
    onUpdatePreferences({ ...preferences, ...patch });
    pushToast(notice, "info");
  };

  return (
    <div className="max-w-4xl space-y-5">
      {/* GENERAL */}
      <Card className="space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          General
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Application</div>
            <div className="mt-1 font-mono text-slate-200">FAULTLINE Console</div>
          </div>
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">API Version</div>
            <div className="mt-1 font-mono text-slate-200">v0.2.0</div>
          </div>
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Interface Theme</div>
            <div className="mt-1.5 flex gap-2">
              {(["dark", "light"] as ThemeMode[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => updatePref({ theme: t }, `Switched theme to ${t}`)}
                  className={`rounded border px-2.5 py-1 font-mono text-[11px] uppercase ${
                    preferences.theme === t
                      ? "border-sky-500 bg-sky-500/15 text-sky-200"
                      : "border-slate-700 bg-slate-900 text-slate-400"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {/* CONNECTION */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Connection
          </h2>
          <Button variant="secondary" onClick={onRefresh}>
            Run Health Check
          </Button>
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
        </div>
      </Card>

      {/* EXECUTION */}
      <Card className="space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Execution Defaults (UI Local Preferences)
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <div>
            <label htmlFor="pref-default-wf" className="mb-1 block text-slate-400">
              Default Workflow
            </label>
            <select
              id="pref-default-wf"
              value={preferences.defaultWorkflowId}
              onChange={(e) =>
                updatePref(
                  { defaultWorkflowId: e.target.value },
                  `Default workflow set to ${e.target.value}`
                )
              }
              className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-2 text-slate-100"
            >
              {workflows.length === 0 ? (
                <option value="ordering_sandbox">ordering_sandbox</option>
              ) : (
                workflows.map((w) => (
                  <option key={w.workflow_id} value={w.workflow_id}>
                    {w.name} ({w.workflow_id})
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label htmlFor="pref-default-mode" className="mb-1 block text-slate-400">
              Default Sandbox Mode
            </label>
            <select
              id="pref-default-mode"
              value={preferences.defaultSandboxMode}
              onChange={(e) =>
                updatePref(
                  { defaultSandboxMode: e.target.value as SandboxMode },
                  `Default mode set to ${e.target.value}`
                )
              }
              className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-2 text-slate-100"
            >
              <option value="vulnerable">vulnerable</option>
              <option value="protected">protected</option>
            </select>
          </div>
        </div>
        <div className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs">
          <div className="text-slate-500">Supported Fault Strategies ({experiments.length})</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {experiments.map((e) => (
              <span
                key={e.name}
                className="rounded border border-slate-700 px-2 py-0.5 font-mono text-[11px] text-slate-300"
              >
                {e.name}
              </span>
            ))}
          </div>
        </div>
      </Card>

      {/* AGENT */}
      <Card className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Agent Configuration (Read-Only From Backend)
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Active Execution Mode</div>
            <div className="mt-1 font-mono text-slate-200">
              {health?.execution_mode ?? "unknown"} ({health?.ai_mode ?? "unknown"})
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-[#090b10] p-3">
            <div className="text-slate-500">Gemini Availability</div>
            <div className="mt-1 font-mono text-slate-200">
              {health?.ai_enabled ? "Enabled (GEMINI_API_KEY configured)" : "Disabled (no key set)"}
            </div>
          </div>
        </div>
      </Card>

      {/* EVIDENCE & SECURITY */}
      <Card className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Evidence & Loopback Security Policy
        </h2>
        <div className="text-xs text-slate-400 space-y-1.5">
          <div>
            Client timeouts: GET <span className="font-mono">{DEFAULT_GET_TIMEOUT_MS}ms</span> |
            Long operations <span className="font-mono">{LONG_OPERATION_TIMEOUT_MS}ms</span>.
          </div>
          <div>
            Evidence artifacts are served strictly by <span className="font-mono">evidence_id</span>{" "}
            without exposing server filesystem paths; reports export in JSON and Markdown.
          </div>
        </div>
        <div className="rounded border border-slate-800 bg-[#090b10] p-3 font-mono text-xs text-emerald-300">
          Allowed origins: {uniqueOrigins.length > 0 ? uniqueOrigins.join(", ") : "127.0.0.1 / localhost"}
        </div>
      </Card>
    </div>
  );
}

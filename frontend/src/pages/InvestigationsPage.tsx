import { useEffect, useState } from "react";
import { api } from "../api";
import { IconBot } from "../components/Icons";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";
import type {
  AgentSession,
  AgentToolSpec,
  HealthResponse,
  PageId,
  SandboxMode,
  WorkflowConfig,
} from "../types";

interface InvestigationsPageProps {
  health: HealthResponse | null;
  workflows: WorkflowConfig[];
  sessions: AgentSession[];
  onRunsChanged: () => void;
  onSelectRun: (runId: string, destination?: PageId) => void;
}

export function InvestigationsPage({
  health,
  workflows,
  sessions,
  onRunsChanged,
  onSelectRun,
}: InvestigationsPageProps) {
  const [workflowId, setWorkflowId] = useState("ordering_sandbox");
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>("vulnerable");
  const [objective, setObjective] = useState(
    "Investigate whether the target workflow preserves idempotency and business invariants under real-world faults."
  );
  const [maxIterations, setMaxIterations] = useState(6);
  const [maxExperiments, setMaxExperiments] = useState(5);

  const [tools, setTools] = useState<AgentToolSpec[]>([]);
  const [activeSession, setActiveSession] = useState<AgentSession | null>(sessions[0] ?? null);
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void api
      .getAgentTools()
      .then(setTools)
      .catch(() => setTools([]));
  }, []);

  useEffect(() => {
    if (!activeSession && sessions.length > 0) {
      setActiveSession(sessions[0]);
    }
  }, [sessions, activeSession]);

  const handleInvestigate = async () => {
    setIsRunning(true);
    setErrorMsg(null);
    try {
      const result = await api.runAgentInvestigation({
        workflow_id: workflowId,
        sandbox_mode: sandboxMode,
        objective,
        max_iterations: maxIterations,
        max_experiments: maxExperiments,
      });
      setActiveSession(result);
      onRunsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Investigation failed");
    } finally {
      setIsRunning(false);
    }
  };

  const currentExecMode = activeSession?.execution_mode ?? health?.execution_mode ?? "rule_based";
  const isLlm = currentExecMode === "llm_agent";

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Left: Investigation Controls + Allowlisted Tools + Past Sessions */}
      <div className="space-y-5 xl:col-span-4">
        <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Agent Investigation Setup
            </h2>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                isLlm
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-300"
              }`}
            >
              {currentExecMode}
            </span>
          </div>

          <div className="rounded-md border border-slate-800 bg-[#090b10] p-3 text-[11px] text-slate-400">
            {isLlm ? (
              <span>
                Running with <strong className="text-sky-300">live Gemini LLM</strong> structured
                tool decisions (bounded by allowlist & verifier).
              </span>
            ) : (
              <span>
                Running with <strong className="text-amber-300">rule_based deterministic planner</strong>.{" "}
                Live Gemini verification is <strong className="text-amber-200">blocked</strong> (
                <span className="font-mono">GEMINI_API_KEY</span> is not configured).
              </span>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Investigation Objective</label>
            <textarea
              rows={3}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              className="w-full rounded-md border border-slate-700 bg-[#090b10] p-2.5 text-xs text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Workflow</label>
              <select
                value={workflowId}
                onChange={(e) => setWorkflowId(e.target.value)}
                className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-2 text-xs text-slate-100"
              >
                {workflows.length === 0 ? (
                  <option value="ordering_sandbox">ordering_sandbox</option>
                ) : (
                  workflows.map((w) => (
                    <option key={w.workflow_id} value={w.workflow_id}>
                      {w.workflow_id}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Sandbox Mode</label>
              <select
                value={sandboxMode}
                onChange={(e) => setSandboxMode(e.target.value as SandboxMode)}
                className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="vulnerable">vulnerable</option>
                <option value="protected">protected</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Max Iterations (1–10)</label>
              <input
                type="number"
                min={1}
                max={10}
                value={maxIterations}
                onChange={(e) =>
                  setMaxIterations(Math.min(10, Math.max(1, Number(e.target.value) || 6)))
                }
                className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Max Experiments (1–6)</label>
              <input
                type="number"
                min={1}
                max={6}
                value={maxExperiments}
                onChange={(e) =>
                  setMaxExperiments(Math.min(6, Math.max(1, Number(e.target.value) || 5)))
                }
                className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded border border-red-500/40 bg-red-950/40 p-2.5 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleInvestigate()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <IconBot className="h-4 w-4" />
            <span>{isRunning ? "Investigating Workflow..." : "Start Bounded Investigation"}</span>
          </button>
        </section>

        {/* Session History */}
        <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Saved Sessions ({sessions.length})
          </h3>
          {sessions.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No agent sessions recorded yet.</p>
          ) : (
            <div className="mt-2.5 max-h-60 space-y-1.5 overflow-y-auto">
              {sessions.map((s) => (
                <button
                  key={s.session_id}
                  type="button"
                  onClick={() => setActiveSession(s)}
                  className={`w-full rounded border p-2.5 text-left text-xs ${
                    activeSession?.session_id === s.session_id
                      ? "border-sky-500/50 bg-slate-900"
                      : "border-slate-800 bg-[#090b10] hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-slate-200">{s.session_id}</span>
                    <ModeBadge mode={s.sandbox_mode} />
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                    <span>{s.execution_mode ?? s.planner_mode}</span>
                    <span>{formatIsoDateTime(s.created_at)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Allowlisted Tools */}
        <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Allowlisted Tool Registry ({tools.length})
          </h3>
          <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto">
            {tools.map((t) => (
              <div
                key={t.name}
                className="rounded border border-slate-800 bg-[#090b10] px-2.5 py-1.5 text-[11px]"
              >
                <div className="font-mono text-sky-300">{t.name}</div>
                <div className="text-slate-500">{t.description}</div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Right: Decision -> Execution -> Observation -> Verification -> Adaptation Trace */}
      <div className="space-y-5 xl:col-span-8">
        {!activeSession ? (
          <div className="flex min-h-[380px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/50 p-10 text-center">
            <h2 className="text-base font-semibold text-slate-200">
              No Investigation Session Selected
            </h2>
            <p className="mt-2 max-w-md text-sm text-slate-400">
              Configure an objective and budget on the left to execute a bounded{" "}
              <span className="font-mono text-slate-200">
                PLAN → EXECUTE → OBSERVE → VERIFY → ADAPT
              </span>{" "}
              investigation.
            </p>
          </div>
        ) : (
          <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-mono text-sm font-semibold text-slate-100">
                    {activeSession.session_id}
                  </h2>
                  <ModeBadge mode={activeSession.sandbox_mode} />
                  <StatusBadge status={activeSession.status} />
                  {(() => {
                    const m = activeSession.execution_mode ?? activeSession.planner_mode;
                    const badgeLabel = activeSession.provider_fallback_reason
                      ? "FALLBACK MODE"
                      : m === "llm_agent"
                        ? "LIVE GEMINI AGENT"
                        : "RULE-BASED PLANNER";
                    const tone = activeSession.provider_fallback_reason
                      ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                      : m === "llm_agent"
                        ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                        : "border-slate-600 bg-slate-800/80 text-slate-200";
                    return (
                      <span
                        data-testid="agent-mode-badge"
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${tone}`}
                      >
                        {badgeLabel}
                      </span>
                    );
                  })()}
                </div>
                <div className="mt-1 text-xs text-slate-400 font-mono">
                  execution_mode={activeSession.execution_mode ?? activeSession.planner_mode} ·
                  planner={activeSession.planner_mode} · workflow={activeSession.workflow_id}
                </div>
              </div>
              <div className="text-right font-mono text-[10px] text-slate-400">
                <div>
                  Experiment options:{" "}
                  {tools
                    .filter((t) => t.is_experiment)
                    .map((t) => t.name)
                    .join(", ") || "loading..."}
                </div>
                <div className="text-slate-500">
                  Stopping state: {activeSession.status} ({activeSession.steps.length} iterations,{" "}
                  {activeSession.experiments_executed ??
                    activeSession.steps.filter((s) => s.tool_name && s.tool_name !== "inspect_workflow" && s.tool_name !== "generate_report" && s.tool_name !== "collect_evidence").length}{" "}
                  experiments executed)
                </div>
              </div>
            </div>

            {activeSession.provider_fallback_reason && (
              <div className="rounded border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200">
                FALLBACK MODE active — deterministic planner resumed safely:{" "}
                {activeSession.provider_fallback_reason}
              </div>
            )}

            <div className="rounded border border-slate-800 bg-[#090b10] px-3 py-2 text-[11px] text-slate-300">
              <span className="font-mono uppercase text-[10px] text-slate-500">
                Backend AI Contract:{" "}
              </span>
              planner_mode=<span className="font-mono text-slate-100">{activeSession.planner_mode}</span> ·
              ai_enabled=<span className="font-mono text-slate-100">{String(activeSession.ai_enabled)}</span>{" "}
              {!activeSession.ai_enabled && (
                <span className="ml-1 text-amber-300">
                  (Live Gemini reasoning blocked/unverified without API credentials; using deterministic planner.)
                </span>
              )}
            </div>

            {/* Sequential Investigation Decision Graph (PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT) */}
            {activeSession.steps.length > 0 && (
              <div
                className="rounded-lg border border-slate-800 bg-[#090b10] p-3.5 space-y-2.5"
                data-testid="agent-decision-graph"
              >
                <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  <span>Sequential Investigation Decision Graph</span>
                  <span>{activeSession.steps.length} investigation steps</span>
                </div>
                <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
                  {activeSession.steps.map((step, idx) => {
                    const verStatus =
                      step.observation && typeof step.observation.status === "string"
                        ? step.observation.status
                        : undefined;
                    return (
                      <div key={`graph-${step.iteration}-${idx}`} className="flex items-center gap-2 shrink-0">
                        <div className="w-48 rounded border border-slate-700/80 bg-[#10141c] p-2.5 text-[11px] space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[10px] text-slate-400">
                              STEP {step.iteration}
                            </span>
                            {verStatus && <StatusBadge status={verStatus} />}
                          </div>
                          <div className="font-mono font-semibold text-sky-300 truncate">
                            {step.tool_name ?? step.action}
                          </div>
                          <div className="line-clamp-2 text-[10px] text-slate-400">
                            {step.rationale}
                          </div>
                          {step.adaptation && (
                            <div className="truncate font-mono text-[10px] text-amber-300">
                              → {step.adaptation}
                            </div>
                          )}
                        </div>
                        {idx < activeSession.steps.length - 1 && (
                          <span className="font-mono text-xs text-slate-600" aria-hidden="true">
                            →
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {activeSession.summary && (
              <div className="rounded-lg border border-slate-800 bg-[#090b10] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Final Grounded Conclusion
                </div>
                <p className="mt-1.5 text-sm text-slate-200">{activeSession.summary}</p>
              </div>
            )}

            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Decision & Verification Loop ({activeSession.steps.length} steps)
              </h3>
              {activeSession.steps.map((step) => {
                const linkedRunId =
                  typeof step.result?.run_id === "string" ? step.result.run_id : null;
                const verStatus =
                  step.observation && typeof step.observation.status === "string"
                    ? step.observation.status
                    : undefined;
                return (
                  <div
                    key={`${step.iteration}-${step.timestamp}`}
                    className="rounded-lg border border-slate-800 bg-[#090b10] p-4 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                          Iter {step.iteration}
                        </span>
                        <span className="font-semibold text-sky-300">
                          {step.tool_name ?? step.action}
                        </span>
                        {verStatus && <StatusBadge status={verStatus} />}
                      </div>
                      {step.phase_trace && (
                        <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                          {step.phase_trace.map((ph) => (
                            <span
                              key={ph}
                              className="rounded border border-slate-700 px-1.5 py-0.5 text-slate-400"
                            >
                              {ph}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <p className="text-slate-300">
                      {step.plan_step && (
                        <span className="font-mono text-[11px] text-sky-300">
                          [{step.plan_step}]{" "}
                        </span>
                      )}
                      {step.rationale}
                    </p>

                    {step.tool_args && Object.keys(step.tool_args).length > 0 && (
                      <div className="font-mono text-[10px] text-slate-400">
                        ARGS: {JSON.stringify(step.tool_args)}
                      </div>
                    )}

                    {step.observation && (
                      <div className="rounded border border-slate-800/80 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                        <span className="text-slate-500">OBSERVE: </span>
                        {JSON.stringify(step.observation)}
                      </div>
                    )}

                    {step.adaptation && (
                      <div className="text-[11px] text-amber-300">
                        <span className="font-mono uppercase">ADAPT:</span> {step.adaptation}
                      </div>
                    )}

                    {linkedRunId && (
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onSelectRun(linkedRunId, "experiments")}
                          className="rounded border border-slate-700 px-2 py-1 font-mono text-[11px] text-sky-300 hover:border-sky-500"
                        >
                          Inspect {linkedRunId}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectRun(linkedRunId, "reports")}
                          className="rounded border border-slate-700 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-slate-500"
                        >
                          View Report
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

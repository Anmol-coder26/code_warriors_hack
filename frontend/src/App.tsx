import { useCallback, useEffect, useState } from "react";
import { api, evidenceFileUrl, reportDownloadUrl } from "./api";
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
  VerificationStatus,
  WorkflowConfigSummary,
  WorkflowEvent,
} from "./types";

function statusTone(status: VerificationStatus | string | undefined): string {
  switch (status) {
    case "passed":
      return "border-emerald-500/40 bg-emerald-950/40 text-emerald-300";
    case "failed":
      return "border-red-500/50 bg-red-950/40 text-red-300";
    case "inconclusive":
    case "running":
    case "queued":
      return "border-amber-500/40 bg-amber-950/40 text-amber-300";
    case "blocked":
    case "error":
      return "border-rose-500/40 bg-rose-950/40 text-rose-300";
    default:
      return "border-slate-700 bg-slate-900 text-slate-300";
  }
}

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowConfigSummary[]>([]);
  const [experiments, setExperiments] = useState<FaultStrategyMetadata[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [agentSessions, setAgentSessions] = useState<AgentSession[]>([]);

  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>("ordering_sandbox");
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>("vulnerable");
  const [selectedExperiment, setSelectedExperiment] = useState<ExperimentName>(
    "post_commit_response_loss"
  );
  const [itemName, setItemName] = useState("Mechanical Keyboard");
  const [quantity, setQuantity] = useState(1);
  const [delayMs, setDelayMs] = useState(2500);

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [report, setReport] = useState<BugReport | null>(null);
  const [inspectedEvidence, setInspectedEvidence] = useState<{
    item: EvidenceItem;
    payload: unknown;
  } | null>(null);

  const [activeAgentSession, setActiveAgentSession] = useState<AgentSession | null>(null);
  const [reproResult, setReproResult] = useState<ReproducibilityResult | null>(null);
  const [isRepeating, setIsRepeating] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const refreshSidebar = useCallback(async () => {
    try {
      const [h, wfs, exps, runList, sessions] = await Promise.all([
        api.getHealth(),
        api.getWorkflows(),
        api.getExperiments(),
        api.listRuns(),
        api.listAgentSessions(),
      ]);
      setHealth(h);
      setWorkflows(wfs);
      setExperiments(exps);
      setRuns(runList);
      setAgentSessions(sessions);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? `Backend unreachable: ${err.message}` : "Backend unreachable"
      );
    }
  }, []);

  const loadRunDetails = useCallback(async (runId: string) => {
    try {
      const [runObj, evts, evList] = await Promise.all([
        api.getRun(runId),
        api.getRunEvents(runId),
        api.getRunEvidence(runId),
      ]);
      setActiveRun(runObj);
      setEvents(evts);
      setEvidence(evList);
      if (runObj.lifecycle_status === "completed") {
        try {
          const rep = await api.getRunReport(runId);
          setReport(rep);
        } catch {
          setReport(null);
        }
      } else {
        setReport(null);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to load run details");
    }
  }, []);

  useEffect(() => {
    void refreshSidebar();
  }, [refreshSidebar]);

  useEffect(() => {
    if (!selectedRunId) return;
    setInspectedEvidence(null);
    void loadRunDetails(selectedRunId);
  }, [selectedRunId, loadRunDetails]);

  useEffect(() => {
    if (
      !selectedRunId ||
      !activeRun ||
      (activeRun.lifecycle_status !== "queued" && activeRun.lifecycle_status !== "running")
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void loadRunDetails(selectedRunId);
      void refreshSidebar();
    }, 600);
    return () => window.clearInterval(timer);
  }, [selectedRunId, activeRun, loadRunDetails, refreshSidebar]);

  const handleLaunchRun = async () => {
    setIsLaunching(true);
    setErrorBanner(null);
    setActiveAgentSession(null);
    setReproResult(null);
    try {
      const created = await api.createRun({
        workflow_id: selectedWorkflowId,
        sandbox_mode: sandboxMode,
        experiment: selectedExperiment,
        item_name: itemName,
        quantity,
        delay_ms: delayMs,
      });
      setSelectedRunId(created.run_id);
      setActiveRun(created);
      await refreshSidebar();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to start experiment");
    } finally {
      setIsLaunching(false);
    }
  };

  const handleRepeatRun = async () => {
    if (!activeRun) return;
    setIsRepeating(true);
    setErrorBanner(null);
    try {
      const res = await api.repeatRun(activeRun.run_id, 3, true);
      setReproResult(res);
      await refreshSidebar();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Repeat execution failed");
    } finally {
      setIsRepeating(false);
    }
  };

  const handleRunAgent = async () => {
    setIsAgentRunning(true);
    setErrorBanner(null);
    try {
      const session = await api.runAgentInvestigation(selectedWorkflowId, sandboxMode, 6);
      setActiveAgentSession(session);
      await refreshSidebar();
      // Auto-select the latest run produced by the agent if present
      const latestRunStep = [...session.steps]
        .reverse()
        .find((s) => typeof s.result?.run_id === "string");
      if (latestRunStep && typeof latestRunStep.result?.run_id === "string") {
        setSelectedRunId(latestRunStep.result.run_id);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Agent investigation failed");
    } finally {
      setIsAgentRunning(false);
    }
  };

  const handleInspectJsonEvidence = async (item: EvidenceItem) => {
    if (!activeRun) return;
    try {
      const payload = await api.fetchEvidenceJson(activeRun.run_id, item.evidence_id);
      setInspectedEvidence({ item, payload });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to load evidence payload");
    }
  };

  const screenshots = evidence.filter((e) => e.kind === "screenshot");
  const jsonEvidence = evidence.filter((e) => e.kind !== "screenshot");
  const selectedStrategy = experiments.find((e) => e.name === selectedExperiment);

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-slate-800 bg-[#0d1424] px-6 py-4">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300 border border-sky-500/30">
                FAULTLINE
              </span>
              <h1 className="text-lg font-semibold tracking-tight text-slate-100">
                Autonomous Software Resilience Testing Console
              </h1>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Controlled Playwright fault injection with independent SQLite oracle verification (loopback only).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-full border px-2.5 py-1 font-mono ${
                health?.sandbox_reachable
                  ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                  : "border-red-500/40 bg-red-950/40 text-red-300"
              }`}
            >
              Sandbox: {health?.sandbox_reachable ? "Reachable" : "Offline"}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-slate-300">
              Planner: {health?.ai_mode ?? "unknown"}
            </span>
          </div>
        </div>
      </header>

      {errorBanner && (
        <div className="mx-auto mt-4 max-w-7xl px-6">
          <div className="rounded-lg border border-red-500/40 bg-red-950/40 px-4 py-2.5 text-sm text-red-200">
            {errorBanner}
          </div>
        </div>
      )}

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-6 py-6 lg:grid-cols-12">
        {/* Left column: Controls + Saved Runs */}
        <aside className="space-y-6 lg:col-span-4">
          <section className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
              Execution Controls
            </h2>

            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="workflow-select"
                  className="mb-1.5 block text-xs font-medium text-slate-400"
                >
                  Target Workflow Fixture
                </label>
                <select
                  id="workflow-select"
                  value={selectedWorkflowId}
                  onChange={(e) => setSelectedWorkflowId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                >
                  {workflows.length === 0 ? (
                    <option value="ordering_sandbox">Reference Ordering Sandbox</option>
                  ) : (
                    workflows.map((wf) => (
                      <option key={wf.workflow_id} value={wf.workflow_id}>
                        {wf.name} ({wf.workflow_id})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-400">
                  Authorized Sandbox Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["vulnerable", "protected"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSandboxMode(mode)}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                        sandboxMode === mode
                          ? mode === "vulnerable"
                            ? "border-red-500/60 bg-red-950/50 text-red-200"
                            : "border-emerald-500/60 bg-emerald-950/50 text-emerald-200"
                          : "border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-600"
                      }`}
                    >
                      {mode === "vulnerable" ? "Mode A: Vulnerable" : "Mode B: Protected"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="experiment-select"
                  className="mb-1.5 block text-xs font-medium text-slate-400"
                >
                  Fault Experiment Strategy
                </label>
                <select
                  id="experiment-select"
                  value={selectedExperiment}
                  onChange={(e) => setSelectedExperiment(e.target.value as ExperimentName)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                >
                  {experiments.map((exp) => (
                    <option key={exp.name} value={exp.name}>
                      {exp.title}
                    </option>
                  ))}
                </select>
                {selectedStrategy && (
                  <p className="mt-1.5 text-xs text-slate-400">{selectedStrategy.description}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Item</label>
                  <select
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                  >
                    <option value="Mechanical Keyboard">Mechanical Keyboard</option>
                    <option value="USB-C Dock">USB-C Dock</option>
                    <option value="NVMe SSD 1TB">NVMe SSD 1TB</option>
                    <option value="Ergonomic Mouse">Ergonomic Mouse</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                  />
                </div>
              </div>

              {selectedExperiment === "delayed_response" && (
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Bounded Delay (ms)</label>
                  <input
                    type="number"
                    min={250}
                    max={10000}
                    step={250}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Math.max(250, Number(e.target.value) || 2500))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                  />
                </div>
              )}

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={isLaunching || isAgentRunning}
                  onClick={() => void handleLaunchRun()}
                  className="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
                >
                  {isLaunching ? "Starting Experiment..." : "Execute Real Browser Experiment"}
                </button>
                <button
                  type="button"
                  disabled={isLaunching || isAgentRunning}
                  onClick={() => void handleRunAgent()}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 disabled:opacity-50"
                >
                  {isAgentRunning
                    ? "Running Bounded Investigation..."
                    : `Run Agent Investigation (${health?.ai_mode ?? "planner"})`}
                </button>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                Saved Runs ({runs.length})
              </h2>
              <button
                type="button"
                onClick={() => void refreshSidebar()}
                className="text-xs text-sky-400 hover:underline"
              >
                Refresh
              </button>
            </div>

            {runs.length === 0 ? (
              <p className="mt-4 rounded-lg border border-dashed border-slate-700 p-4 text-xs text-slate-400">
                No experiments have been executed yet. Launch an experiment above to collect real
                verification data and screenshots.
              </p>
            ) : (
              <ul className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1">
                {runs.map((run) => {
                  const badge = run.verification?.status ?? run.lifecycle_status;
                  const isSelected = selectedRunId === run.run_id;
                  return (
                    <li key={run.run_id}>
                      <button
                        type="button"
                        onClick={() => setSelectedRunId(run.run_id)}
                        className={`w-full rounded-lg border p-3 text-left transition ${
                          isSelected
                            ? "border-sky-500/60 bg-slate-900"
                            : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs text-slate-200">{run.run_id}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${statusTone(
                              badge
                            )}`}
                          >
                            {badge}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-xs text-slate-400">
                          <span>{run.experiment}</span>
                          <span className="font-mono">{run.sandbox_mode}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {agentSessions.length > 0 && (
              <div className="mt-5 border-t border-slate-800 pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Recent Agent Sessions ({agentSessions.length})
                </h3>
                <ul className="mt-2 space-y-1.5">
                  {agentSessions.slice(0, 4).map((s) => (
                    <li key={s.session_id}>
                      <button
                        type="button"
                        onClick={() => setActiveAgentSession(s)}
                        className="w-full rounded border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-left text-xs hover:border-slate-700"
                      >
                        <div className="flex justify-between font-mono">
                          <span>{s.session_id}</span>
                          <span className="text-slate-400">{s.sandbox_mode}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">{s.planner_mode}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </aside>

        {/* Right column: Verification, Events, Screenshots, Evidence & Report */}
        <section className="space-y-6 lg:col-span-8">
          {activeAgentSession && (
            <div className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
                  Bounded Agent Investigation — {activeAgentSession.session_id}
                </h2>
                <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-slate-300">
                  mode={activeAgentSession.planner_mode}
                </span>
              </div>
              {activeAgentSession.summary && (
                <p className="mt-3 rounded-lg border border-slate-800 bg-slate-950 p-3 text-sm text-slate-200">
                  {activeAgentSession.summary}
                </p>
              )}
              <div className="mt-3 space-y-2">
                {activeAgentSession.steps.map((step) => (
                  <div
                    key={`${step.iteration}-${step.timestamp}`}
                    className="rounded border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex justify-between font-mono text-slate-300">
                      <span>
                        Step {step.iteration}: {step.tool_name ?? step.action}
                      </span>
                      <span className="text-slate-500">{step.timestamp}</span>
                    </div>
                    <p className="mt-1 text-slate-400">{step.rationale}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!activeRun ? (
            <div className="flex min-h-[380px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#0f172a]/50 p-10 text-center">
              <h2 className="text-base font-semibold text-slate-200">
                No Experiment Run Selected
              </h2>
              <p className="mt-2 max-w-md text-sm text-slate-400">
                Select a saved run from the left panel or execute a new Playwright fault-injection
                experiment to inspect real database verification, screenshots, network traces, and
                reproducible bug reports.
              </p>
            </div>
          ) : (
            <>
              {/* Verified Invariant Panel */}
              <div className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-mono text-base font-semibold text-slate-100">
                        {activeRun.run_id}
                      </h2>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-xs uppercase ${statusTone(
                          activeRun.verification?.status ?? activeRun.lifecycle_status
                        )}`}
                      >
                        {activeRun.verification?.status ?? activeRun.lifecycle_status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      Target: <span className="font-mono">{activeRun.target_url}</span> | Logical Op:{" "}
                      <span className="font-mono text-slate-200">
                        {activeRun.logical_operation_id ?? "pending"}
                      </span>
                    </p>
                  </div>

                  {report && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isRepeating}
                        onClick={() => void handleRepeatRun()}
                        className="rounded border border-sky-500/50 bg-sky-950/50 px-3 py-1.5 text-xs font-medium text-sky-200 hover:border-sky-400 disabled:opacity-50"
                      >
                        {isRepeating ? "Repeating 3x..." : "Repeat 3x & Compare Protected"}
                      </button>
                      <a
                        href={reportDownloadUrl(activeRun.run_id, "json")}
                        download={`faultline-${activeRun.run_id}.json`}
                        className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                      >
                        Export JSON
                      </a>
                      <a
                        href={reportDownloadUrl(activeRun.run_id, "markdown")}
                        download={`faultline-${activeRun.run_id}.md`}
                        className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                      >
                        Export Markdown
                      </a>
                    </div>
                  )}
                </div>

                {activeRun.verification ? (
                  <div className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-slate-800 bg-slate-950 p-4 sm:grid-cols-3">
                    <div>
                      <div className="text-[11px] uppercase text-slate-400">Business Invariant</div>
                      <div className="mt-1 font-mono text-xs text-slate-200">
                        {activeRun.verification.invariant}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] uppercase text-slate-400">
                        Committed Orders (Actual / Max)
                      </div>
                      <div className="mt-1 font-mono text-lg font-bold text-slate-100">
                        {activeRun.verification.actual_count} /{" "}
                        {activeRun.verification.expected_max_count}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] uppercase text-slate-400">
                        Preconditions & Duration
                      </div>
                      <div className="mt-1 font-mono text-xs text-slate-200">
                        met={String(activeRun.verification.preconditions_met)} |{" "}
                        {activeRun.verification.duration_ms ?? 0}ms
                      </div>
                    </div>
                    <div className="sm:col-span-3 border-t border-slate-800 pt-3 text-sm text-slate-300">
                      {activeRun.verification.details}
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-amber-300">
                    Execution in progress ({activeRun.lifecycle_status}) — awaiting independent
                    oracle verification.
                  </p>
                )}
              </div>

              {/* Reproducibility & Protected Regression Comparison */}
              {reproResult && (
                <div className="rounded-xl border border-sky-500/40 bg-[#0f172a] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-sky-300">
                      Reproducibility Verification
                    </h3>
                    <span className="font-mono text-xs text-slate-200">
                      {reproResult.reproduction_label}
                    </span>
                  </div>
                  {reproResult.protected_comparison && (
                    <p className="mt-2 text-xs text-emerald-300">
                      Protected comparison ({String(reproResult.protected_comparison.run_id)}): status=
                      {String(reproResult.protected_comparison.status)} | actual_count=
                      {String(reproResult.protected_comparison.actual_count)}
                    </p>
                  )}
                </div>
              )}

              {/* Screenshots */}
              <div className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                  Captured Browser Screenshots ({screenshots.length})
                </h3>
                {screenshots.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-400">No screenshots captured yet.</p>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                    {screenshots.map((shot) => (
                      <figure
                        key={shot.evidence_id}
                        className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950"
                      >
                        <img
                          src={evidenceFileUrl(activeRun.run_id, shot.evidence_id)}
                          alt={shot.label}
                          className="w-full border-b border-slate-800 object-contain"
                        />
                        <figcaption className="px-3 py-2 text-xs text-slate-300">
                          <div className="font-medium">{shot.label}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {shot.filename}
                          </div>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>

              {/* Chronological Events */}
              <div className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                  Chronological Experiment Events ({events.length})
                </h3>
                <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
                  {events.map((ev) => (
                    <div
                      key={ev.event_id}
                      className="rounded border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                        <span className="text-sky-300">
                          [{ev.phase}] {ev.event_type}
                        </span>
                        <span className="text-slate-500">{ev.timestamp}</span>
                      </div>
                      <p className="mt-1 text-slate-300">{ev.message}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Network, Console & Oracle JSON Evidence */}
              <div className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                  Network, Console & Oracle Evidence ({jsonEvidence.length})
                </h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  {jsonEvidence.map((item) => (
                    <button
                      key={item.evidence_id}
                      type="button"
                      onClick={() => void handleInspectJsonEvidence(item)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        inspectedEvidence?.item.evidence_id === item.evidence_id
                          ? "border-sky-500 bg-sky-950/50 text-sky-200"
                          : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {inspectedEvidence && (
                  <pre className="mt-4 max-h-72 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200">
                    {JSON.stringify(inspectedEvidence.payload, null, 2)}
                  </pre>
                )}
              </div>

              {/* Generated Bug Report */}
              {report && (
                <div className="rounded-xl border border-slate-800 bg-[#0f172a] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                      Generated Evidence-Backed Report
                    </h3>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-xs ${
                        report.bug_reproduced
                          ? "border-red-500/40 bg-red-950/40 text-red-300"
                          : "border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                      }`}
                    >
                      {report.bug_reproduced ? "BUG REPRODUCED" : "INVARIANT PRESERVED"}
                    </span>
                  </div>
                  <p className="mt-3 text-sm text-slate-200">{report.verified_finding || report.summary}</p>
                  {report.classification && (
                    <div className="mt-3 rounded border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
                      <span className="font-mono text-slate-200">
                        Severity: {report.classification.severity.toUpperCase()} | Categories:{" "}
                        {report.classification.categories.join(", ") || "none"}
                      </span>
                      <div className="mt-1 text-slate-400">
                        {report.classification.severity_rationale}
                      </div>
                    </div>
                  )}
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <h4 className="text-xs font-semibold uppercase text-slate-400">
                        Reproduction Steps
                      </h4>
                      <ol className="mt-2 space-y-1 text-xs text-slate-300">
                        {report.reproduction_steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold uppercase text-slate-400">
                        Advisory Remediation
                      </h4>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-300">
                        {report.suggested_remediation.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}

import { useEffect, useState } from "react";
import { api, evidenceFileUrl, subscribeRunStream } from "../api";
import { IconPlay, IconRepeat } from "../components/Icons";
import { ModeBadge, StatusBadge, formatIsoTime } from "../components/StatusBadge";
import type {
  EvidenceItem,
  ExperimentName,
  FaultStrategyMetadata,
  PageId,
  ReproducibilityResult,
  RunRecord,
  SandboxMode,
  WorkflowConfig,
  WorkflowEvent,
} from "../types";

interface ExperimentsPageProps {
  workflows: WorkflowConfig[];
  experiments: FaultStrategyMetadata[];
  initialWorkflowId: string;
  initialMode: SandboxMode;
  initialExperiment: ExperimentName;
  selectedRunId: string | null;
  onSelectRunId: (runId: string) => void;
  onRunsChanged: () => void;
  onNavigate: (page: PageId) => void;
}

const EXECUTION_STAGES = [
  { key: "PLAN", label: "PLAN", phases: ["setup"] },
  { key: "EXECUTE", label: "EXECUTE", phases: ["browser", "fault"] },
  { key: "OBSERVE", label: "OBSERVE", phases: ["oracle"] },
  { key: "VERIFY", label: "VERIFY", phases: ["verification"] },
  { key: "ADAPT", label: "ADAPT / CLEANUP", phases: ["cleanup"] },
] as const;

export function ExperimentsPage({
  workflows,
  experiments,
  initialWorkflowId,
  initialMode,
  initialExperiment,
  selectedRunId,
  onSelectRunId,
  onRunsChanged,
  onNavigate,
}: ExperimentsPageProps) {
  const [workflowId, setWorkflowId] = useState(initialWorkflowId);
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>(initialMode);
  const [experiment, setExperiment] = useState<ExperimentName>(initialExperiment);
  const [delayMs, setDelayMs] = useState(2500);

  // Workflow-specific inputs
  const [itemName, setItemName] = useState("Mechanical Keyboard");
  const [quantity, setQuantity] = useState(1);
  const [customerNote, setCustomerNote] = useState("FAULTLINE test order");
  const [slotName, setSlotName] = useState("GPU Cluster Node 1");
  const [seats, setSeats] = useState(2);
  const [requesterName, setRequesterName] = useState("FAULTLINE QA");

  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [streamMode, setStreamMode] = useState<"idle" | "sse" | "polling">("idle");

  const [repeatCount, setRepeatCount] = useState(3);
  const [compareProtected, setCompareProtected] = useState(true);
  const [reproResult, setReproResult] = useState<ReproducibilityResult | null>(null);

  const [isLaunching, setIsLaunching] = useState(false);
  const [isRepeating, setIsRepeating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setWorkflowId(initialWorkflowId);
  }, [initialWorkflowId]);
  useEffect(() => {
    setSandboxMode(initialMode);
  }, [initialMode]);
  useEffect(() => {
    setExperiment(initialExperiment);
  }, [initialExperiment]);

  const activeWorkflow = workflows.find((w) => w.workflow_id === workflowId);
  const supportedFaults = activeWorkflow?.supported_faults ?? experiments.map((e) => e.name);
  const selectedExpMeta = experiments.find((e) => e.name === experiment);

  const loadRunSnapshot = async (runId: string) => {
    try {
      const [runObj, evts, evs] = await Promise.all([
        api.getRun(runId),
        api.getRunEvents(runId),
        api.getRunEvidence(runId),
      ]);
      setActiveRun(runObj);
      setEvents(evts);
      setEvidence(evs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load run details");
    }
  };

  useEffect(() => {
    if (!selectedRunId) return;
    setReproResult(null);
    setErrorMsg(null);
    void loadRunSnapshot(selectedRunId);
  }, [selectedRunId]);

  // Live SSE stream with automatic polling fallback when run is queued/running
  useEffect(() => {
    if (
      !selectedRunId ||
      !activeRun ||
      (activeRun.lifecycle_status !== "queued" && activeRun.lifecycle_status !== "running")
    ) {
      setStreamMode("idle");
      return;
    }

    let fallbackPollTimer: number | null = null;
    const startPolling = () => {
      setStreamMode("polling");
      if (fallbackPollTimer !== null) return;
      fallbackPollTimer = window.setInterval(() => {
        void loadRunSnapshot(selectedRunId);
        onRunsChanged();
      }, 650);
    };

    setStreamMode("sse");
    const unsubscribe = subscribeRunStream(selectedRunId, {
      onEvent: (ev) => {
        setEvents((prev) =>
          prev.some((p) => p.event_id === ev.event_id) ? prev : [...prev, ev]
        );
      },
      onTerminalStatus: () => {
        setStreamMode("idle");
        void loadRunSnapshot(selectedRunId);
        onRunsChanged();
      },
      onError: () => {
        startPolling();
      },
    });

    return () => {
      unsubscribe();
      if (fallbackPollTimer !== null) {
        window.clearInterval(fallbackPollTimer);
      }
    };
  }, [selectedRunId, activeRun?.lifecycle_status, onRunsChanged]);

  const handleLaunch = async () => {
    setIsLaunching(true);
    setErrorMsg(null);
    setReproResult(null);
    try {
      const inputs: Record<string, string | number> =
        workflowId === "reservation_sandbox"
          ? { slot_name: slotName, seats, requester_name: requesterName }
          : { item_name: itemName, quantity, customer_note: customerNote };

      const created = await api.createRun({
        workflow_id: workflowId,
        sandbox_mode: sandboxMode,
        experiment,
        inputs,
        item_name: itemName,
        quantity,
        customer_note: customerNote,
        delay_ms: delayMs,
      });
      setActiveRun(created);
      setEvents([]);
      setEvidence([]);
      onSelectRunId(created.run_id);
      onRunsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to launch experiment");
    } finally {
      setIsLaunching(false);
    }
  };

  const handleRepeat = async () => {
    if (!activeRun) return;
    setIsRepeating(true);
    setErrorMsg(null);
    try {
      const res = await api.repeatRun(activeRun.run_id, repeatCount, compareProtected);
      setReproResult(res);
      onRunsChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Repeat execution failed");
    } finally {
      setIsRepeating(false);
    }
  };

  const seenPhases = new Set(events.map((e) => e.phase));
  const faultConfirmed = events.some(
    (e) =>
      e.phase === "fault" &&
      (e.event_type.includes("abort") ||
        e.event_type.includes("delay") ||
        e.event_type.includes("double") ||
        e.event_type.includes("refresh"))
  );
  const screenshots = evidence.filter((e) => e.kind === "screenshot");

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Left: Execution Configurator */}
      <div className="space-y-5 xl:col-span-4">
        <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Experiment Configuration
          </h2>

          <div>
            <label htmlFor="exp-workflow-select" className="mb-1.5 block text-xs text-slate-400">
              Workflow Target
            </label>
            <select
              id="exp-workflow-select"
              value={workflowId}
              onChange={(e) => setWorkflowId(e.target.value)}
              className="w-full rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 text-sm text-slate-100"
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
            <span className="mb-1.5 block text-xs text-slate-400">Sandbox Mode</span>
            <div className="grid grid-cols-2 gap-2">
              {(["vulnerable", "protected"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSandboxMode(m)}
                  className={`rounded-md border px-3 py-2 text-xs font-semibold transition ${
                    sandboxMode === m
                      ? m === "vulnerable"
                        ? "border-red-500/60 bg-red-500/15 text-red-200"
                        : "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                      : "border-slate-700 bg-[#090b10] text-slate-400 hover:border-slate-600"
                  }`}
                >
                  {m === "vulnerable" ? "Vulnerable" : "Protected"}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="exp-strategy-select" className="mb-1.5 block text-xs text-slate-400">
              Fault Strategy
            </label>
            <select
              id="exp-strategy-select"
              value={experiment}
              onChange={(e) => setExperiment(e.target.value as ExperimentName)}
              className="w-full rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 text-sm text-slate-100"
            >
              {experiments
                .filter((e) => supportedFaults.includes(e.name))
                .map((e) => (
                  <option key={e.name} value={e.name}>
                    {e.title}
                  </option>
                ))}
            </select>
            {selectedExpMeta && (
              <p className="mt-1.5 text-xs text-slate-400">{selectedExpMeta.description}</p>
            )}
          </div>

          {/* Workflow-specific input fields */}
          {workflowId === "reservation_sandbox" ? (
            <div className="space-y-3 rounded-md border border-slate-800 bg-[#090b10] p-3">
              <div className="text-[11px] font-mono uppercase text-slate-500">
                Reservation Inputs
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Resource Slot</label>
                <select
                  value={slotName}
                  onChange={(e) => setSlotName(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                >
                  <option value="GPU Cluster Node 1">GPU Cluster Node 1 (Cap 5)</option>
                  <option value="Conference Room A">Conference Room A (Cap 5)</option>
                  <option value="Lab Bench 04">Lab Bench 04 (Cap 5)</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Seats (1–5)</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={seats}
                    onChange={(e) =>
                      setSeats(Math.min(5, Math.max(1, Number(e.target.value) || 1)))
                    }
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Requester</label>
                  <input
                    type="text"
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-md border border-slate-800 bg-[#090b10] p-3">
              <div className="text-[11px] font-mono uppercase text-slate-500">Order Inputs</div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Item</label>
                  <select
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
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
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Customer Note</label>
                <input
                  type="text"
                  value={customerNote}
                  onChange={(e) => setCustomerNote(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
            </div>
          )}

          {experiment === "delayed_response" && (
            <div>
              <label className="mb-1 block text-xs text-slate-400">Bounded Delay (ms)</label>
              <input
                type="number"
                min={250}
                max={10000}
                step={250}
                value={delayMs}
                onChange={(e) => setDelayMs(Math.max(250, Number(e.target.value) || 2500))}
                className="w-full rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 text-xs text-slate-100"
              />
            </div>
          )}

          {errorMsg && (
            <div className="rounded-md border border-red-500/40 bg-red-950/40 p-2.5 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={isLaunching}
            onClick={() => void handleLaunch()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            <IconPlay className="h-4 w-4" />
            <span>{isLaunching ? "Launching Chromium..." : "Run Real Experiment"}</span>
          </button>
        </section>

        {/* Repeat & Reproducibility Panel */}
        {activeRun && activeRun.verification && (
          <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Reproducibility Check
              </h2>
              <span className="font-mono text-[11px] text-slate-500">POST /repeat</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="repeat-count-input" className="mb-1 block text-xs text-slate-400">
                  Repetitions (1–5)
                </label>
                <input
                  id="repeat-count-input"
                  type="number"
                  min={1}
                  max={5}
                  value={repeatCount}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    if (!Number.isNaN(parsed)) {
                      setRepeatCount(Math.min(5, Math.max(1, parsed)));
                    }
                  }}
                  className="w-full rounded border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <label className="flex items-center gap-2 pt-5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={compareProtected}
                  onChange={(e) => setCompareProtected(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950"
                />
                <span>Compare Protected</span>
              </label>
            </div>
            <button
              type="button"
              data-testid="repeat-submit-btn"
              disabled={isRepeating}
              onClick={() => void handleRepeat()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500 disabled:opacity-50"
            >
              <IconRepeat className={`h-3.5 w-3.5 ${isRepeating ? "animate-spin" : ""}`} />
              <span>
                {isRepeating ? "Executing Repeat Suite..." : `Repeat ${repeatCount}x & Verify`}
              </span>
            </button>
          </section>
        )}
      </div>

      {/* Right: Execution Monitor + Verification + Evidence */}
      <div className="space-y-6 xl:col-span-8">
        {!activeRun ? (
          <div className="flex min-h-[420px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/50 p-10 text-center">
            <h2 className="text-base font-semibold text-slate-200">
              Execution Monitor Ready
            </h2>
            <p className="mt-2 max-w-md text-sm text-slate-400">
              Select a workflow, sandbox mode, and fault strategy on the left, then click{" "}
              <span className="text-sky-300">Run Real Experiment</span> to stream live Playwright
              execution events and inspect independent database verification.
            </p>
          </div>
        ) : (
          <>
            {/* Execution Monitor Header & Stage Pipeline */}
            <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-100">
                      {activeRun.run_id}
                    </span>
                    <ModeBadge mode={activeRun.sandbox_mode} />
                    <StatusBadge
                      status={activeRun.verification?.status ?? activeRun.lifecycle_status}
                    />
                    {streamMode !== "idle" && (
                      <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                        LIVE ({streamMode.toUpperCase()})
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-400">
                    Workflow: <span className="font-mono text-slate-200">{activeRun.workflow_id}</span>{" "}
                    · Experiment:{" "}
                    <span className="font-mono text-slate-200">{activeRun.experiment}</span> ·
                    Logical Op:{" "}
                    <span className="font-mono text-slate-200">
                      {activeRun.logical_operation_id ?? "pending"}
                    </span>
                  </div>
                </div>

                {activeRun.verification && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate("evidence")}
                      className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-slate-500"
                    >
                      Evidence ({evidence.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate("reports")}
                      className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:border-slate-500"
                    >
                      Open Report
                    </button>
                  </div>
                )}
              </div>

              {/* PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT Stage Strip */}
              <div className="mt-4 grid grid-cols-5 gap-2">
                {EXECUTION_STAGES.map((stage) => {
                  const active = stage.phases.some((p) => seenPhases.has(p));
                  return (
                    <div
                      key={stage.key}
                      className={`rounded border px-2.5 py-2 text-center font-mono text-[11px] ${
                        active
                          ? "border-sky-500/50 bg-sky-500/10 text-sky-200"
                          : "border-slate-800 bg-[#090b10] text-slate-500"
                      }`}
                    >
                      {stage.label}
                    </div>
                  );
                })}
              </div>

              {/* Verification Result Card */}
              {activeRun.verification && (
                <div
                  className={`mt-4 rounded-lg border p-4 ${
                    activeRun.verification.status === "failed"
                      ? "border-red-500/40 bg-red-950/20"
                      : activeRun.verification.status === "passed"
                        ? "border-emerald-500/40 bg-emerald-950/20"
                        : "border-amber-500/40 bg-amber-950/20"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                      Independent Database Verification
                    </div>
                    <div className="font-mono text-xs text-slate-300">
                      Fault Confirmed: {faultConfirmed ? "YES" : "NO"} | Preconditions:{" "}
                      {String(activeRun.verification.preconditions_met)}
                    </div>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-400">
                    Invariant: ONE LOGICAL OPERATION MUST CREATE AT MOST{" "}
                    {activeRun.verification.expected_max_count} RECORD (
                    {activeRun.verification.invariant})
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded border border-slate-800/90 bg-[#090b10] p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Expected Max</div>
                      <div className="mt-0.5 font-mono text-lg font-bold text-slate-100 tabular-nums">
                        {activeRun.verification.expected_max_count}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800/90 bg-[#090b10] p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Actual Committed</div>
                      <div
                        className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${
                          activeRun.verification.status === "failed"
                            ? "text-red-400"
                            : activeRun.verification.status === "passed"
                              ? "text-emerald-400"
                              : "text-amber-300"
                        }`}
                      >
                        {activeRun.verification.actual_count}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800/90 bg-[#090b10] p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Failure Stage</div>
                      <div className="mt-1 font-mono text-xs text-slate-200 truncate">
                        {activeRun.verification.failure_stage ?? "none"}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800/90 bg-[#090b10] p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Duration</div>
                      <div className="mt-1 font-mono text-xs text-slate-200 tabular-nums">
                        {activeRun.verification.duration_ms ?? 0} ms
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-xs text-slate-200">{activeRun.verification.details}</p>
                </div>
              )}
            </section>

            {/* Reproducibility Results Card */}
            {reproResult && (
              <section className="rounded-lg border border-sky-500/40 bg-[#0f131c] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-100">
                    Reproduction Results
                  </h3>
                  <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 font-mono text-xs text-sky-200">
                    {reproResult.reproduction_label}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {reproResult.attempt_runs.map((att) => (
                    <div
                      key={att.run_id}
                      className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-slate-300">Attempt {att.attempt}</span>
                        <StatusBadge status={att.status} />
                      </div>
                      <div className="mt-1.5 font-mono text-[11px] text-slate-400">
                        {att.run_id} · count={att.actual_count ?? "—"}
                      </div>
                    </div>
                  ))}
                </div>
                {reproResult.protected_comparison && (
                  <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-300">
                        Protected Mode Regression Comparison (
                        {reproResult.protected_comparison.run_id})
                      </span>
                      <StatusBadge status={reproResult.protected_comparison.status} />
                    </div>
                    <p className="mt-1 text-slate-300">
                      Actual count: {reproResult.protected_comparison.actual_count} —{" "}
                      {reproResult.protected_comparison.details}
                    </p>
                  </div>
                )}
              </section>
            )}

            {/* Chronological Events Feed */}
            <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Timestamped Execution Events ({events.length})
                </h3>
              </div>
              <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {events.length === 0 ? (
                  <p className="text-xs text-slate-500">Waiting for backend workflow events...</p>
                ) : (
                  events.map((ev) => (
                    <div
                      key={ev.event_id}
                      className="rounded border border-slate-800/80 bg-[#090b10] px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <span
                          className={
                            ev.phase === "fault"
                              ? "text-amber-300"
                              : ev.phase === "verification"
                                ? "text-sky-300"
                                : ev.phase === "error"
                                  ? "text-red-300"
                                  : "text-slate-300"
                          }
                        >
                          [{ev.phase}] {ev.event_type}
                        </span>
                        <span className="text-slate-500">{formatIsoTime(ev.timestamp)}</span>
                      </div>
                      <p className="mt-1 text-slate-300">{ev.message}</p>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Quick Screenshot Preview */}
            {screenshots.length > 0 && (
              <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Browser Evidence Snapshots ({screenshots.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate("evidence")}
                    className="text-xs text-sky-400 hover:underline"
                  >
                    Inspect All Evidence
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                  {screenshots.map((shot) => (
                    <figure
                      key={shot.evidence_id}
                      className="overflow-hidden rounded border border-slate-800 bg-[#090b10]"
                    >
                      <img
                        src={evidenceFileUrl(activeRun.run_id, shot.evidence_id)}
                        alt={shot.label}
                        className="w-full border-b border-slate-800 object-cover"
                      />
                      <figcaption className="p-2 text-[11px] text-slate-300">
                        {shot.label}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

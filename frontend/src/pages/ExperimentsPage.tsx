import { useEffect, useRef, useState } from "react";
import { api, evidenceFileUrl, subscribeRunStream } from "../api";
import { FaultCausalityGraph } from "../components/FaultCausalityGraph";
import { IconPlay, IconRepeat } from "../components/Icons";
import { InvariantInspector } from "../components/InvariantInspector";
import { ModeBadge, StatusBadge, formatIsoTime } from "../components/StatusBadge";
import { Button, Card, EmptyState } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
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
  { key: "ADAPT", label: "ADAPT", phases: ["cleanup"] },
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
  const { pushToast } = useToast();
  const [workflowId, setWorkflowId] = useState(initialWorkflowId);
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>(initialMode);
  const [experiment, setExperiment] = useState<ExperimentName>(initialExperiment);
  const [delayMs, setDelayMs] = useState(2500);

  const [itemName, setItemName] = useState("Mechanical Keyboard");
  const [quantity, setQuantity] = useState(1);
  const [customerNote, setCustomerNote] = useState("FAULTLINE test order");
  const [slotName, setSlotName] = useState("GPU Cluster Node 1");
  const [seats, setSeats] = useState(2);
  const [requesterName, setRequesterName] = useState("FAULTLINE QA");
  const [dynamicInputs, setDynamicInputs] = useState<Record<string, string | number>>({});

  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [oracleRecords, setOracleRecords] = useState<Record<string, unknown>[]>([]);
  const [oracleArtifactStatus, setOracleArtifactStatus] = useState<"ok" | "missing" | "error">("ok");
  const [oracleError, setOracleError] = useState<string | null>(null);
  const [streamMode, setStreamMode] = useState<"idle" | "sse" | "polling">("idle");
  const loadSeqRef = useRef(0);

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
  const supportedModes =
    activeWorkflow?.supported_modes && activeWorkflow.supported_modes.length > 0
      ? activeWorkflow.supported_modes
      : (["vulnerable", "protected"] as SandboxMode[]);
  const selectedExpMeta = experiments.find((e) => e.name === experiment);

  useEffect(() => {
    if (!activeWorkflow) return;
    setDynamicInputs({ ...activeWorkflow.default_inputs });
  }, [activeWorkflow]);

  useEffect(() => {
    if (!activeWorkflow) return;
    if (
      activeWorkflow.supported_modes.length > 0 &&
      !activeWorkflow.supported_modes.includes(sandboxMode)
    ) {
      setSandboxMode(activeWorkflow.supported_modes[0]);
    }
    if (
      activeWorkflow.supported_faults.length > 0 &&
      !activeWorkflow.supported_faults.includes(experiment)
    ) {
      setExperiment(activeWorkflow.supported_faults[0]);
    }
  }, [activeWorkflow, sandboxMode, experiment]);

  const loadRunSnapshot = async (runId: string) => {
    const seq = ++loadSeqRef.current;
    try {
      const [runObj, evts, evs] = await Promise.all([
        api.getRun(runId),
        api.getRunEvents(runId),
        api.getRunEvidence(runId),
      ]);
      if (seq !== loadSeqRef.current) return;

      const finalOracle =
        evs.find((e) => e.filename === "oracle_final.json") ??
        [...evs].reverse().find((e) => e.kind === "oracle_snapshot");

      let nextOracleRecords: Record<string, unknown>[] = [];
      let nextOracleStatus: "ok" | "missing" | "error" = "ok";
      let nextOracleError: string | null = null;

      if (finalOracle) {
        try {
          const raw = (await api.fetchEvidenceJson(runId, finalOracle.evidence_id)) as {
            records?: unknown[];
            orders?: unknown[];
            reservations?: unknown[];
          };
          if (seq !== loadSeqRef.current) return;
          const recs = raw.records ?? raw.orders ?? raw.reservations;
          const fallbackList =
            recs ??
            (Object.values(raw).find((v) => Array.isArray(v)) as unknown[] | undefined) ??
            [];
          nextOracleRecords = Array.isArray(fallbackList)
            ? (fallbackList.filter((r) => typeof r === "object" && r !== null) as Record<
                string,
                unknown
              >[])
            : [];
        } catch (err) {
          if (seq !== loadSeqRef.current) return;
          nextOracleStatus = "error";
          nextOracleError =
            err instanceof Error
              ? `Failed to fetch/parse ${finalOracle.filename}: ${err.message}`
              : "Failed to parse raw oracle snapshot";
        }
      } else {
        const expectsOracle =
          runObj.verification !== null &&
          runObj.verification.status !== "not_executed" &&
          runObj.verification.status !== "blocked";
        if (expectsOracle) {
          nextOracleStatus = "missing";
          nextOracleError =
            "Run has verification metadata, but oracle_final.json was not registered.";
        }
      }

      if (seq !== loadSeqRef.current) return;
      setActiveRun(runObj);
      setEvents(evts);
      setEvidence(evs);
      setOracleRecords(nextOracleRecords);
      setOracleArtifactStatus(nextOracleStatus);
      setOracleError(nextOracleError);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : "Failed to load run details");
    }
  };

  useEffect(() => {
    if (!selectedRunId) return;
    setReproResult(null);
    setErrorMsg(null);
    void loadRunSnapshot(selectedRunId);
  }, [selectedRunId]);

  const onRunsChangedRef = useRef(onRunsChanged);
  onRunsChangedRef.current = onRunsChanged;

  const isRunActive =
    activeRun?.lifecycle_status === "queued" || activeRun?.lifecycle_status === "running";

  useEffect(() => {
    if (!selectedRunId || !isRunActive) {
      setStreamMode("idle");
      return;
    }

    let fallbackPollTimer: number | null = null;
    const startPolling = () => {
      setStreamMode("polling");
      if (fallbackPollTimer !== null) return;
      fallbackPollTimer = window.setInterval(() => {
        void loadRunSnapshot(selectedRunId);
        onRunsChangedRef.current();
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
        onRunsChangedRef.current();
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
  }, [selectedRunId, isRunActive]);

  const handleLaunch = async () => {
    setIsLaunching(true);
    setErrorMsg(null);
    setReproResult(null);
    loadSeqRef.current += 1;
    setActiveRun(null);
    setEvents([]);
    setEvidence([]);
    setOracleRecords([]);
    setOracleArtifactStatus("ok");
    setOracleError(null);
    try {
      const inputs: Record<string, string | number> =
        workflowId === "reservation_sandbox"
          ? { slot_name: slotName, seats, requester_name: requesterName }
          : workflowId === "ordering_sandbox"
            ? { item_name: itemName, quantity, customer_note: customerNote }
            : { ...dynamicInputs };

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
      pushToast(`Started run ${created.run_id} (${experiment})`, "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to launch experiment";
      setErrorMsg(msg);
      pushToast(msg, "error");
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
      pushToast(res.reproduction_label, res.reproduced_count > 0 ? "warning" : "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Repeat execution failed";
      setErrorMsg(msg);
      pushToast(msg, "error");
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
  const browserObs = events.filter((e) => e.phase === "browser").slice(-2);
  const screenshots = evidence.filter((e) => e.kind === "screenshot");

  const safeStatus =
    activeRun?.verification?.status ??
    (["queued", "running", "completed", "failed", "blocked", "inconclusive", "error"].includes(
      activeRun?.lifecycle_status ?? ""
    )
      ? activeRun?.lifecycle_status
      : "unknown");

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* COLUMN 1 (LEFT): Experiment Configuration */}
      <div className="space-y-5 xl:col-span-3">
        <Card className="space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            1. Configuration
          </h2>

          <div>
            <label htmlFor="exp-workflow-select" className="mb-1 block text-xs text-slate-400">
              Workflow Target
            </label>
            <select
              id="exp-workflow-select"
              value={workflowId}
              onChange={(e) => setWorkflowId(e.target.value)}
              className="w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-2 text-xs text-slate-100"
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
            <span className="mb-1 block text-xs text-slate-400">Sandbox Mode</span>
            <div className="grid grid-cols-2 gap-2">
              {supportedModes.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSandboxMode(m)}
                  className={`rounded-md border px-2.5 py-2 text-xs font-semibold transition ${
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
            <label htmlFor="exp-strategy-select" className="mb-1 block text-xs text-slate-400">
              Fault Strategy
            </label>
            <select
              id="exp-strategy-select"
              value={experiment}
              onChange={(e) => setExperiment(e.target.value as ExperimentName)}
              className="w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-2 text-xs text-slate-100"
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
              <p className="mt-1.5 text-[11px] text-slate-400 leading-relaxed">
                {selectedExpMeta.description}
              </p>
            )}
          </div>

          {workflowId === "reservation_sandbox" ? (
            <div className="space-y-2.5 rounded-md border border-slate-800 bg-[#090b10] p-3">
              <div className="font-mono text-[10px] uppercase text-slate-500">
                Reservation Inputs
              </div>
              <select
                aria-label="Resource Slot"
                value={slotName}
                onChange={(e) => setSlotName(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="GPU Cluster Node 1">GPU Cluster Node 1</option>
                <option value="Conference Room A">Conference Room A</option>
                <option value="Lab Bench 04">Lab Bench 04</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  aria-label="Seats"
                  type="number"
                  min={1}
                  max={5}
                  value={seats}
                  onChange={(e) => setSeats(Math.min(5, Math.max(1, Number(e.target.value) || 1)))}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                />
                <input
                  aria-label="Requester"
                  type="text"
                  value={requesterName}
                  onChange={(e) => setRequesterName(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                />
              </div>
            </div>
          ) : workflowId === "ordering_sandbox" ? (
            <div className="space-y-2.5 rounded-md border border-slate-800 bg-[#090b10] p-3">
              <div className="font-mono text-[10px] uppercase text-slate-500">Order Inputs</div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Item"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="Mechanical Keyboard">Mechanical Keyboard</option>
                  <option value="USB-C Dock">USB-C Dock</option>
                  <option value="NVMe SSD 1TB">NVMe SSD 1TB</option>
                  <option value="Ergonomic Mouse">Ergonomic Mouse</option>
                </select>
                <input
                  aria-label="Quantity"
                  type="number"
                  min={1}
                  max={50}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                />
              </div>
              <input
                aria-label="Customer Note"
                type="text"
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
              />
            </div>
          ) : (
            <div
              className="space-y-2.5 rounded-md border border-slate-800 bg-[#090b10] p-3"
              data-testid="dynamic-workflow-inputs"
            >
              <div className="font-mono text-[10px] uppercase text-slate-500">
                Declarative Workflow Inputs ({workflowId})
              </div>
              {Object.keys(dynamicInputs).length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No custom default_inputs declared; workflow will run with contract defaults.
                </p>
              ) : (
                Object.entries(dynamicInputs).map(([key, val]) => (
                  <div key={key}>
                    <label
                      htmlFor={`dyn-input-${key}`}
                      className="mb-1 block font-mono text-[10px] text-slate-400"
                    >
                      {key}
                    </label>
                    <input
                      id={`dyn-input-${key}`}
                      type={typeof val === "number" ? "number" : "text"}
                      value={val}
                      onChange={(e) =>
                        setDynamicInputs((prev) => ({
                          ...prev,
                          [key]:
                            typeof val === "number"
                              ? Number(e.target.value) || 0
                              : e.target.value,
                        }))
                      }
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                    />
                  </div>
                ))
              )}
            </div>
          )}

          {experiment === "delayed_response" && (
            <div>
              <label htmlFor="delay-ms-input" className="mb-1 block text-xs text-slate-400">
                Bounded Delay (ms)
              </label>
              <input
                id="delay-ms-input"
                type="number"
                min={250}
                max={10000}
                step={250}
                value={delayMs}
                onChange={(e) => setDelayMs(Math.max(250, Number(e.target.value) || 2500))}
                className="w-full rounded-md border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>
          )}

          {errorMsg && (
            <div className="rounded border border-red-500/40 bg-red-950/40 p-2.5 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          <Button
            variant="primary"
            disabled={isLaunching}
            onClick={() => void handleLaunch()}
            className="w-full py-2.5 text-sm"
          >
            <IconPlay className="h-4 w-4" />
            <span>{isLaunching ? "Launching..." : "Run Real Experiment"}</span>
          </Button>
        </Card>

        {activeRun && activeRun.verification && (
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Reproducibility
              </h2>
              <span className="font-mono text-[10px] text-slate-500">POST /repeat</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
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
                  className="w-full rounded border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-slate-100"
                />
              </div>
              <label className="flex items-center gap-1.5 pt-5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={compareProtected}
                  onChange={(e) => setCompareProtected(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-950"
                />
                <span>Compare Protected</span>
              </label>
            </div>
            <Button
              variant="secondary"
              data-testid="repeat-submit-btn"
              disabled={isRepeating}
              onClick={() => void handleRepeat()}
              className="w-full py-2"
            >
              <IconRepeat className={`h-3.5 w-3.5 ${isRepeating ? "animate-spin" : ""}`} />
              <span>{isRepeating ? "Repeating..." : `Repeat ${repeatCount}x & Verify`}</span>
            </Button>
          </Card>
        )}
      </div>

      {/* COLUMN 2 (CENTER): Execution Timeline */}
      <div className="space-y-5 xl:col-span-5">
        {!activeRun ? (
          <EmptyState
            title="2. Execution Timeline"
            description="Configure a workflow and fault strategy on the left and click Run Real Experiment to stream live Playwright events."
          />
        ) : (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                2. Execution Timeline
              </h2>
              <div className="flex items-center gap-2">
                {streamMode !== "idle" && (
                  <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                    LIVE ({streamMode.toUpperCase()})
                  </span>
                )}
                <StatusBadge status={safeStatus} />
              </div>
            </div>

            <div className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold text-slate-100">{activeRun.run_id}</span>
                <ModeBadge mode={activeRun.sandbox_mode} />
              </div>
              <div className="font-mono text-[11px] text-slate-400">
                {activeRun.workflow_id} · {activeRun.experiment}
              </div>
              <div className="font-mono text-[11px] text-slate-500 break-all">
                Op: {activeRun.logical_operation_id ?? "initializing..."}
              </div>
            </div>

            {/* Stage Strip */}
            <div className="grid grid-cols-5 gap-1.5">
              {EXECUTION_STAGES.map((stage) => {
                const active = stage.phases.some((p) => seenPhases.has(p));
                return (
                  <div
                    key={stage.key}
                    className={`rounded border px-1.5 py-1.5 text-center font-mono text-[10px] ${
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

            {/* Fault Confirmation & Browser Observations */}
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded border border-slate-800 bg-[#090b10] p-2.5">
                <div className="uppercase text-slate-500">Fault Injection</div>
                <div
                  className={`mt-1 font-mono font-semibold ${
                    faultConfirmed ? "text-amber-300" : "text-slate-400"
                  }`}
                >
                  {faultConfirmed ? "CONFIRMED" : "PENDING / NONE"}
                </div>
              </div>
              <div className="rounded border border-slate-800 bg-[#090b10] p-2.5">
                <div className="uppercase text-slate-500">Browser Observations</div>
                <div className="mt-1 font-mono text-slate-200 truncate">
                  {browserObs.length > 0 ? browserObs[browserObs.length - 1].event_type : "pending"}
                </div>
              </div>
            </div>

            {/* Chronological Event Feed */}
            <div>
              <div className="mb-2 text-[11px] font-mono uppercase text-slate-500">
                Chronological Events ({events.length})
              </div>
              <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
                {events.length === 0 ? (
                  <p className="text-xs text-slate-500">Waiting for backend workflow events...</p>
                ) : (
                  events.map((ev) => (
                    <div
                      key={ev.event_id}
                      className="rounded border border-slate-800/80 bg-[#090b10] px-2.5 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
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
                      <p className="mt-0.5 text-[11px] text-slate-300">{ev.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Card>
        )}
      </div>

      {/* COLUMN 3 (RIGHT): Live Verification & Findings */}
      <div className="space-y-5 xl:col-span-4">
        {!activeRun ? (
          <EmptyState
            title="3. Live Verification & Findings"
            description="Independent SQLite oracle verification, browser screenshots, and report exports will appear here once execution begins."
          />
        ) : (
          <>
            <Card className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  3. Verification & Findings
                </h2>
                {activeRun.verification && (
                  <div className="flex gap-1.5">
                    <Button onClick={() => onNavigate("evidence")}>
                      Evidence ({evidence.length})
                    </Button>
                    <Button variant="primary" onClick={() => onNavigate("reports")}>
                      Report
                    </Button>
                  </div>
                )}
              </div>

              {!activeRun.verification ? (
                <div className="rounded border border-amber-500/30 bg-amber-950/15 p-4 text-xs text-amber-200">
                  Lifecycle state: <span className="font-mono uppercase">{safeStatus}</span>.
                  Awaiting independent database oracle verification...
                </div>
              ) : (
                <div
                  className={`rounded-lg border p-4 space-y-3 ${
                    activeRun.verification.status === "failed"
                      ? "border-red-500/40 bg-red-950/20"
                      : activeRun.verification.status === "passed"
                        ? "border-emerald-500/40 bg-emerald-950/20"
                        : "border-amber-500/40 bg-amber-950/20"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-100">
                      Independent Database Verification
                    </span>
                    <StatusBadge status={activeRun.verification.status} />
                  </div>
                  <div className="font-mono text-[11px] text-slate-400">
                    Invariant: ONE LOGICAL OPERATION MUST CREATE AT MOST{" "}
                    {activeRun.verification.expected_max_count} RECORD (
                    {activeRun.verification.invariant})
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded border border-slate-800 bg-[#090b10] p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Expected Max</div>
                      <div className="font-mono text-lg font-bold text-slate-100 tabular-nums">
                        {activeRun.verification.expected_max_count}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-[#090b10] p-2.5">
                      <div className="text-[10px] uppercase text-slate-500">Actual Committed</div>
                      <div
                        className={`font-mono text-lg font-bold tabular-nums ${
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
                    <div className="rounded border border-slate-800 bg-[#090b10] p-2">
                      <div className="text-[10px] uppercase text-slate-500">Failure Stage</div>
                      <div className="font-mono text-[11px] text-slate-200 truncate">
                        {activeRun.verification.failure_stage ?? "none"}
                      </div>
                    </div>
                    <div className="rounded border border-slate-800 bg-[#090b10] p-2">
                      <div className="text-[10px] uppercase text-slate-500">Duration</div>
                      <div className="font-mono text-[11px] text-slate-200 tabular-nums">
                        {activeRun.verification.duration_ms ?? 0} ms
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-200">{activeRun.verification.details}</p>
                </div>
              )}
            </Card>

            {reproResult && (() => {
              const completedAttempts = reproResult.attempt_runs.filter(
                (a) => a.status === "passed" || a.status === "failed"
              );
              const incompleteAttempts = reproResult.attempt_runs.filter(
                (a) => a.status !== "passed" && a.status !== "failed"
              );
              return (
                <Card className="border-sky-500/40 space-y-3" data-testid="reproducibility-card">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                      Reproduction Results
                    </h3>
                    <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-200">
                      {reproResult.reproduction_label}
                    </span>
                  </div>
                  <div className="rounded border border-slate-800 bg-[#090b10] px-2.5 py-2 text-[11px] text-slate-300">
                    <span className="font-mono font-semibold text-slate-100">
                      {reproResult.reproduced_count} of {completedAttempts.length} completed attempts
                    </span>{" "}
                    reproduced the invariant violation (source:{" "}
                    <span className="font-mono text-slate-400">{reproResult.source_run_id}</span>).
                    {incompleteAttempts.length > 0 && (
                      <span className="ml-1 text-amber-300">
                        ({incompleteAttempts.length} blocked/inconclusive excluded from reproduction denominator.)
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {reproResult.attempt_runs.map((att) => (
                      <div
                        key={att.run_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-[#090b10] px-2.5 py-1.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-slate-200">
                            Attempt {att.attempt} · count={att.actual_count ?? "—"}
                          </span>
                          <span className="ml-2 font-mono text-[10px] text-slate-500">
                            {att.run_id}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={att.status} />
                          <button
                            type="button"
                            onClick={() => onSelectRunId(att.run_id)}
                            className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:border-sky-500/50 hover:text-sky-200"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectRunId(att.run_id);
                              onNavigate("evidence");
                            }}
                            className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:border-slate-500 hover:text-white"
                          >
                            Evidence
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {reproResult.protected_comparison && (
                    <div className="rounded border border-emerald-500/30 bg-emerald-950/20 p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-emerald-300">
                          Protected Mode Regression Comparison
                        </span>
                        <StatusBadge status={reproResult.protected_comparison.status} />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-300">
                        Actual count: {reproResult.protected_comparison.actual_count} —{" "}
                        {reproResult.protected_comparison.details}
                      </p>
                    </div>
                  )}
                </Card>
              );
            })()}

            {screenshots.length > 0 && (
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Screenshots ({screenshots.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigate("evidence")}
                    className="text-xs text-sky-400 hover:underline"
                  >
                    Zoom / Fullscreen
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-1">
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
              </Card>
            )}
          </>
        )}
      </div>

      {/* FULL-WIDTH CAUSAL SEQUENCE & INVARIANT INSPECTOR */}
      {activeRun && (
        <div className="space-y-5 xl:col-span-12">
          <FaultCausalityGraph run={activeRun} events={events} evidence={evidence} />
          <InvariantInspector
            run={activeRun}
            workflow={workflows.find((w) => w.workflow_id === activeRun.workflow_id) ?? null}
            events={events}
            evidence={evidence}
            oracleRecords={oracleRecords}
            oracleArtifactStatus={oracleArtifactStatus}
            oracleError={oracleError}
          />
        </div>
      )}
    </div>
  );
}

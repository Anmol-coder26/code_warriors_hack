import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, subscribeRunStream } from "../api";
import { FaultCausalityGraph, type CausalNode } from "../components/FaultCausalityGraph";
import { ModeBadge, StatusBadge, formatIsoDateTime, formatIsoTime } from "../components/StatusBadge";
import { Button } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
import { WorkbenchConfigRail } from "../components/workbench/WorkbenchConfigRail";
import {
  WorkbenchContextPanel,
  type ContextTabId,
} from "../components/workbench/WorkbenchContextPanel";
import {
  extractDynamicRecordId,
  extractRecordsFromOraclePayload,
  translateWorkflowEvent,
} from "../lib/eventTranslator";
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
} from "../types";

export const RECORDED_SNAPSHOT_KEY = "faultline_recorded_workbench_snapshot_v2";

export interface RecordedWorkbenchSnapshot {
  captured_at: string;
  run: RunRecord;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  oracleRecords: Record<string, unknown>[];
}

export function readRecordedWorkbenchSnapshot(): RecordedWorkbenchSnapshot | null {
  try {
    const raw = window.localStorage.getItem(RECORDED_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RecordedWorkbenchSnapshot;
    if (!parsed || !parsed.run?.run_id) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface WorkbenchPageProps {
  health: HealthResponse | null;
  backendReachable: boolean;
  workflows: WorkflowConfig[];
  experiments: FaultStrategyMetadata[];
  runs: RunRecord[];
  sessions: AgentSession[];
  initialWorkflowId: string;
  initialMode: SandboxMode;
  initialExperiment: ExperimentName;
  selectedRunId: string | null;
  selectedSessionId: string | null;
  initialContextTab?: ContextTabId;
  resetNonce?: number;
  onSelectRunId: (runId: string | null) => void;
  onSelectSessionId: (sessionId: string | null) => void;
  onRunsChanged: () => void;
  onRetryConnection: () => void;
}

export function WorkbenchPage({
  health,
  backendReachable,
  workflows,
  experiments,
  runs,
  sessions,
  initialWorkflowId,
  initialMode,
  initialExperiment,
  selectedRunId,
  selectedSessionId,
  initialContextTab,
  resetNonce = 0,
  onSelectRunId,
  onSelectSessionId,
  onRunsChanged,
  onRetryConnection,
}: WorkbenchPageProps) {
  const { pushToast } = useToast();

  // Configuration state (driven by backend metadata, zero hardcoded defaults)
  const [modeType, setModeType] = useState<"experiment" | "agent">("experiment");
  const [workflowId, setWorkflowId] = useState<string>(initialWorkflowId);
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>(initialMode);
  const [experiment, setExperiment] = useState<ExperimentName>(initialExperiment);
  const [dynamicInputs, setDynamicInputs] = useState<Record<string, string | number>>({});
  const [delayMs, setDelayMs] = useState<number>(2500);
  const [objective, setObjective] = useState<string>(
    "Investigate whether the target workflow preserves its declared business invariants under controlled fault conditions."
  );
  const [maxIterations, setMaxIterations] = useState<number>(6);
  const [maxExperiments, setMaxExperiments] = useState<number>(4);

  // Active Investigation Runtime State
  const [activeRun, setActiveRun] = useState<RunRecord | null>(null);
  const [activeSession, setActiveSession] = useState<AgentSession | null>(null);
  const [lastAgentObjective, setLastAgentObjective] = useState<string | null>(null);
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [oracleRecords, setOracleRecords] = useState<Record<string, unknown>[]>([]);
  const [oracleArtifactStatus, setOracleArtifactStatus] = useState<"ok" | "missing" | "error">(
    "ok"
  );
  const [oracleError, setOracleError] = useState<string | null>(null);
  const [streamMode, setStreamMode] = useState<"idle" | "sse" | "polling">("idle");

  // Selection & Progressive Disclosure
  const [contextTab, setContextTab] = useState<ContextTabId>("inspector");
  const [selectedCausalNode, setSelectedCausalNode] = useState<CausalNode | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<WorkflowEvent | null>(null);
  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>({});
  const [timelineExpanded, setTimelineExpanded] = useState<boolean>(true);
  const [showAllEvents, setShowAllEvents] = useState<boolean>(false);

  // Lazy Evidence Payloads & Reports
  const [evidencePayloads, setEvidencePayloads] = useState<Record<string, unknown>>({});
  const [evidenceErrors, setEvidenceErrors] = useState<Record<string, string>>({});
  const [report, setReport] = useState<BugReport | null>(null);
  const [reportMarkdown, setReportMarkdown] = useState<string>("");
  const [reportError, setReportError] = useState<string | null>(null);

  // Reproducibility & Equivalent Protected Comparison
  const [repeatCount, setRepeatCount] = useState<number>(2);
  const [compareProtectedOnRepeat, setCompareProtectedOnRepeat] = useState<boolean>(true);
  const [reproResult, setReproResult] = useState<ReproducibilityResult | null>(null);
  const [equivalentProtRun, setEquivalentProtRun] = useState<RunRecord | null>(null);
  const [equivalentProtRecords, setEquivalentProtRecords] = useState<Record<string, unknown>[]>(
    []
  );
  const [isRunningProtCompare, setIsRunningProtCompare] = useState<boolean>(false);

  // Agent Metadata
  const [agentTools, setAgentTools] = useState<AgentToolSpec[]>([]);

  // Busy / Error / Offline Snapshot Flags
  const [isLaunching, setIsLaunching] = useState<boolean>(false);
  const [isAgentRunning, setIsAgentRunning] = useState<boolean>(false);
  const [isRepeating, setIsRepeating] = useState<boolean>(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [isRecordedOffline, setIsRecordedOffline] = useState<boolean>(false);
  const [recordedCapturedAt, setRecordedCapturedAt] = useState<string | null>(null);
  const [hasRecordedSnapshot, setHasRecordedSnapshot] = useState<boolean>(() =>
    Boolean(readRecordedWorkbenchSnapshot())
  );

  // Cancellation / Stale-Response Prevention
  const loadSeqRef = useRef<number>(0);
  const reportSeqRef = useRef<number>(0);
  const onRunsChangedRef = useRef(onRunsChanged);
  onRunsChangedRef.current = onRunsChanged;

  // Sync workflow selection when workflows arrive from /api/workflows
  useEffect(() => {
    if (workflows.length === 0) return;
    if (!workflowId || !workflows.some((w) => w.workflow_id === workflowId)) {
      setWorkflowId(workflows[0].workflow_id);
    }
  }, [workflows, workflowId]);

  useEffect(() => {
    if (initialWorkflowId && workflows.some((w) => w.workflow_id === initialWorkflowId)) {
      setWorkflowId(initialWorkflowId);
    }
  }, [initialWorkflowId, workflows]);

  useEffect(() => {
    setSandboxMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setExperiment(initialExperiment);
  }, [initialExperiment]);

  // Populate dynamic inputs strictly from selected WorkflowConfig
  const activeWorkflow = useMemo(
    () => workflows.find((w) => w.workflow_id === workflowId) ?? workflows[0] ?? null,
    [workflows, workflowId]
  );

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

  // Fetch agent tool allowlist when backend connected
  useEffect(() => {
    if (!backendReachable) return;
    let cancelled = false;
    void api
      .getAgentTools()
      .then((list) => {
        if (!cancelled) setAgentTools(list);
      })
      .catch(() => {
        if (!cancelled) setAgentTools([]);
      });
    return () => {
      cancelled = true;
    };
  }, [backendReachable]);

  // Input validation prior to submission
  const validationError = useMemo(() => {
    if (modeType === "agent") {
      if (objective.trim().length < 4) {
        return "Investigation objective must be at least 4 characters.";
      }
      return null;
    }
    for (const [key, val] of Object.entries(dynamicInputs)) {
      if (typeof val === "string" && val.trim().length === 0) {
        return `Workflow parameter '${key}' cannot be empty.`;
      }
      if (typeof val === "number" && (Number.isNaN(val) || val < 1)) {
        return `Workflow parameter '${key}' must be >= 1.`;
      }
    }
    return null;
  }, [modeType, objective, dynamicInputs]);

  // Bind selectedSessionId when navigated from History
  useEffect(() => {
    if (!selectedSessionId) return;
    const found = sessions.find((s) => s.session_id === selectedSessionId) ?? null;
    if (found) {
      setActiveSession(found);
      setModeType("agent");
      const lastLinkedRun = [...found.steps]
        .reverse()
        .map((st) => st.result?.run_id)
        .find((id): id is string => typeof id === "string");
      if (lastLinkedRun && !selectedRunId) {
        onSelectRunId(lastLinkedRun);
      }
    }
  }, [selectedSessionId, sessions, selectedRunId, onSelectRunId]);

  const loadRunSnapshot = useCallback(async (runId: string) => {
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
          const raw = await api.fetchEvidenceJson(runId, finalOracle.evidence_id);
          if (seq !== loadSeqRef.current) return;
          nextOracleRecords = extractRecordsFromOraclePayload(raw);
        } catch (err) {
          if (seq !== loadSeqRef.current) return;
          nextOracleStatus = "error";
          nextOracleError =
            err instanceof Error
              ? `Failed to load ${finalOracle.filename}: ${err.message}`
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
            "Run includes verification metadata, but raw oracle_final.json artifact is missing.";
        }
      }

      if (seq !== loadSeqRef.current) return;
      setIsRecordedOffline(false);
      setRecordedCapturedAt(null);
      setActiveRun(runObj);
      setEvents(evts);
      setEvidence(evs);
      setOracleRecords(nextOracleRecords);
      setOracleArtifactStatus(nextOracleStatus);
      setOracleError(nextOracleError);

      // Persist clean snapshot of verified runs strictly for offline recovery
      if (
        runObj.verification &&
        (runObj.lifecycle_status === "completed" || runObj.lifecycle_status === "inconclusive")
      ) {
        try {
          const snap: RecordedWorkbenchSnapshot = {
            captured_at: new Date().toISOString(),
            run: runObj,
            events: evts,
            evidence: evs,
            oracleRecords: nextOracleRecords,
          };
          window.localStorage.setItem(RECORDED_SNAPSHOT_KEY, JSON.stringify(snap));
          setHasRecordedSnapshot(true);
        } catch {
          // ignore quota error
        }
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLaunchError(err instanceof Error ? err.message : "Failed to load run snapshot");
    }
  }, []);

  useEffect(() => {
    if (initialContextTab) {
      setContextTab(initialContextTab);
    }
  }, [initialContextTab]);

  useEffect(() => {
    if (resetNonce === 0) return;
    setActiveSession(null);
    setLastAgentObjective(null);
    resetActiveStateForNewLaunch();
  }, [resetNonce]);

  useEffect(() => {
    if (!selectedRunId) return;
    setReproResult(null);
    setLaunchError(null);
    setEvidencePayloads({});
    setEvidenceErrors({});
    setSelectedCausalNode(null);
    setSelectedEvent(null);
    void loadRunSnapshot(selectedRunId);
  }, [selectedRunId, loadRunSnapshot]);

  // Lazy load Report ONLY when a terminal run is loaded & report tab or finding needs it
  useEffect(() => {
    if (
      !activeRun ||
      isRecordedOffline ||
      (activeRun.lifecycle_status !== "completed" && activeRun.lifecycle_status !== "inconclusive")
    ) {
      setReport(null);
      setReportMarkdown("");
      setReportError(null);
      return;
    }
    const rSeq = ++reportSeqRef.current;
    setReportError(null);
    void Promise.all([
      api.getRunReport(activeRun.run_id),
      api.getRunReportMarkdown(activeRun.run_id),
    ])
      .then(([rep, md]) => {
        if (rSeq !== reportSeqRef.current) return;
        setReport(rep);
        setReportMarkdown(md);
      })
      .catch((err) => {
        if (rSeq !== reportSeqRef.current) return;
        setReport(null);
        setReportMarkdown("");
        setReportError(err instanceof Error ? err.message : "Report unavailable");
      });
  }, [activeRun, isRecordedOffline]);

  // Discover equivalent Protected run from recent runs or Repeat result
  useEffect(() => {
    if (!activeRun || activeRun.sandbox_mode !== "vulnerable") {
      setEquivalentProtRun(null);
      setEquivalentProtRecords([]);
      return;
    }
    const match =
      runs.find(
        (r) =>
          r.workflow_id === activeRun.workflow_id &&
          r.experiment === activeRun.experiment &&
          r.sandbox_mode === "protected" &&
          r.verification !== null
      ) ?? null;
    if (!match) {
      setEquivalentProtRun(null);
      setEquivalentProtRecords([]);
      return;
    }
    let cancelled = false;
    setEquivalentProtRun(match);
    void api
      .getRunEvidence(match.run_id)
      .then(async (evs) => {
        const finalOracle =
          evs.find((e) => e.filename === "oracle_final.json") ??
          [...evs].reverse().find((e) => e.kind === "oracle_snapshot");
        if (!finalOracle || cancelled) return;
        const raw = await api.fetchEvidenceJson(match.run_id, finalOracle.evidence_id);
        if (!cancelled) setEquivalentProtRecords(extractRecordsFromOraclePayload(raw));
      })
      .catch(() => {
        if (!cancelled) setEquivalentProtRecords([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRun, runs]);

  // Live SSE Stream + Fallback Polling during active execution
  const isRunActive =
    !isRecordedOffline &&
    (activeRun?.lifecycle_status === "queued" || activeRun?.lifecycle_status === "running");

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
      }, 850);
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
  }, [selectedRunId, isRunActive, loadRunSnapshot]);

  const handleLoadEvidencePayload = async (item: EvidenceItem) => {
    if (!activeRun || isRecordedOffline) return;
    try {
      const payload = await api.fetchEvidenceJson(activeRun.run_id, item.evidence_id);
      setEvidencePayloads((prev) => ({ ...prev, [item.evidence_id]: payload }));
      setEvidenceErrors((prev) => {
        const copy = { ...prev };
        delete copy[item.evidence_id];
        return copy;
      });
    } catch (err) {
      setEvidenceErrors((prev) => ({
        ...prev,
        [item.evidence_id]:
          err instanceof Error
            ? `Failed to fetch ${item.filename}: ${err.message}`
            : `Failed to fetch ${item.filename}`,
      }));
    }
  };

  // Auto-load sanitized network trace lazily ONLY when switching to Evidence tab
  useEffect(() => {
    if (contextTab !== "evidence" || !activeRun || isRecordedOffline) return;
    const netItem = evidence.find((e) => e.kind === "network_log");
    if (
      netItem &&
      evidencePayloads[netItem.evidence_id] === undefined &&
      !evidenceErrors[netItem.evidence_id]
    ) {
      void handleLoadEvidencePayload(netItem);
    }
  }, [contextTab, activeRun, evidence, isRecordedOffline]);

  const resetActiveStateForNewLaunch = () => {
    loadSeqRef.current += 1;
    reportSeqRef.current += 1;
    setLaunchError(null);
    setReproResult(null);
    setIsRecordedOffline(false);
    setRecordedCapturedAt(null);
    setActiveRun(null);
    setEvents([]);
    setEvidence([]);
    setOracleRecords([]);
    setOracleArtifactStatus("ok");
    setOracleError(null);
    setEvidencePayloads({});
    setEvidenceErrors({});
    setSelectedCausalNode(null);
    setSelectedEvent(null);
    setReport(null);
    setReportMarkdown("");
    setReportError(null);
    setContextTab("inspector");
    setTimelineExpanded(true);
  };

  const handleLaunchExperiment = async () => {
    if (!activeWorkflow || validationError) return;
    setIsLaunching(true);
    setActiveSession(null);
    onSelectSessionId(null);
    resetActiveStateForNewLaunch();

    try {
      const created = await api.createRun({
        workflow_id: activeWorkflow.workflow_id,
        sandbox_mode: sandboxMode,
        experiment,
        inputs: { ...dynamicInputs },
        delay_ms: delayMs,
      });
      setActiveRun(created);
      onSelectRunId(created.run_id);
      onRunsChanged();
      pushToast(`Started ${created.run_id} (${experiment})`, "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to launch investigation";
      setLaunchError(msg);
      pushToast(msg, "error");
    } finally {
      setIsLaunching(false);
    }
  };

  const handleLaunchAgent = async () => {
    if (!activeWorkflow || validationError) return;
    setIsAgentRunning(true);
    setActiveSession(null);
    onSelectSessionId(null);
    resetActiveStateForNewLaunch();
    setLastAgentObjective(objective.trim());

    try {
      const session = await api.runAgentInvestigation({
        workflow_id: activeWorkflow.workflow_id,
        sandbox_mode: sandboxMode,
        objective: objective.trim(),
        max_iterations: maxIterations,
        max_experiments: maxExperiments,
      });
      setActiveSession(session);
      onSelectSessionId(session.session_id);
      onRunsChanged();

      // Bind workbench main finding to the primary failure or latest run executed by the agent
      const failedStepRunId = session.steps
        .map((st) =>
          st.observation && st.observation.status === "failed" && typeof st.result?.run_id === "string"
            ? st.result.run_id
            : null
        )
        .find((x): x is string => x !== null);
      const latestStepRunId = [...session.steps]
        .reverse()
        .map((st) => (typeof st.result?.run_id === "string" ? st.result.run_id : null))
        .find((x): x is string => x !== null);

      const targetRunId = failedStepRunId ?? latestStepRunId ?? null;
      if (targetRunId) {
        onSelectRunId(targetRunId);
        await loadRunSnapshot(targetRunId);
      }
      pushToast(`Agent investigation ${session.session_id} finished`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Agent investigation failed";
      setLaunchError(msg);
      pushToast(msg, "error");
    } finally {
      setIsAgentRunning(false);
    }
  };

  const handleRunRepeat = async () => {
    if (!activeRun || isRecordedOffline) return;
    setIsRepeating(true);
    setLaunchError(null);
    try {
      const res = await api.repeatRun(
        activeRun.run_id,
        repeatCount,
        compareProtectedOnRepeat
      );
      setReproResult(res);
      onRunsChanged();
      pushToast(res.reproduction_label, res.reproduced_count > 0 ? "warning" : "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Repeat execution failed";
      setLaunchError(msg);
      pushToast(msg, "error");
    } finally {
      setIsRepeating(false);
    }
  };

  const handleRunEquivalentProtected = async () => {
    if (!activeRun || isRecordedOffline) return;
    setIsRunningProtCompare(true);
    setLaunchError(null);
    try {
      const protDone = await api.createRun(
        {
          workflow_id: activeRun.workflow_id,
          sandbox_mode: "protected",
          experiment: activeRun.experiment,
          inputs: activeRun.workflow_id === activeWorkflow?.workflow_id ? { ...dynamicInputs } : undefined,
        },
        true
      );
      setEquivalentProtRun(protDone);
      const evs = await api.getRunEvidence(protDone.run_id);
      const finalOracle =
        evs.find((e) => e.filename === "oracle_final.json") ??
        [...evs].reverse().find((e) => e.kind === "oracle_snapshot");
      if (finalOracle) {
        const raw = await api.fetchEvidenceJson(protDone.run_id, finalOracle.evidence_id);
        setEquivalentProtRecords(extractRecordsFromOraclePayload(raw));
      }
      onRunsChanged();
      pushToast(
        `Protected comparison (${protDone.run_id}): ${protDone.verification?.status ?? "done"}`,
        protDone.verification?.status === "passed" ? "success" : "warning"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Protected comparison failed";
      setLaunchError(msg);
      pushToast(msg, "error");
    } finally {
      setIsRunningProtCompare(false);
    }
  };

  const handleLoadRecordedSnapshot = () => {
    const snap = readRecordedWorkbenchSnapshot();
    if (!snap) {
      pushToast("No recorded local snapshot available", "warning");
      return;
    }
    loadSeqRef.current += 1;
    setIsRecordedOffline(true);
    setRecordedCapturedAt(snap.captured_at);
    setActiveRun(snap.run);
    setEvents(snap.events);
    setEvidence(snap.evidence);
    setOracleRecords(snap.oracleRecords);
    setOracleArtifactStatus(snap.oracleRecords.length > 0 ? "ok" : "missing");
    setOracleError(null);
    setActiveSession(null);
    setContextTab("inspector");
  };

  const translatedEvents = useMemo(
    () => events.map((ev) => translateWorkflowEvent(ev, evidence)),
    [events, evidence]
  );
  const visibleEvents = showAllEvents ? translatedEvents : translatedEvents.slice(-30);

  const runWorkflow = activeRun
    ? workflows.find((w) => w.workflow_id === activeRun.workflow_id) ?? null
    : activeWorkflow;

  const isTerminal =
    activeRun !== null &&
    activeRun.lifecycle_status !== "queued" &&
    activeRun.lifecycle_status !== "running";

  const isBusy = isLaunching || isAgentRunning || isRunActive;
  const ver = activeRun?.verification;

  return (
    <div className="space-y-4">
      {/* Recorded Offline Snapshot Disclosure Banner */}
      {isRecordedOffline && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-500/45 bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-100"
          data-testid="recorded-offline-banner"
        >
          <div>
            <span className="font-mono font-bold uppercase text-amber-300">
              RECORDED HISTORICAL SNAPSHOT (CACHED{" "}
              {recordedCapturedAt ? formatIsoDateTime(recordedCapturedAt) : ""} — NOT A LIVE RUN)
            </span>
            <span className="ml-2 text-amber-200/80">
              Backend offline. Showing a verified prior SQLite run preserved locally.
            </span>
          </div>
          <Button
            onClick={() => {
              setIsRecordedOffline(false);
              onRetryConnection();
            }}
          >
            Return to Live Mode
          </Button>
        </div>
      )}

      {/* 3-Pane Investigation Workbench */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
        {/* LEFT PANE: Configuration & Execution Controls */}
        <div className="xl:col-span-3">
          <WorkbenchConfigRail
            modeType={modeType}
            onChangeModeType={setModeType}
            workflows={workflows}
            workflowId={workflowId}
            onChangeWorkflowId={setWorkflowId}
            sandboxMode={sandboxMode}
            onChangeSandboxMode={setSandboxMode}
            experiments={experiments}
            experiment={experiment}
            onChangeExperiment={setExperiment}
            dynamicInputs={dynamicInputs}
            onChangeDynamicInput={(k, v) => setDynamicInputs((prev) => ({ ...prev, [k]: v }))}
            delayMs={delayMs}
            onChangeDelayMs={setDelayMs}
            objective={objective}
            onChangeObjective={setObjective}
            maxIterations={maxIterations}
            onChangeMaxIterations={setMaxIterations}
            maxExperiments={maxExperiments}
            onChangeMaxExperiments={setMaxExperiments}
            validationError={validationError}
            launchError={launchError}
            isBusy={isBusy}
            health={health}
            backendReachable={backendReachable}
            hasRecordedSnapshot={hasRecordedSnapshot}
            onLaunchExperiment={() => void handleLaunchExperiment()}
            onLaunchAgent={() => void handleLaunchAgent()}
            onLoadRecordedSnapshot={handleLoadRecordedSnapshot}
          />
        </div>

        {/* MAIN PANE: Adaptive BEFORE / DURING / AFTER Experience */}
        <div className="space-y-4 xl:col-span-5">
          {/* BEFORE EXECUTION: Clean First-Run Experience */}
          {!activeRun && !activeSession && !isAgentRunning && (
            <div
              className="rounded border border-[#242832] bg-[#14171d] p-5 space-y-5"
              data-testid="first-run-briefing"
            >
              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#8ab4ff]">
                  Ready To Investigate
                </div>
                <h2 className="mt-1 text-base font-semibold text-slate-100">
                  Test how real faults affect backend state invariants
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  FAULTLINE runs a real browser transaction, interrupts or stresses delivery at a
                  controlled point, retries if the client allows it, and queries persisted
                  database state independently to catch silent data corruption.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-xs">
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3">
                  <div className="font-mono text-[10px] text-slate-500">01 · FAULT</div>
                  <div className="mt-1 font-medium text-slate-200">Interrupt Workflow</div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Drop post-commit HTTP responses, delay delivery, refresh, or double-submit.
                  </p>
                </div>
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3">
                  <div className="font-mono text-[10px] text-slate-500">02 · VERIFY</div>
                  <div className="mt-1 font-medium text-slate-200">Inspect Persisted DB</div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Ignore UI banners; count real committed records per logical operation ID.
                  </p>
                </div>
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3">
                  <div className="font-mono text-[10px] text-slate-500">03 · PROVE</div>
                  <div className="mt-1 font-medium text-slate-200">Reproduce & Compare</div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Repeat failures across isolated runs and verify idempotency fixes.
                  </p>
                </div>
              </div>

              {activeWorkflow && (
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200">{activeWorkflow.name}</span>
                    <span className="font-mono text-[10px] text-[#8ab4ff]">
                      {activeWorkflow.workflow_id}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{activeWorkflow.description}</p>
                  <div className="grid grid-cols-1 gap-1 font-mono text-[10px] text-slate-400">
                    <div>
                      Mutation: {activeWorkflow.mutation_request.method}{" "}
                      {activeWorkflow.mutation_request.url_pattern_template}
                    </div>
                    <div>Oracle: {activeWorkflow.oracle_endpoint_template}</div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  variant="primary"
                  disabled={!backendReachable || !activeWorkflow || isBusy}
                  onClick={() => void handleLaunchExperiment()}
                >
                  Run {experiment.replace(/_/g, " ")} on {workflowId || "workflow"}
                </Button>
                {runs.length === 0 && (
                  <span className="font-mono text-[10px] text-slate-500">
                    0 prior runs in database (clean workspace)
                  </span>
                )}
              </div>
            </div>
          )}

          {/* AGENT IN PROGRESS */}
          {isAgentRunning && (
            <div className="rounded border border-[#242832] bg-[#14171d] p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-[#8ab4ff]">
                  AUTONOMOUS AGENT RUNNING
                </span>
                <StatusBadge status="running" label="EXECUTING" />
              </div>
              <p className="text-slate-300">
                Planner ({health?.execution_mode ?? "rule_based"}) is executing bounded workflow
                experiments against <span className="font-mono">{workflowId}</span> ({sandboxMode}
                ).
              </p>
            </div>
          )}

          {/* AFTER EXECUTION: ACTIONABLE FINDING CARD (WHAT WENT WRONG?) */}
          {activeRun && isTerminal && (
            <div
              className={`rounded border p-4 space-y-3 ${
                ver?.status === "failed"
                  ? "border-red-500/45 bg-red-950/15"
                  : ver?.status === "passed"
                    ? "border-emerald-500/40 bg-emerald-950/15"
                    : ver?.status === "blocked" || activeRun.lifecycle_status === "blocked"
                      ? "border-[#323846] bg-[#14171d]"
                      : "border-amber-500/45 bg-amber-950/15"
              }`}
              data-testid="finding-hero-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-200">
                    {ver?.status === "failed"
                      ? "WHAT WENT WRONG? — INVARIANT VIOLATED"
                      : ver?.status === "passed"
                        ? "INVARIANT VERIFIED — NO VIOLATION"
                        : ver?.status === "blocked" || activeRun.lifecycle_status === "blocked"
                          ? "EXECUTION BLOCKED (INFRASTRUCTURE)"
                          : "VERIFICATION INCONCLUSIVE"}
                  </span>
                  <ModeBadge mode={activeRun.sandbox_mode} />
                </div>
                <StatusBadge status={ver?.status ?? activeRun.lifecycle_status} />
              </div>

              <div className="font-mono text-[11px] text-slate-400">
                {activeRun.run_id} · {activeRun.workflow_id} · {activeRun.experiment} · op=
                {activeRun.logical_operation_id ?? "—"}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5">
                  <div className="text-[10px] uppercase text-slate-500">Expected</div>
                  <div className="mt-0.5 text-slate-200">
                    At most{" "}
                    <span className="font-mono font-semibold">
                      {ver?.expected_max_count ?? 1}
                    </span>{" "}
                    committed record(s)
                  </div>
                </div>
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5">
                  <div className="text-[10px] uppercase text-slate-500">Observed (SQLite)</div>
                  <div className="mt-0.5 font-mono font-bold text-slate-100">
                    {ver ? `${ver.actual_count} persisted record(s)` : "NOT EVALUATED"}
                  </div>
                </div>
              </div>

              {oracleRecords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-300">
                  <span className="text-slate-500">Affected records:</span>
                  {oracleRecords.map((rec, i) => (
                    <span
                      key={i}
                      className="rounded border border-[#242832] bg-[#0a0b0e] px-1.5 py-0.5 text-slate-200"
                    >
                      {extractDynamicRecordId(rec)}
                    </span>
                  ))}
                </div>
              )}

              <p className="text-xs text-slate-200">{ver?.details ?? activeRun.runtime_error}</p>

              {/* Inline Next Actions (no 6-page treasure hunt) */}
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#242832]/80">
                <Button onClick={() => setContextTab("evidence")}>
                  Inspect Evidence ({evidence.length})
                </Button>
                <Button
                  onClick={() => setContextTab("repro")}
                  disabled={isRecordedOffline}
                >
                  Reproduce Failure
                </Button>
                {activeRun.sandbox_mode === "vulnerable" && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setContextTab("repro");
                      if (!equivalentProtRun && !isRunningProtCompare && !isRecordedOffline) {
                        void handleRunEquivalentProtected();
                      }
                    }}
                    disabled={isRecordedOffline || isRunningProtCompare}
                  >
                    {equivalentProtRun ? "Compare Protected" : "Run Protected Comparison"}
                  </Button>
                )}
                <Button onClick={() => setContextTab("report")}>Export Report</Button>
              </div>
            </div>
          )}

          {/* DYNAMIC CAUSAL INVESTIGATION SEQUENCE */}
          {activeRun && (
            <div className="rounded border border-[#242832] bg-[#14171d] p-4">
              <FaultCausalityGraph
                run={activeRun}
                events={events}
                evidence={evidence}
                selectedNodeId={selectedCausalNode?.id ?? null}
                onSelectNode={(node) => {
                  setSelectedCausalNode(node);
                  setSelectedEvent(node.event);
                  setContextTab("inspector");
                }}
              />
            </div>
          )}

          {/* AGENT DECISION TRACE (When Autonomous Agent ran or is selected) */}
          {activeSession && (
            <div
              className="rounded border border-[#242832] bg-[#14171d] p-4 space-y-3 text-xs"
              data-testid="agent-trace-panel"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-100">
                      {activeSession.session_id}
                    </span>
                    <span
                      data-testid="agent-mode-badge"
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        activeSession.provider_fallback_reason
                          ? "border-amber-500/45 bg-amber-500/15 text-amber-200"
                          : activeSession.execution_mode === "llm_agent"
                            ? "border-[#5b8def]/45 bg-[#5b8def]/15 text-[#8ab4ff]"
                            : "border-[#323846] bg-[#1a1e26] text-slate-200"
                      }`}
                    >
                      {activeSession.provider_fallback_reason
                        ? "FALLBACK EXECUTION"
                        : activeSession.execution_mode === "llm_agent"
                          ? "LIVE GEMINI AGENT"
                          : "RULE-BASED PLANNER"}
                    </span>
                    <StatusBadge status={activeSession.status} />
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-slate-500">
                    Stopping condition: {activeSession.status} · {activeSession.steps.length}{" "}
                    iterations
                  </div>
                </div>
              </div>

              {lastAgentObjective && (
                <div className="rounded border border-[#242832] bg-[#0a0b0e] px-2.5 py-2 text-[11px] text-slate-300">
                  <span className="font-mono text-[10px] uppercase text-slate-500">
                    Objective:{" "}
                  </span>
                  {lastAgentObjective}
                </div>
              )}

              {agentTools.length > 0 && (
                <div className="font-mono text-[10px] text-slate-500">
                  Experiment options:{" "}
                  {agentTools
                    .filter((t) => t.is_experiment)
                    .map((t) => t.name)
                    .join(", ")}
                </div>
              )}

              {activeSession.summary && (
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 text-xs text-slate-200">
                  {activeSession.summary}
                </div>
              )}

              <div className="space-y-1.5">
                {activeSession.steps.map((step) => {
                  const linkedRunId =
                    typeof step.result?.run_id === "string" ? step.result.run_id : null;
                  const obsStatus =
                    step.observation && typeof step.observation.status === "string"
                      ? step.observation.status
                      : undefined;
                  return (
                    <div
                      key={`${step.iteration}-${step.timestamp}`}
                      className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#8ab4ff]">
                          {step.iteration}. {step.tool_name ?? step.action}
                        </span>
                        {obsStatus && <StatusBadge status={obsStatus} />}
                      </div>
                      <p className="text-[11px] text-slate-300">{step.rationale}</p>
                      {step.adaptation && (
                        <div className="font-mono text-[10px] text-amber-300">
                          Next decision: {step.adaptation}
                        </div>
                      )}
                      {linkedRunId && (
                        <button
                          type="button"
                          onClick={() => onSelectRunId(linkedRunId)}
                          className="font-mono text-[10px] text-[#8ab4ff] hover:underline"
                        >
                          Inspect {linkedRunId} in Workbench →
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* LIVE / COLLAPSIBLE TRANSLATED ENGINEERING TIMELINE */}
          {activeRun && (
            <div className="rounded border border-[#242832] bg-[#14171d] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTimelineExpanded((v) => !v)}
                    className="text-xs font-semibold uppercase tracking-wider text-slate-200 hover:text-white"
                  >
                    Execution Timeline ({events.length}) {timelineExpanded ? "▾" : "▸"}
                  </button>
                  {streamMode !== "idle" && (
                    <span className="rounded border border-[#5b8def]/40 bg-[#5b8def]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#8ab4ff]">
                      LIVE ({streamMode.toUpperCase()})
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10px] text-slate-500">
                  {activeRun.run_id}
                </span>
              </div>

              {timelineExpanded && (
                <div className="space-y-1.5">
                  {visibleEvents.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Waiting for workflow events from backend...
                    </p>
                  ) : (
                    visibleEvents.map((tr) => {
                      const ev = tr.event;
                      const isExpanded = Boolean(expandedEventIds[ev.event_id]);
                      return (
                        <div
                          key={ev.event_id}
                          className="rounded border border-[#242832] bg-[#0a0b0e] px-2.5 py-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setExpandedEventIds((p) => ({
                                  ...p,
                                  [ev.event_id]: !p[ev.event_id],
                                }));
                                setSelectedEvent(ev);
                                setContextTab("inspector");
                              }}
                              className="text-left flex-1"
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                                    tr.category === "fault"
                                      ? "bg-amber-400"
                                      : tr.category === "error"
                                        ? "bg-red-400"
                                        : tr.category === "verification"
                                          ? "bg-[#5b8def]"
                                          : "bg-slate-400"
                                  }`}
                                />
                                <span className="font-medium text-slate-200">{tr.headline}</span>
                              </div>
                              <p className="mt-0.5 pl-3.5 text-[11px] text-slate-400">
                                {tr.detail}
                              </p>
                            </button>
                            <span className="shrink-0 font-mono text-[10px] text-slate-500">
                              {formatIsoTime(ev.timestamp)}
                            </span>
                          </div>

                          {isExpanded && (
                            <div className="mt-2 ml-3.5 border-t border-[#242832] pt-2 space-y-1 font-mono text-[10px] text-slate-400">
                              <div>
                                type={ev.event_type} · phase={ev.phase} · run={activeRun.run_id} ·
                                exp={activeRun.experiment}
                              </div>
                              {Object.keys(ev.data).length > 0 && (
                                <pre className="overflow-auto rounded bg-[#14171d] p-2 text-slate-300">
                                  {JSON.stringify(ev.data, null, 2)}
                                </pre>
                              )}
                              {tr.linkedEvidence.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {tr.linkedEvidence.map((item) => (
                                    <button
                                      key={item.evidence_id}
                                      type="button"
                                      onClick={() => setContextTab("evidence")}
                                      className="rounded border border-[#242832] bg-[#14171d] px-1.5 py-0.5 text-[#8ab4ff] hover:border-[#5b8def]"
                                    >
                                      Evidence: {item.filename}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  {translatedEvents.length > 30 && !showAllEvents && (
                    <button
                      type="button"
                      onClick={() => setShowAllEvents(true)}
                      className="text-[11px] font-mono text-[#8ab4ff] hover:underline"
                    >
                      Show all {translatedEvents.length} events
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT PANE: Contextual Inspector / Evidence / Repro & Compare / Report */}
        <div className="xl:col-span-4 xl:sticky xl:top-16">
          <WorkbenchContextPanel
            activeRun={activeRun}
            runWorkflow={runWorkflow}
            events={events}
            evidence={evidence}
            selectedNode={selectedCausalNode}
            selectedEvent={selectedEvent}
            oracleRecords={oracleRecords}
            oracleArtifactStatus={oracleArtifactStatus}
            oracleError={oracleError}
            activeTab={contextTab}
            onChangeTab={setContextTab}
            evidencePayloads={evidencePayloads}
            evidenceErrors={evidenceErrors}
            onLoadEvidencePayload={(item) => void handleLoadEvidencePayload(item)}
            repeatCount={repeatCount}
            onChangeRepeatCount={setRepeatCount}
            compareProtectedOnRepeat={compareProtectedOnRepeat}
            onChangeCompareProtectedOnRepeat={setCompareProtectedOnRepeat}
            isRepeating={isRepeating}
            onRunRepeat={() => void handleRunRepeat()}
            reproResult={reproResult}
            equivalentProtRun={equivalentProtRun}
            equivalentProtRecords={equivalentProtRecords}
            isRunningProtCompare={isRunningProtCompare}
            onRunEquivalentProtected={() => void handleRunEquivalentProtected()}
            onSelectRunId={(id) => onSelectRunId(id)}
            report={report}
            reportMarkdown={reportMarkdown}
            reportError={reportError}
            isRecordedOffline={isRecordedOffline}
          />
        </div>
      </div>
    </div>
  );
}

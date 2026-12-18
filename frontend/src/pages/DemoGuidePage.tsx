import { useEffect, useState } from "react";
import { api, evidenceFileUrl } from "../api";
import { FaultCausalityGraph } from "../components/FaultCausalityGraph";
import { IconPlay, IconPresentation, IconRefresh, IconReport } from "../components/Icons";
import { InvariantInspector } from "../components/InvariantInspector";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";
import { Button, Card } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
import type { EvidenceItem, PageId, RunRecord, WorkflowConfig, WorkflowEvent } from "../types";

interface DemoGuidePageProps {
  runs: RunRecord[];
  workflows?: WorkflowConfig[];
  backendReachable?: boolean;
  onRetryConnection?: () => void;
  onRunsChanged: () => void;
  onSelectRun: (runId: string, destination?: PageId) => void;
  onNavigate: (page: PageId) => void;
}

interface RecordedDemoSnapshot {
  captured_at: string;
  vulnRun: RunRecord | null;
  vulnEvents: WorkflowEvent[];
  vulnEvidence: EvidenceItem[];
  protRun: RunRecord | null;
  protEvents: WorkflowEvent[];
  protEvidence: EvidenceItem[];
}

const DEMO_CACHE_KEY = "faultline_recorded_demo_v1";

function readRecordedSnapshot(): RecordedDemoSnapshot | null {
  try {
    const raw = window.localStorage.getItem(DEMO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RecordedDemoSnapshot;
    if (!parsed || (!parsed.vulnRun && !parsed.protRun)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function DemoGuidePage({
  runs,
  workflows = [],
  backendReachable = true,
  onRetryConnection,
  onRunsChanged,
  onSelectRun,
  onNavigate,
}: DemoGuidePageProps) {
  const { pushToast } = useToast();
  const [vulnRun, setVulnRun] = useState<RunRecord | null>(null);
  const [protRun, setProtRun] = useState<RunRecord | null>(null);
  const [vulnEvents, setVulnEvents] = useState<WorkflowEvent[]>([]);
  const [protEvents, setProtEvents] = useState<WorkflowEvent[]>([]);
  const [vulnEvidence, setVulnEvidence] = useState<EvidenceItem[]>([]);
  const [protEvidence, setProtEvidence] = useState<EvidenceItem[]>([]);
  const [isRunningVuln, setIsRunningVuln] = useState(false);
  const [isRunningProt, setIsRunningProt] = useState(false);
  const [activeSegment, setActiveSegment] = useState<number>(0);

  // Offline / recorded real-run fallback state (never masks itself as live)
  const [usingRecordedFallback, setUsingRecordedFallback] = useState(false);
  const [recordedCapturedAt, setRecordedCapturedAt] = useState<string | null>(null);
  const [hasSavedSnapshot, setHasSavedSnapshot] = useState<boolean>(() =>
    Boolean(readRecordedSnapshot())
  );

  // Bind to real existing ordering_sandbox post_commit_response_loss runs if present online
  useEffect(() => {
    if (!backendReachable || usingRecordedFallback) return;
    const existingVuln =
      runs.find(
        (r) =>
          r.workflow_id === "ordering_sandbox" &&
          r.experiment === "post_commit_response_loss" &&
          r.sandbox_mode === "vulnerable" &&
          r.verification?.status === "failed"
      ) ?? null;
    const existingProt =
      runs.find(
        (r) =>
          r.workflow_id === "ordering_sandbox" &&
          r.experiment === "post_commit_response_loss" &&
          r.sandbox_mode === "protected" &&
          r.verification?.status === "passed"
      ) ?? null;

    if (existingVuln && !vulnRun) setVulnRun(existingVuln);
    if (existingProt && !protRun) setProtRun(existingProt);
  }, [runs, vulnRun, protRun, backendReachable, usingRecordedFallback]);

  useEffect(() => {
    if (!vulnRun || usingRecordedFallback || !backendReachable) return;
    let cancelled = false;
    void Promise.all([
      api.getRunEvidence(vulnRun.run_id),
      api.getRunEvents(vulnRun.run_id),
    ])
      .then(([ev, evts]) => {
        if (cancelled) return;
        setVulnEvidence(ev);
        setVulnEvents(evts);
      })
      .catch(() => {
        if (!cancelled) {
          setVulnEvidence([]);
          setVulnEvents([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [vulnRun, usingRecordedFallback, backendReachable]);

  useEffect(() => {
    if (!protRun || usingRecordedFallback || !backendReachable) return;
    let cancelled = false;
    void Promise.all([
      api.getRunEvidence(protRun.run_id),
      api.getRunEvents(protRun.run_id),
    ])
      .then(([ev, evts]) => {
        if (cancelled) return;
        setProtEvidence(ev);
        setProtEvents(evts);
      })
      .catch(() => {
        if (!cancelled) {
          setProtEvidence([]);
          setProtEvents([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [protRun, usingRecordedFallback, backendReachable]);

  // Persist real online snapshot for failure recovery (never stores fake runs)
  useEffect(() => {
    if (!backendReachable || usingRecordedFallback) return;
    if (!vulnRun && !protRun) return;
    const payload: RecordedDemoSnapshot = {
      captured_at: new Date().toISOString(),
      vulnRun,
      vulnEvents,
      vulnEvidence,
      protRun,
      protEvents,
      protEvidence,
    };
    try {
      window.localStorage.setItem(DEMO_CACHE_KEY, JSON.stringify(payload));
      setHasSavedSnapshot(true);
    } catch {
      // Ignore storage quota errors
    }
  }, [
    backendReachable,
    usingRecordedFallback,
    vulnRun,
    vulnEvents,
    vulnEvidence,
    protRun,
    protEvents,
    protEvidence,
  ]);

  const loadRecordedSnapshotFallback = () => {
    const snap = readRecordedSnapshot();
    if (!snap) {
      pushToast("No previously recorded real runs cached in this browser", "warning");
      return;
    }
    setVulnRun(snap.vulnRun);
    setVulnEvents(snap.vulnEvents ?? []);
    setVulnEvidence(snap.vulnEvidence ?? []);
    setProtRun(snap.protRun);
    setProtEvents(snap.protEvents ?? []);
    setProtEvidence(snap.protEvidence ?? []);
    setUsingRecordedFallback(true);
    setRecordedCapturedAt(snap.captured_at);
    pushToast("Loaded recorded real-run snapshot (explicitly marked non-live)", "info");
  };

  const exitRecordedFallback = () => {
    setUsingRecordedFallback(false);
    setRecordedCapturedAt(null);
    setVulnRun(null);
    setProtRun(null);
    setVulnEvents([]);
    setProtEvents([]);
    setVulnEvidence([]);
    setProtEvidence([]);
    onRetryConnection?.();
  };

  const executeDemoMode = async (mode: "vulnerable" | "protected") => {
    if (!backendReachable) {
      pushToast("Backend disconnected — use Recorded Snapshot recovery or reconnect first", "error");
      return;
    }
    setUsingRecordedFallback(false);
    setRecordedCapturedAt(null);
    if (mode === "vulnerable") setIsRunningVuln(true);
    else setIsRunningProt(true);
    try {
      const done = await api.createRun(
        {
          workflow_id: "ordering_sandbox",
          sandbox_mode: mode,
          experiment: "post_commit_response_loss",
        },
        true
      );
      if (mode === "vulnerable") {
        setVulnRun(done);
        setActiveSegment(3);
      } else {
        setProtRun(done);
        setActiveSegment(5);
      }
      onRunsChanged();
      pushToast(
        `Demo run (${mode}) finished: ${done.verification?.status ?? done.lifecycle_status}`,
        done.verification?.status === "passed" ? "success" : "warning"
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Demo execution failed", "error");
    } finally {
      if (mode === "vulnerable") setIsRunningVuln(false);
      else setIsRunningProt(false);
    }
  };

  const vulnShots = vulnEvidence.filter((e) => e.kind === "screenshot");
  const protShots = protEvidence.filter((e) => e.kind === "screenshot");
  const orderingWorkflow = workflows.find((w) => w.workflow_id === "ordering_sandbox") ?? null;

  const timedSegments = [
    {
      window: "0–20s",
      title: "1. Business Problem",
      cue: "Standard E2E tests only test happy paths. In distributed web apps, dropped responses after a server commit trick users into retrying, silently creating duplicate orders or double-drained reservations.",
      ready: true,
    },
    {
      window: "20–40s",
      title: "2. Authorized Workflow",
      cue: "Target: ordering_sandbox (Mode A vulnerable vs Mode B idempotent) with a stable client logical_operation_id and read-only SQLite verification oracle.",
      ready: Boolean(orderingWorkflow || vulnRun),
    },
    {
      window: "40–90s",
      title: "3. Execute Fault on Vulnerable",
      cue: "Submit real order via Chromium, confirm server committed Order #1 via oracle, intercept & abort browser HTTP response, observe user error UI, then click Retry.",
      ready: Boolean(vulnRun?.verification?.preconditions_met),
    },
    {
      window: "90–120s",
      title: "4. Invariant Violation & Evidence",
      cue: vulnRun?.verification
        ? `Independent SQLite oracle found ${vulnRun.verification.actual_count} orders for 1 logical operation (max ${vulnRun.verification.expected_max_count}) → FAILED.`
        : "Run Vulnerable demo to inspect browser screenshots, causal timeline, and SQLite oracle counts.",
      ready: vulnRun?.verification?.status === "failed",
    },
    {
      window: "120–150s",
      title: "5. Execute Equivalent Protected",
      cue: "Run the identical workflow & post-commit response-loss fault against Mode B (DB unique logical_operation_id constraint).",
      ready: Boolean(protRun),
    },
    {
      window: "150–165s",
      title: "6. Side-by-Side Comparison",
      cue: protRun?.verification
        ? `Protected SQLite count = ${protRun.verification.actual_count} (PASSED) vs Vulnerable = ${vulnRun?.verification?.actual_count ?? "—"} (FAILED).`
        : "Compare both causal graphs and oracle record counts side by side.",
      ready: protRun?.verification?.status === "passed",
    },
    {
      window: "165–180s",
      title: "7. Bug Report & Extensibility",
      cue: "Export evidence-backed JSON/Markdown separating verified facts from remediation, plus reservation_sandbox proving reusable adapters.",
      ready: Boolean(vulnRun && protRun),
    },
  ];

  const activeSeg = timedSegments[activeSegment] ?? timedSegments[0];

  return (
    <div className="space-y-6">
      {/* Live vs Recorded Banner (Recovery & Integrity Guard) */}
      {(!backendReachable || usingRecordedFallback) && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/50 bg-amber-950/30 px-4 py-3 text-xs text-amber-100"
          data-testid="demo-recovery-banner"
        >
          <div className="space-y-0.5">
            <div className="font-mono font-bold uppercase tracking-wider text-amber-300">
              {usingRecordedFallback
                ? `RECORDED REAL RUN (OFFLINE / CACHED — NOT A LIVE EXECUTION · captured ${
                    recordedCapturedAt ? formatIsoDateTime(recordedCapturedAt) : "earlier"
                  })`
                : "BACKEND DISCONNECTED — LIVE EXECUTION UNAVAILABLE"}
            </div>
            <p className="text-amber-200/90">
              FAULTLINE never fabricates live runs.{" "}
              {usingRecordedFallback
                ? "Showing previously verified real SQLite runs preserved in browser storage."
                : "Reconnect the backend or load your previously captured real-run snapshot below."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {hasSavedSnapshot && !usingRecordedFallback && (
              <Button
                variant="secondary"
                onClick={loadRecordedSnapshotFallback}
                data-testid="load-recorded-snapshot-btn"
              >
                Load Recorded Real-Run Snapshot
              </Button>
            )}
            <Button
              variant="primary"
              onClick={usingRecordedFallback ? exitRecordedFallback : onRetryConnection}
            >
              <IconRefresh className="h-3.5 w-3.5" />
              <span>{usingRecordedFallback ? "Return to Live Mode" : "Retry Backend"}</span>
            </Button>
          </div>
        </div>
      )}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-sky-400">
              <IconPresentation className="h-4 w-4" />
              <span>Competition-Ready 3-Minute Hackathon Flow</span>
            </div>
            <h2 className="mt-1.5 text-base font-semibold text-slate-100">
              ONE LOGICAL OPERATION. ONE LOST RESPONSE. TWO ACTUAL DATABASE OUTCOMES.
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              OBSERVATION + CONTROLLED FAILURE + INDEPENDENT VERIFICATION + REPRODUCIBILITY.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {hasSavedSnapshot && !usingRecordedFallback && (
              <Button
                variant="ghost"
                onClick={loadRecordedSnapshotFallback}
                data-testid="preview-recorded-snapshot-btn"
              >
                View Recorded Snapshot
              </Button>
            )}
            <Button
              variant="danger"
              disabled={isRunningVuln || !backendReachable}
              onClick={() => void executeDemoMode("vulnerable")}
            >
              <IconPlay className="h-3.5 w-3.5" />
              <span>{isRunningVuln ? "Running Vulnerable..." : "1. Run Live Vulnerable"}</span>
            </Button>
            <Button
              variant="primary"
              disabled={isRunningProt || !backendReachable}
              onClick={() => void executeDemoMode("protected")}
            >
              <IconPlay className="h-3.5 w-3.5" />
              <span>{isRunningProt ? "Running Protected..." : "2. Run Live Protected"}</span>
            </Button>
          </div>
        </div>

        {/* 7-Segment Timed Presenter Stepper */}
        <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-7">
          {timedSegments.map((seg, idx) => (
            <button
              key={seg.window}
              type="button"
              onClick={() => setActiveSegment(idx)}
              className={`rounded-lg border p-2.5 text-left text-xs transition-colors ${
                activeSegment === idx
                  ? "border-sky-400 bg-sky-950/25"
                  : seg.ready
                    ? "border-emerald-500/35 bg-emerald-950/15"
                    : "border-slate-800 bg-[#090b10]"
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[10px]">
                <span className="text-sky-400">{seg.window}</span>
                <span className={seg.ready ? "text-emerald-400" : "text-slate-500"}>
                  {seg.ready ? "READY" : "WAIT"}
                </span>
              </div>
              <div className="mt-1 font-semibold text-slate-100">{seg.title}</div>
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-800 bg-[#090b10] px-3.5 py-2.5 text-xs">
          <div>
            <span className="font-mono text-sky-300">
              [{activeSeg.window}] {activeSeg.title}:
            </span>{" "}
            <span className="text-slate-200">{activeSeg.cue}</span>
          </div>
          <div className="flex gap-1.5">
            <Button
              disabled={activeSegment === 0}
              onClick={() => setActiveSegment((s) => Math.max(0, s - 1))}
            >
              Prev
            </Button>
            <Button
              disabled={activeSegment === timedSegments.length - 1}
              onClick={() => setActiveSegment((s) => Math.min(timedSegments.length - 1, s + 1))}
            >
              Next Step
            </Button>
          </div>
        </div>
      </Card>

      {/* Side-by-Side Live or Recorded Evidence */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="border-red-500/30 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ModeBadge mode="vulnerable" />
              <span className="font-mono text-xs text-slate-300">
                {vulnRun?.run_id ?? "No run bound"}
              </span>
              {usingRecordedFallback && (
                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                  RECORDED
                </span>
              )}
            </div>
            {vulnRun && <StatusBadge status={vulnRun.verification?.status} />}
          </div>
          {vulnRun?.verification ? (
            <>
              <div className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs">
                <div className="font-mono text-slate-200">
                  Expected Max: {vulnRun.verification.expected_max_count} | Actual Committed:{" "}
                  <span className="font-bold text-red-400">
                    {vulnRun.verification.actual_count}
                  </span>
                </div>
                <p className="mt-1 text-slate-400">{vulnRun.verification.details}</p>
              </div>
              {vulnEvents.length > 0 && (
                <FaultCausalityGraph
                  run={vulnRun}
                  events={vulnEvents}
                  evidence={vulnEvidence}
                  compact
                />
              )}
              {!usingRecordedFallback && vulnShots.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {vulnShots.slice(1, 3).map((s) => (
                    <figure
                      key={s.evidence_id}
                      className="rounded border border-slate-800 bg-[#090b10] overflow-hidden"
                    >
                      <img
                        src={evidenceFileUrl(vulnRun.run_id, s.evidence_id)}
                        alt={s.label}
                        className="w-full object-cover"
                      />
                      <figcaption className="p-1.5 text-[10px] text-slate-400">{s.label}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => onSelectRun(vulnRun.run_id, "reports")}>
                  <IconReport className="h-3.5 w-3.5" />
                  <span>Open Bug Report</span>
                </Button>
                <Button onClick={() => onSelectRun(vulnRun.run_id, "evidence")}>
                  Inspect Oracle JSON
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Click <strong className="text-slate-300">1. Run Live Vulnerable</strong> above to
              capture the live duplicate-order failure.
            </p>
          )}
        </Card>

        <Card className="border-emerald-500/30 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ModeBadge mode="protected" />
              <span className="font-mono text-xs text-slate-300">
                {protRun?.run_id ?? "No run bound"}
              </span>
              {usingRecordedFallback && (
                <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                  RECORDED
                </span>
              )}
            </div>
            {protRun && <StatusBadge status={protRun.verification?.status} />}
          </div>
          {protRun?.verification ? (
            <>
              <div className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs">
                <div className="font-mono text-slate-200">
                  Expected Max: {protRun.verification.expected_max_count} | Actual Committed:{" "}
                  <span className="font-bold text-emerald-400">
                    {protRun.verification.actual_count}
                  </span>
                </div>
                <p className="mt-1 text-slate-400">{protRun.verification.details}</p>
              </div>
              {protEvents.length > 0 && (
                <FaultCausalityGraph
                  run={protRun}
                  events={protEvents}
                  evidence={protEvidence}
                  compact
                />
              )}
              {!usingRecordedFallback && protShots.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {protShots.slice(1, 3).map((s) => (
                    <figure
                      key={s.evidence_id}
                      className="rounded border border-slate-800 bg-[#090b10] overflow-hidden"
                    >
                      <img
                        src={evidenceFileUrl(protRun.run_id, s.evidence_id)}
                        alt={s.label}
                        className="w-full object-cover"
                      />
                      <figcaption className="p-1.5 text-[10px] text-slate-400">{s.label}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => onNavigate("compare")}>Open Side-by-Side Compare</Button>
                <Button onClick={() => onSelectRun(protRun.run_id, "experiments")}>
                  Inspect Causal Sequence
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Click <strong className="text-slate-300">2. Run Live Protected</strong> above to
              prove atomic idempotency keeps committed count at 1.
            </p>
          )}
        </Card>
      </div>

      {vulnRun && (
        <InvariantInspector
          run={vulnRun}
          workflow={orderingWorkflow}
          events={vulnEvents}
          evidence={vulnEvidence}
        />
      )}
    </div>
  );
}

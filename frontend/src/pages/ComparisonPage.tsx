import { useEffect, useState } from "react";
import { api, evidenceFileUrl } from "../api";
import { FaultCausalityGraph } from "../components/FaultCausalityGraph";
import { IconColumns, IconDownload, IconPlay, IconRepeat } from "../components/Icons";
import { StatusBadge } from "../components/StatusBadge";
import { Button, Card, LoadingState } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
import type {
  EvidenceItem,
  ExperimentName,
  PageId,
  ReproducibilityResult,
  RunRecord,
  WorkflowConfig,
  WorkflowEvent,
} from "../types";

interface ComparisonPageProps {
  workflows: WorkflowConfig[];
  runs: RunRecord[];
  onRunsChanged: () => void;
  onOpenRun?: (runId: string, targetPage?: PageId) => void;
}

interface SideEvidence {
  run: RunRecord;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  oracleRecords: Record<string, unknown>[];
  oracleLoadError: string | null;
  oracleMissing: boolean;
  screenshots: EvidenceItem[];
}

async function loadSideEvidence(run: RunRecord): Promise<SideEvidence> {
  const [evList, evts] = await Promise.all([
    api.getRunEvidence(run.run_id),
    api.getRunEvents(run.run_id),
  ]);
  const screenshots = evList.filter((e) => e.kind === "screenshot");
  const finalOracle =
    evList.find((e) => e.filename === "oracle_final.json") ??
    [...evList].reverse().find((e) => e.kind === "oracle_snapshot");
  let oracleRecords: Record<string, unknown>[] = [];
  let oracleLoadError: string | null = null;
  let oracleMissing = false;
  if (finalOracle) {
    try {
      const payload = (await api.fetchEvidenceJson(run.run_id, finalOracle.evidence_id)) as Record<
        string,
        unknown
      >;
      const listVal =
        payload.orders ??
        payload.reservations ??
        payload.records ??
        Object.values(payload).find((v) => Array.isArray(v));
      oracleRecords = Array.isArray(listVal)
        ? (listVal.filter((r) => typeof r === "object" && r !== null) as Record<
            string,
            unknown
          >[])
        : [];
    } catch (err) {
      oracleRecords = [];
      oracleLoadError =
        err instanceof Error
          ? `Failed to fetch oracle snapshot: ${err.message}`
          : "Failed to fetch oracle snapshot";
    }
  } else {
    oracleMissing = Boolean(run.verification && run.verification.status !== "not_executed");
  }
  return {
    run,
    events: evts,
    evidence: evList,
    oracleRecords,
    oracleLoadError,
    oracleMissing,
    screenshots,
  };
}

export function ComparisonPage({
  workflows,
  runs,
  onRunsChanged,
  onOpenRun,
}: ComparisonPageProps) {
  const { pushToast } = useToast();
  const [workflowId, setWorkflowId] = useState("ordering_sandbox");
  const [experiment, setExperiment] = useState<ExperimentName>("post_commit_response_loss");

  const [vulnRunId, setVulnRunId] = useState<string>("");
  const [protRunId, setProtRunId] = useState<string>("");
  const [vulnSide, setVulnSide] = useState<SideEvidence | null>(null);
  const [protSide, setProtSide] = useState<SideEvidence | null>(null);
  const [vulnLoading, setVulnLoading] = useState(false);
  const [protLoading, setProtLoading] = useState(false);

  const [repeatCount, setRepeatCount] = useState(3);
  const [reproResult, setReproResult] = useState<ReproducibilityResult | null>(null);
  const [isRunningPair, setIsRunningPair] = useState(false);
  const [isRepeating, setIsRepeating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const vulnCandidates = runs.filter(
    (r) =>
      r.workflow_id === workflowId &&
      r.experiment === experiment &&
      r.sandbox_mode === "vulnerable" &&
      r.verification !== null
  );
  const protCandidates = runs.filter(
    (r) =>
      r.workflow_id === workflowId &&
      r.experiment === experiment &&
      r.sandbox_mode === "protected" &&
      r.verification !== null
  );

  useEffect(() => {
    if (!vulnRunId && vulnCandidates.length > 0) setVulnRunId(vulnCandidates[0].run_id);
  }, [vulnCandidates, vulnRunId]);

  useEffect(() => {
    if (!protRunId && protCandidates.length > 0) setProtRunId(protCandidates[0].run_id);
  }, [protCandidates, protRunId]);

  useEffect(() => {
    const r = runs.find((x) => x.run_id === vulnRunId);
    if (!r) {
      setVulnSide(null);
      return;
    }
    let cancelled = false;
    setVulnLoading(true);
    void loadSideEvidence(r)
      .then((res) => {
        if (!cancelled) setVulnSide(res);
      })
      .finally(() => {
        if (!cancelled) setVulnLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vulnRunId, runs]);

  useEffect(() => {
    const r = runs.find((x) => x.run_id === protRunId);
    if (!r) {
      setProtSide(null);
      return;
    }
    let cancelled = false;
    setProtLoading(true);
    void loadSideEvidence(r)
      .then((res) => {
        if (!cancelled) setProtSide(res);
      })
      .finally(() => {
        if (!cancelled) setProtLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [protRunId, runs]);

  const handleRunLiveComparison = async () => {
    setIsRunningPair(true);
    setErrorMsg(null);
    setReproResult(null);
    try {
      const [vRun, pRun] = await Promise.all([
        api.createRun(
          { workflow_id: workflowId, sandbox_mode: "vulnerable", experiment },
          true
        ),
        api.createRun(
          { workflow_id: workflowId, sandbox_mode: "protected", experiment },
          true
        ),
      ]);
      setVulnRunId(vRun.run_id);
      setProtRunId(pRun.run_id);
      const [vEv, pEv] = await Promise.all([loadSideEvidence(vRun), loadSideEvidence(pRun)]);
      setVulnSide(vEv);
      setProtSide(pEv);
      onRunsChanged();
      pushToast("Live Vulnerable vs Protected comparison completed", "success");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Live comparison failed");
    } finally {
      setIsRunningPair(false);
    }
  };

  const handleRepeatFromCompare = async () => {
    if (!vulnSide) return;
    setIsRepeating(true);
    setErrorMsg(null);
    try {
      const res = await api.repeatRun(vulnSide.run.run_id, repeatCount, true);
      setReproResult(res);
      onRunsChanged();
      pushToast(res.reproduction_label, res.reproduced_count > 0 ? "warning" : "success");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Repeat comparison failed");
    } finally {
      setIsRepeating(false);
    }
  };

  const handleExportComparison = () => {
    const payload = {
      exported_at: new Date().toISOString(),
      workflow_id: workflowId,
      experiment,
      vulnerable: vulnSide
        ? {
            run_id: vulnSide.run.run_id,
            logical_operation_id: vulnSide.run.logical_operation_id,
            verification: vulnSide.run.verification,
            committed_records: vulnSide.oracleRecords,
          }
        : null,
      protected: protSide
        ? {
            run_id: protSide.run.run_id,
            logical_operation_id: protSide.run.logical_operation_id,
            verification: protSide.run.verification,
            committed_records: protSide.oracleRecords,
          }
        : null,
      reproducibility: reproResult,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `faultline-comparison-${workflowId}-${experiment}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast("Exported comparison JSON report", "success");
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-sky-400">
              <IconColumns className="h-4 w-4" />
              <span>ONE LOGICAL OPERATION. ONE LOST RESPONSE. TWO ACTUAL DATABASE OUTCOMES.</span>
            </div>
            <p className="mt-2 text-xs text-slate-300 leading-relaxed">
              When a server commits a mutation and the response is aborted before reaching the
              browser, retrying the same{" "}
              <span className="font-mono text-slate-100">logical_operation_id</span> creates a
              duplicate transaction in the vulnerable implementation while the protected
              implementation preserves single-record idempotency.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Workflow</label>
              <select
                value={workflowId}
                onChange={(e) => {
                  setWorkflowId(e.target.value);
                  setVulnRunId("");
                  setProtRunId("");
                }}
                className="rounded border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-100"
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
              <label className="mb-1 block text-[11px] text-slate-400">Experiment</label>
              <select
                value={experiment}
                onChange={(e) => {
                  setExperiment(e.target.value as ExperimentName);
                  setVulnRunId("");
                  setProtRunId("");
                }}
                className="rounded border border-slate-700 bg-[#090b10] px-2.5 py-1.5 text-xs text-slate-100"
              >
                {(
                  workflows.find((w) => w.workflow_id === workflowId)?.supported_faults ?? [
                    "post_commit_response_loss",
                    "delayed_response",
                    "repeated_submission",
                    "refresh_during_operation",
                    "pre_request_interruption",
                    "baseline_normal",
                  ]
                ).map((exp) => (
                  <option key={exp} value={exp}>
                    {exp}
                  </option>
                ))}
              </select>
            </div>
            <Button
              variant="primary"
              disabled={isRunningPair}
              onClick={() => void handleRunLiveComparison()}
            >
              <IconPlay className="h-3.5 w-3.5" />
              <span>{isRunningPair ? "Running Pair..." : "Run Live Comparison"}</span>
            </Button>
            {(vulnSide || protSide) && (
              <Button variant="secondary" onClick={handleExportComparison}>
                <IconDownload className="h-3.5 w-3.5" />
                <span>Comparison JSON</span>
              </Button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded border border-red-500/40 bg-red-950/40 p-2.5 text-xs text-red-200">
            {errorMsg}
          </div>
        )}
      </Card>

      {/* Equivalent Conditions Verification & Scope Limitation */}
      {(vulnSide || protSide) && (() => {
        const sameWf =
          vulnSide && protSide
            ? vulnSide.run.workflow_id === protSide.run.workflow_id
            : false;
        const sameExp =
          vulnSide && protSide
            ? vulnSide.run.experiment === protSide.run.experiment
            : false;
        const modesOpposite =
          vulnSide && protSide
            ? vulnSide.run.sandbox_mode === "vulnerable" &&
              protSide.run.sandbox_mode === "protected"
            : false;
        const comparable = Boolean(vulnSide && protSide && sameWf && sameExp && modesOpposite);
        return (
          <Card
            className={`space-y-2 ${
              comparable
                ? "border-slate-700 bg-[#0d1118]"
                : "border-amber-500/40 bg-amber-950/15"
            }`}
            data-testid="comparison-conditions-banner"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                Comparison Condition Parity:{" "}
                <span className={comparable ? "text-emerald-300" : "text-amber-300"}>
                  {comparable
                    ? "VERIFIED PARITY (SAME WORKFLOW & FAULT STRATEGY)"
                    : "PARTIAL / NON-IDENTICAL CONDITIONS"}
                </span>
              </div>
              {vulnSide && protSide && (
                <div className="font-mono text-[10px] text-slate-400">
                  {vulnSide.run.workflow_id} · {vulnSide.run.experiment}
                </div>
              )}
            </div>
            {!comparable && (
              <p className="text-[11px] text-amber-200">
                Comparison limitation: both Vulnerable and Protected runs under identical workflow
                and experiment strategy are required for a strict side-by-side parity check.
              </p>
            )}
            <p className="text-[11px] text-slate-400">
              Scope boundary: passing a controlled Protected-mode experiment confirms idempotency
              against this specific fault strategy and workflow invariant; it does{" "}
              <span className="text-slate-200">not</span> imply the target application is
              universally immune to all failure classes.
            </p>
          </Card>
        );
      })()}

      {/* Side-by-Side Columns */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[
          {
            title: "VULNERABLE IMPLEMENTATION",
            tone: "border-red-500/35",
            runId: vulnRunId,
            setRunId: setVulnRunId,
            candidates: vulnCandidates,
            side: vulnSide,
            loading: vulnLoading,
          },
          {
            title: "PROTECTED IMPLEMENTATION",
            tone: "border-emerald-500/35",
            runId: protRunId,
            setRunId: setProtRunId,
            candidates: protCandidates,
            side: protSide,
            loading: protLoading,
          },
        ].map((col) => (
          <Card key={col.title} className={`${col.tone} space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-mono text-xs font-bold tracking-wider text-slate-200">
                {col.title}
              </h2>
              <select
                value={col.runId}
                onChange={(e) => col.setRunId(e.target.value)}
                className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-[11px] text-slate-200"
              >
                <option value="">Select run...</option>
                {col.candidates.map((c) => (
                  <option key={c.run_id} value={c.run_id}>
                    {c.run_id} ({c.verification?.status})
                  </option>
                ))}
              </select>
            </div>

            {col.loading ? (
              <LoadingState label="Loading SQLite oracle records and evidence..." />
            ) : !col.side ? (
              <div className="rounded-md border border-dashed border-slate-800 bg-[#090b10] p-6 text-center text-xs text-slate-500">
                No run selected for this mode. Click{" "}
                <span className="text-sky-300">Run Live Comparison</span> above.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between rounded-md border border-slate-800 bg-[#090b10] p-3">
                  <div>
                    <div className="text-[11px] text-slate-400">
                      Expected Record Count:{" "}
                      <span className="font-mono text-slate-100">
                        {col.side.run.verification?.expected_max_count ?? "—"}
                      </span>{" "}
                      | Actual Record Count:{" "}
                      <span
                        className={`font-mono font-bold ${
                          col.side.run.verification?.status === "failed"
                            ? "text-red-400"
                            : col.side.run.verification?.status === "passed"
                              ? "text-emerald-400"
                              : "text-amber-300"
                        }`}
                      >
                        {col.side.run.verification
                          ? col.side.run.verification.actual_count
                          : "NOT EVALUATED"}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-500">
                      Op: {col.side.run.logical_operation_id ?? "—"}
                    </div>
                  </div>
                  <StatusBadge status={col.side.run.verification?.status} />
                </div>

                {(col.side.oracleLoadError || col.side.oracleMissing) && (
                  <div className="rounded border border-amber-500/40 bg-amber-950/25 p-2.5 text-[11px] text-amber-200">
                    {col.side.oracleLoadError ??
                      "Raw oracle_final.json artifact missing — persisted rows cannot be inspected."}
                  </div>
                )}

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Actual Persisted SQLite Records ({col.side.oracleRecords.length})
                  </h3>
                  <div className="mt-2 space-y-1.5">
                    {col.side.oracleRecords.map((rec, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-slate-800 bg-[#090b10] px-3 py-2 font-mono text-[11px] text-slate-300"
                      >
                        <div>
                          #{idx + 1}:{" "}
                          <span className="text-slate-100">
                            {String(
                              rec.order_id ??
                                rec.reservation_id ??
                                rec.id ??
                                Object.entries(rec).find(
                                  ([k, v]) =>
                                    k.endsWith("_id") &&
                                    k !== "run_id" &&
                                    k !== "logical_operation_id" &&
                                    v !== undefined &&
                                    v !== null
                                )?.[1] ??
                                JSON.stringify(rec).slice(0, 64)
                            )}
                          </span>
                        </div>
                        <div className="text-slate-500">
                          created_at={String(rec.created_at ?? "—")}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <FaultCausalityGraph
                  run={col.side.run}
                  events={col.side.events}
                  evidence={col.side.evidence}
                  compact
                />

                {col.side.screenshots.length > 0 && (
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Final Browser Evidence
                    </h3>
                    <img
                      src={evidenceFileUrl(
                        col.side.run.run_id,
                        col.side.screenshots[col.side.screenshots.length - 1].evidence_id
                      )}
                      alt={col.side.screenshots[col.side.screenshots.length - 1].label}
                      className="mt-2 w-full rounded border border-slate-800 object-contain"
                    />
                  </div>
                )}
              </>
            )}
          </Card>
        ))}
      </div>

      {/* Repeat & Regression Comparison */}
      {vulnSide && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Repeat Reproducibility & Protected Regression Check
              </h3>
              <p className="text-[11px] text-slate-500">
                Re-runs {vulnSide.run.run_id} across N isolated runs and compares against protected
                mode.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                aria-label="Comparison repeat count"
                type="number"
                min={1}
                max={5}
                value={repeatCount}
                onChange={(e) => {
                  const p = parseInt(e.target.value, 10);
                  if (!Number.isNaN(p)) setRepeatCount(Math.min(5, Math.max(1, p)));
                }}
                className="w-16 rounded border border-slate-700 bg-[#090b10] px-2 py-1 text-xs text-slate-100"
              />
              <Button
                variant="secondary"
                disabled={isRepeating}
                onClick={() => void handleRepeatFromCompare()}
              >
                <IconRepeat className={`h-3.5 w-3.5 ${isRepeating ? "animate-spin" : ""}`} />
                <span>{isRepeating ? "Repeating..." : `Repeat ${repeatCount}x + Compare`}</span>
              </Button>
            </div>
          </div>

          {reproResult && (() => {
            const completed = reproResult.attempt_runs.filter(
              (a) => a.status === "passed" || a.status === "failed"
            );
            const incomplete = reproResult.attempt_runs.filter(
              (a) => a.status !== "passed" && a.status !== "failed"
            );
            return (
              <div className="rounded-md border border-sky-500/35 bg-[#090b10] p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-semibold text-sky-300">
                      {reproResult.reproduction_label}
                    </span>
                    <span className="ml-2 text-[11px] text-slate-400">
                      ({reproResult.reproduced_count} of {completed.length} completed attempts
                      reproduced the violation
                      {incomplete.length > 0 ? `, ${incomplete.length} blocked/incomplete` : ""})
                    </span>
                  </div>
                  {reproResult.protected_comparison && (
                    <span className="font-mono text-emerald-300">
                      Protected comparison: {reproResult.protected_comparison.status} (count=
                      {reproResult.protected_comparison.actual_count})
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {reproResult.attempt_runs.map((a) => (
                    <div
                      key={a.run_id}
                      className="flex items-center justify-between gap-2 rounded border border-slate-800 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-slate-200">
                          Attempt {a.attempt} (count={a.actual_count ?? "—"})
                        </div>
                        {onOpenRun && (
                          <button
                            type="button"
                            onClick={() => onOpenRun(a.run_id, "evidence")}
                            className="font-mono text-[10px] text-sky-400 hover:underline"
                          >
                            {a.run_id} → evidence
                          </button>
                        )}
                      </div>
                      <StatusBadge status={a.status} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </Card>
      )}
    </div>
  );
}

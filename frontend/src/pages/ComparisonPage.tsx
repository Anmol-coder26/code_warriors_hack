import { useEffect, useState } from "react";
import { api, evidenceFileUrl } from "../api";
import { IconColumns, IconPlay } from "../components/Icons";
import { StatusBadge } from "../components/StatusBadge";
import type {
  EvidenceItem,
  ExperimentName,
  RunRecord,
  WorkflowConfig,
} from "../types";

interface ComparisonPageProps {
  workflows: WorkflowConfig[];
  runs: RunRecord[];
  onRunsChanged: () => void;
}

interface SideEvidence {
  run: RunRecord;
  oracleRecords: Record<string, unknown>[];
  screenshots: EvidenceItem[];
}

async function loadSideEvidence(run: RunRecord): Promise<SideEvidence> {
  const evList = await api.getRunEvidence(run.run_id);
  const screenshots = evList.filter((e) => e.kind === "screenshot");
  const finalOracle = evList.find((e) => e.filename === "oracle_final.json");
  let oracleRecords: Record<string, unknown>[] = [];
  if (finalOracle) {
    try {
      const payload = (await api.fetchEvidenceJson(run.run_id, finalOracle.evidence_id)) as {
        orders?: Record<string, unknown>[];
        reservations?: Record<string, unknown>[];
        records?: Record<string, unknown>[];
      };
      oracleRecords = payload.orders ?? payload.reservations ?? payload.records ?? [];
    } catch {
      oracleRecords = [];
    }
  }
  return { run, oracleRecords, screenshots };
}

export function ComparisonPage({ workflows, runs, onRunsChanged }: ComparisonPageProps) {
  const [workflowId, setWorkflowId] = useState("ordering_sandbox");
  const [experiment, setExperiment] = useState<ExperimentName>("post_commit_response_loss");

  const [vulnRunId, setVulnRunId] = useState<string>("");
  const [protRunId, setProtRunId] = useState<string>("");
  const [vulnSide, setVulnSide] = useState<SideEvidence | null>(null);
  const [protSide, setProtSide] = useState<SideEvidence | null>(null);

  const [isRunningPair, setIsRunningPair] = useState(false);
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
    if (!vulnRunId && vulnCandidates.length > 0) {
      setVulnRunId(vulnCandidates[0].run_id);
    }
  }, [vulnCandidates, vulnRunId]);

  useEffect(() => {
    if (!protRunId && protCandidates.length > 0) {
      setProtRunId(protCandidates[0].run_id);
    }
  }, [protCandidates, protRunId]);

  useEffect(() => {
    const r = runs.find((x) => x.run_id === vulnRunId);
    if (!r) {
      setVulnSide(null);
      return;
    }
    void loadSideEvidence(r).then(setVulnSide);
  }, [vulnRunId, runs]);

  useEffect(() => {
    const r = runs.find((x) => x.run_id === protRunId);
    if (!r) {
      setProtSide(null);
      return;
    }
    void loadSideEvidence(r).then(setProtSide);
  }, [protRunId, runs]);

  const handleRunLiveComparison = async () => {
    setIsRunningPair(true);
    setErrorMsg(null);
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Live comparison failed");
    } finally {
      setIsRunningPair(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Mechanism Explanation + Live Trigger */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-sky-400">
              <IconColumns className="h-4 w-4" />
              <span>How a Single Lost Response Causes Duplicate Transactions</span>
            </div>
            <p className="mt-2 text-xs text-slate-300 leading-relaxed">
              When a server commits a mutation and the HTTP response is dropped before reaching the
              browser, the user sees an ambiguous failure and retries with the same{" "}
              <span className="font-mono text-slate-100">logical_operation_id</span>. Without
              database-backed idempotency, the retry commits a second record.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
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
                <option value="post_commit_response_loss">post_commit_response_loss</option>
                <option value="repeated_submission">repeated_submission</option>
                <option value="refresh_during_operation">refresh_during_operation</option>
                <option value="pre_request_interruption">pre_request_interruption</option>
                <option value="baseline_normal">baseline_normal</option>
              </select>
            </div>
            <button
              type="button"
              disabled={isRunningPair}
              onClick={() => void handleRunLiveComparison()}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              <IconPlay className="h-3.5 w-3.5" />
              <span>{isRunningPair ? "Executing Both Modes..." : "Run Live Comparison"}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded border border-red-500/40 bg-red-950/40 p-2.5 text-xs text-red-200">
            {errorMsg}
          </div>
        )}
      </section>

      {/* Side-by-Side Columns */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[
          {
            title: "MODE A: VULNERABLE",
            tone: "border-red-500/35",
            runId: vulnRunId,
            setRunId: setVulnRunId,
            candidates: vulnCandidates,
            side: vulnSide,
          },
          {
            title: "MODE B: PROTECTED (IDEMPOTENT)",
            tone: "border-emerald-500/35",
            runId: protRunId,
            setRunId: setProtRunId,
            candidates: protCandidates,
            side: protSide,
          },
        ].map((col) => (
          <section
            key={col.title}
            className={`rounded-lg border ${col.tone} bg-[#0f131c] p-5 space-y-4`}
          >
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

            {!col.side ? (
              <div className="rounded-md border border-dashed border-slate-800 bg-[#090b10] p-6 text-center text-xs text-slate-500">
                No run selected for this mode. Click{" "}
                <span className="text-sky-300">Run Live Comparison</span> above to execute and
                compare actual database records.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between rounded-md border border-slate-800 bg-[#090b10] p-3">
                  <div>
                    <div className="text-[11px] text-slate-400">
                      Expected Max:{" "}
                      <span className="font-mono text-slate-100">
                        {col.side.run.verification?.expected_max_count ?? 1}
                      </span>{" "}
                      | Actual Committed:{" "}
                      <span
                        className={`font-mono font-bold ${
                          col.side.run.verification?.status === "failed"
                            ? "text-red-400"
                            : "text-emerald-400"
                        }`}
                      >
                        {col.side.run.verification?.actual_count ?? 0}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-500">
                      Op: {col.side.run.logical_operation_id ?? "—"}
                    </div>
                  </div>
                  <StatusBadge status={col.side.run.verification?.status} />
                </div>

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
                            {String(rec.order_id ?? rec.reservation_id ?? rec.id ?? "record")}
                          </span>
                        </div>
                        <div className="text-slate-500">
                          created_at={String(rec.created_at ?? "—")}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {col.side.screenshots.length > 0 && (
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Final Browser State Screenshot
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
          </section>
        ))}
      </div>
    </div>
  );
}

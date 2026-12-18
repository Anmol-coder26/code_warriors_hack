import { useMemo, useState } from "react";
import { StatusBadge } from "./StatusBadge";
import { Card } from "./ui/Primitives";
import type {
  ExperimentName,
  FaultStrategyMetadata,
  RunRecord,
  SandboxMode,
  WorkflowConfig,
} from "../types";

interface CoverageMatrixProps {
  workflows: WorkflowConfig[];
  experiments: FaultStrategyMetadata[];
  runs: RunRecord[];
  onSelectRun: (runId: string) => void;
  onStartExperiment: (workflowId: string, experiment: ExperimentName, mode: SandboxMode) => void;
}

type CellState = "untested" | "passed" | "failed" | "inconclusive" | "blocked" | "mixed";

interface CellSummary {
  state: CellState;
  runs: RunRecord[];
  latestRun: RunRecord | null;
  passedCount: number;
  failedCount: number;
  inconclusiveCount: number;
  blockedCount: number;
}

function summarizeCell(matchingRuns: RunRecord[]): CellSummary {
  if (matchingRuns.length === 0) {
    return {
      state: "untested",
      runs: [],
      latestRun: null,
      passedCount: 0,
      failedCount: 0,
      inconclusiveCount: 0,
      blockedCount: 0,
    };
  }
  const sorted = [...matchingRuns].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
  const latestRun = sorted[0];
  let passedCount = 0;
  let failedCount = 0;
  let inconclusiveCount = 0;
  let blockedCount = 0;

  for (const r of sorted) {
    const st = r.verification?.status ?? r.lifecycle_status;
    if (st === "passed") passedCount += 1;
    else if (st === "failed") failedCount += 1;
    else if (st === "blocked" || st === "error") blockedCount += 1;
    else inconclusiveCount += 1;
  }

  let state: CellState = "inconclusive";
  const latestVer = latestRun.verification?.status;
  if (passedCount > 0 && failedCount > 0) {
    state = "mixed";
  } else if (latestVer === "failed") {
    state = "failed";
  } else if (failedCount > 0) {
    // Historical failure exists alongside inconclusive/blocked attempts
    state = "mixed";
  } else if (latestVer === "passed") {
    state = "passed";
  } else if (
    latestVer === "blocked" ||
    latestRun.lifecycle_status === "blocked" ||
    latestRun.lifecycle_status === "error"
  ) {
    state = "blocked";
  } else {
    // Missing/null verification or 'not_executed' or 'inconclusive' MUST NEVER promote to 'passed'
    state = "inconclusive";
  }

  return {
    state,
    runs: sorted,
    latestRun,
    passedCount,
    failedCount,
    inconclusiveCount,
    blockedCount,
  };
}

const CELL_STYLES: Record<CellState, string> = {
  untested: "border-slate-800 bg-[#090b10] text-slate-500 hover:border-slate-700",
  passed: "border-emerald-500/35 bg-emerald-950/20 text-emerald-200 hover:border-emerald-400/60",
  failed: "border-red-500/35 bg-red-950/20 text-red-200 hover:border-red-400/60",
  inconclusive: "border-amber-500/35 bg-amber-950/20 text-amber-200 hover:border-amber-400/60",
  blocked: "border-slate-600 bg-slate-900/60 text-slate-300 hover:border-slate-500",
  mixed: "border-sky-500/35 bg-sky-950/20 text-sky-200 hover:border-sky-400/60",
};

const CELL_LABELS: Record<CellState, string> = {
  untested: "Untested",
  passed: "Last Passed",
  failed: "Last Failed",
  inconclusive: "Inconclusive",
  blocked: "Blocked / Error",
  mixed: "Mixed Outcomes",
};

export function CoverageMatrix({
  workflows,
  experiments,
  runs,
  onSelectRun,
  onStartExperiment,
}: CoverageMatrixProps) {
  const [modeFilter, setModeFilter] = useState<"all" | SandboxMode>("all");
  const [selectedCellKey, setSelectedCellKey] = useState<string | null>(null);

  const strategyList = useMemo<ExperimentName[]>(() => {
    if (experiments.length > 0) return experiments.map((e) => e.name);
    return [
      "baseline_normal",
      "post_commit_response_loss",
      "pre_request_interruption",
      "delayed_response",
      "repeated_submission",
      "refresh_during_operation",
    ];
  }, [experiments]);

  const cellMap = useMemo(() => {
    const map = new Map<string, CellSummary>();
    for (const wf of workflows) {
      for (const exp of strategyList) {
        const matching = runs.filter(
          (r) =>
            r.workflow_id === wf.workflow_id &&
            r.experiment === exp &&
            (modeFilter === "all" || r.sandbox_mode === modeFilter)
        );
        map.set(`${wf.workflow_id}::${exp}`, summarizeCell(matching));
      }
    }
    return map;
  }, [workflows, strategyList, runs, modeFilter]);

  const selectedCell = selectedCellKey
    ? (() => {
        const [wfId, exp] = selectedCellKey.split("::") as [string, ExperimentName];
        const summary = cellMap.get(selectedCellKey);
        return summary ? { wfId, exp, summary } : null;
      })()
    : null;

  return (
    <Card className="space-y-4" data-testid="coverage-matrix">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Experiment Coverage Matrix
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Workflows × Fault Strategies computed strictly from persisted runs.{" "}
            <span className="text-slate-500">
              Note: Single-outcome cells reflect the latest verification state; &ldquo;Mixed Outcomes&rdquo; indicates both passed and failed historical runs under this filter.
            </span>
          </p>
        </div>
        <div
          className="flex items-center rounded-md border border-slate-800 bg-[#090b10] p-0.5 text-xs"
          role="group"
          aria-label="Coverage matrix mode filter"
        >
          {(["all", "vulnerable", "protected"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setModeFilter(m)}
              data-testid={`matrix-filter-${m}`}
              className={`rounded px-2.5 py-1 font-mono text-[11px] capitalize transition-colors ${
                modeFilter === m
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {workflows.length === 0 ? (
        <div className="rounded border border-dashed border-slate-800 bg-[#090b10] p-4 text-xs text-slate-500">
          Connect to the backend to load workflows and build the coverage matrix.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3">Workflow</th>
                {strategyList.map((exp) => (
                  <th key={exp} className="px-2 py-2 font-medium">
                    {exp.replace(/_/g, " ")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {workflows.map((wf) => (
                <tr key={wf.workflow_id}>
                  <td className="py-2.5 pr-3 align-middle">
                    <div className="font-mono text-xs font-semibold text-slate-100">
                      {wf.workflow_id}
                    </div>
                    <div className="text-[11px] text-slate-500">{wf.name}</div>
                  </td>
                  {strategyList.map((exp) => {
                    const key = `${wf.workflow_id}::${exp}`;
                    const summary = cellMap.get(key);
                    const supported =
                      wf.supported_faults.length === 0 || wf.supported_faults.includes(exp);
                    const isSelected = selectedCellKey === key;

                    if (!supported) {
                      return (
                        <td key={exp} className="px-1.5 py-2">
                          <div className="rounded border border-slate-900 bg-[#090b10]/50 px-2 py-2 text-center font-mono text-[10px] text-slate-600">
                            N/A
                          </div>
                        </td>
                      );
                    }

                    const state = summary?.state ?? "untested";
                    return (
                      <td key={exp} className="px-1.5 py-2">
                        <button
                          type="button"
                          onClick={() => setSelectedCellKey(isSelected ? null : key)}
                          data-testid={`matrix-cell-${wf.workflow_id}-${exp}`}
                          className={`w-full rounded border px-2 py-2 text-left transition-colors ${
                            CELL_STYLES[state]
                          } ${isSelected ? "ring-1 ring-sky-400" : ""}`}
                        >
                          <div className="font-mono text-[10px] font-semibold">
                            {CELL_LABELS[state]}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] opacity-80 tabular-nums">
                            {summary && summary.runs.length > 0
                              ? `${summary.runs.length} run${summary.runs.length > 1 ? "s" : ""}`
                              : "0 runs"}
                          </div>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedCell && (
        <div
          className="rounded-md border border-slate-800 bg-[#090b10] p-3 text-xs space-y-2"
          data-testid="matrix-cell-drawer"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-[11px] text-slate-200">
              {selectedCell.wfId} × {selectedCell.exp} ({modeFilter} filter ·{" "}
              {selectedCell.summary.runs.length} persisted run
              {selectedCell.summary.runs.length === 1 ? "" : "s"})
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onStartExperiment(
                    selectedCell.wfId,
                    selectedCell.exp,
                    modeFilter === "protected" ? "protected" : "vulnerable"
                  )
                }
                className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 font-mono text-[11px] text-sky-300 hover:bg-sky-500/20"
              >
                Run in {modeFilter === "protected" ? "Protected" : "Vulnerable"} Mode
              </button>
              <button
                type="button"
                onClick={() => setSelectedCellKey(null)}
                className="text-[11px] text-slate-400 hover:text-slate-200"
              >
                Close
              </button>
            </div>
          </div>

          {selectedCell.summary.runs.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              No historical runs recorded for this combination yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {selectedCell.summary.runs.slice(0, 6).map((r) => (
                <button
                  key={r.run_id}
                  type="button"
                  onClick={() => onSelectRun(r.run_id)}
                  className="flex items-center justify-between rounded border border-slate-800 bg-[#10141c] px-2.5 py-1.5 text-left hover:border-slate-600"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] text-slate-200 truncate">
                      {r.run_id}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {r.sandbox_mode} · count={r.verification?.actual_count ?? "—"}
                    </div>
                  </div>
                  <StatusBadge status={r.verification?.status ?? r.lifecycle_status} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

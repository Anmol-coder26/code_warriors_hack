import { useMemo, useState } from "react";
import type { PageId, RunRecord } from "../types";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";

interface RunHistoryPageProps {
  runs: RunRecord[];
  onSelectRun: (runId: string, destination: PageId) => void;
}

type StatusFilter = "all" | "passed" | "failed" | "inconclusive" | "blocked";

export function RunHistoryPage({ runs, onSelectRun }: RunHistoryPageProps) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return runs.filter((run) => {
      const st = run.verification?.status ?? run.lifecycle_status;
      if (statusFilter !== "all" && st !== statusFilter) return false;
      if (!q) return true;
      return (
        run.run_id.toLowerCase().includes(q) ||
        run.workflow_id.toLowerCase().includes(q) ||
        run.experiment.toLowerCase().includes(q) ||
        (run.logical_operation_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [runs, query, statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
        <input
          type="search"
          placeholder="Search run ID, workflow, experiment, or logical operation ID..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full max-w-md rounded-md border border-slate-700 bg-[#090b10] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
        />
        <div className="flex flex-wrap gap-1.5">
          {(["all", "passed", "failed", "inconclusive", "blocked"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setStatusFilter(f)}
              className={`rounded-md border px-3 py-1.5 font-mono text-[11px] uppercase transition ${
                statusFilter === f
                  ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                  : "border-slate-700 bg-[#090b10] text-slate-400 hover:border-slate-600"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/50 p-10 text-center text-xs text-slate-400">
          {runs.length === 0
            ? "No persisted experiment runs in SQLite yet."
            : "No runs match the current search or status filter."}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0f131c]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#090b10] text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Run ID</th>
                <th className="px-4 py-3">Workflow</th>
                <th className="px-4 py-3">Experiment</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Count</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3">Completed</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((run) => (
                <tr key={run.run_id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-3 font-mono text-slate-200">{run.run_id}</td>
                  <td className="px-4 py-3 font-mono text-slate-300">{run.workflow_id}</td>
                  <td className="px-4 py-3 text-slate-300">{run.experiment}</td>
                  <td className="px-4 py-3">
                    <ModeBadge mode={run.sandbox_mode} />
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={run.verification?.status ?? run.lifecycle_status} />
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-300 tabular-nums">
                    {run.verification
                      ? `${run.verification.actual_count}/${run.verification.expected_max_count}`
                      : "—"}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                    {formatIsoDateTime(run.created_at)}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                    {formatIsoDateTime(run.completed_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectRun(run.run_id, "experiments")}
                        className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500"
                      >
                        Monitor
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectRun(run.run_id, "evidence")}
                        className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500"
                      >
                        Evidence
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectRun(run.run_id, "reports")}
                        className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500"
                      >
                        Report
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

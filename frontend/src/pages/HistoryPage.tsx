import { useMemo, useState } from "react";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";
import { Button } from "../components/ui/Primitives";
import type { ContextTabId } from "../components/workbench/WorkbenchContextPanel";
import type { AgentSession, RunRecord } from "../types";

interface HistoryPageProps {
  runs: RunRecord[];
  sessions: AgentSession[];
  onOpenRun: (runId: string, tab?: ContextTabId) => void;
  onOpenSession: (sessionId: string) => void;
}

type StatusFilter = "all" | "passed" | "failed" | "inconclusive" | "blocked";
const PAGE_SIZE = 25;

export function HistoryPage({
  runs,
  sessions,
  onOpenRun,
  onOpenSession,
}: HistoryPageProps) {
  const [viewKind, setViewKind] = useState<"runs" | "sessions">("runs");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const filteredRuns = useMemo(() => {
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

  const displayedRuns = filteredRuns.slice(0, visibleLimit);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#242832] bg-[#14171d] p-3.5">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="flex rounded border border-[#242832] bg-[#0a0b0e] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewKind("runs")}
              className={`rounded px-2.5 py-1 font-medium ${
                viewKind === "runs" ? "bg-[#1a1e26] text-slate-100" : "text-slate-400"
              }`}
            >
              Experiment Runs ({runs.length})
            </button>
            <button
              type="button"
              onClick={() => setViewKind("sessions")}
              className={`rounded px-2.5 py-1 font-medium ${
                viewKind === "sessions" ? "bg-[#1a1e26] text-slate-100" : "text-slate-400"
              }`}
            >
              Agent Sessions ({sessions.length})
            </button>
          </div>

          {viewKind === "runs" && (
            <input
              type="search"
              placeholder="Filter run ID, workflow, experiment, or logical operation ID..."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleLimit(PAGE_SIZE);
              }}
              className="w-full max-w-sm rounded border border-[#323846] bg-[#0a0b0e] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
            />
          )}
        </div>

        {viewKind === "runs" && (
          <div className="flex flex-wrap gap-1">
            {(["all", "passed", "failed", "inconclusive", "blocked"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setStatusFilter(f);
                  setVisibleLimit(PAGE_SIZE);
                }}
                className={`rounded border px-2.5 py-1 font-mono text-[10px] uppercase transition ${
                  statusFilter === f
                    ? "border-[#5b8def] bg-[#5b8def]/15 text-[#8ab4ff]"
                    : "border-[#242832] bg-[#0a0b0e] text-slate-400 hover:border-[#323846]"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      {viewKind === "sessions" ? (
        sessions.length === 0 ? (
          <div className="rounded border border-dashed border-[#242832] bg-[#14171d]/60 p-10 text-center text-xs text-slate-400">
            No autonomous agent investigation sessions recorded yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {sessions.map((s) => (
              <div
                key={s.session_id}
                className="rounded border border-[#242832] bg-[#14171d] p-4 text-xs space-y-2"
              >
                <div className="flex items-center justify-between gap-2 font-mono">
                  <span className="font-semibold text-slate-100">{s.session_id}</span>
                  <div className="flex items-center gap-1.5">
                    <ModeBadge mode={s.sandbox_mode} />
                    <StatusBadge status={s.status} />
                  </div>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  workflow={s.workflow_id ?? "—"} · planner={s.execution_mode ?? s.planner_mode} ·{" "}
                  {s.steps.length} steps
                </div>
                {s.summary && <p className="text-slate-300 line-clamp-2">{s.summary}</p>}
                <div className="flex items-center justify-between pt-1">
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatIsoDateTime(s.created_at)}
                  </span>
                  <Button variant="primary" onClick={() => onOpenSession(s.session_id)}>
                    Open in Workbench
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredRuns.length === 0 ? (
        <div className="rounded border border-dashed border-[#242832] bg-[#14171d]/60 p-10 text-center text-xs text-slate-400">
          {runs.length === 0
            ? "No persisted experiment runs in SQLite yet."
            : "No runs match the current filter."}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded border border-[#242832] bg-[#14171d]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#242832] bg-[#0a0b0e] font-mono text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5">Run ID</th>
                  <th className="px-3.5 py-2.5">Workflow</th>
                  <th className="px-3.5 py-2.5">Strategy</th>
                  <th className="px-3.5 py-2.5">Mode</th>
                  <th className="px-3.5 py-2.5">Verdict</th>
                  <th className="px-3.5 py-2.5">Count</th>
                  <th className="px-3.5 py-2.5">Recorded</th>
                  <th className="px-3.5 py-2.5 text-right">Open In Workbench</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242832]/80">
                {displayedRuns.map((run) => (
                  <tr key={run.run_id} className="hover:bg-[#1a1e26]/50">
                    <td className="px-3.5 py-2.5 font-mono text-slate-200">{run.run_id}</td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-300">{run.workflow_id}</td>
                    <td className="px-3.5 py-2.5 text-slate-300">{run.experiment}</td>
                    <td className="px-3.5 py-2.5">
                      <ModeBadge mode={run.sandbox_mode} />
                    </td>
                    <td className="px-3.5 py-2.5">
                      <StatusBadge status={run.verification?.status ?? run.lifecycle_status} />
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-300 tabular-nums">
                      {run.verification
                        ? `${run.verification.actual_count}/${run.verification.expected_max_count}`
                        : "—"}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-400">
                      {formatIsoDateTime(run.completed_at ?? run.created_at)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <div className="inline-flex gap-1">
                        <Button onClick={() => onOpenRun(run.run_id, "inspector")}>
                          Inspect
                        </Button>
                        <Button onClick={() => onOpenRun(run.run_id, "evidence")}>
                          Evidence
                        </Button>
                        <Button onClick={() => onOpenRun(run.run_id, "report")}>
                          Report
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {filteredRuns.length > visibleLimit && (
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                Showing {displayedRuns.length} of {filteredRuns.length} runs
              </span>
              <Button onClick={() => setVisibleLimit((v) => v + PAGE_SIZE)}>
                Load {Math.min(PAGE_SIZE, filteredRuns.length - visibleLimit)} More
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

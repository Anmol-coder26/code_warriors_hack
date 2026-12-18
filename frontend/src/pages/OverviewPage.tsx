import type { AgentSession, HealthResponse, PageId, RunRecord, WorkflowConfig } from "../types";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";

interface OverviewPageProps {
  health: HealthResponse | null;
  workflows: WorkflowConfig[];
  runs: RunRecord[];
  sessions: AgentSession[];
  onNavigate: (page: PageId) => void;
  onSelectRun: (runId: string, destination?: PageId) => void;
}

export function OverviewPage({
  health,
  workflows,
  runs,
  sessions,
  onNavigate,
  onSelectRun,
}: OverviewPageProps) {
  const passedCount = runs.filter((r) => r.verification?.status === "passed").length;
  const failedCount = runs.filter((r) => r.verification?.status === "failed").length;
  const inconclusiveCount = runs.filter(
    (r) =>
      r.verification?.status === "inconclusive" ||
      r.verification?.status === "blocked" ||
      r.lifecycle_status === "inconclusive" ||
      r.lifecycle_status === "blocked"
  ).length;

  const latestFindings = runs.filter((r) => r.verification?.status === "failed").slice(0, 4);
  const recentRuns = runs.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Real Metric Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Total Saved Runs
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {runs.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Persisted in SQLite</div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Passed
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {passedCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Invariants preserved</div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Failed (Bugs)
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-red-400 tabular-nums">
            {failedCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Verified violations</div>
        </div>

        <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Inconclusive / Blocked
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-400 tabular-nums">
            {inconclusiveCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Unmet preconditions</div>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Workflows
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-sky-400 tabular-nums">
            {workflows.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Planner: {health?.execution_mode ?? "unknown"}
          </div>
        </div>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/60 p-10 text-center">
          <h2 className="text-base font-semibold text-slate-200">
            No Experiments Executed Yet
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-slate-400">
            FAULTLINE displays only verified runtime metrics. Launch a real Playwright experiment
            or run an autonomous investigation against an authorized workflow to populate findings,
            screenshots, and reports.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate("experiments")}
              className="rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Launch Experiment
            </button>
            <button
              type="button"
              onClick={() => onNavigate("compare")}
              className="rounded-md border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:border-slate-600"
            >
              Compare Vulnerable vs Protected
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Latest Verified Findings */}
          <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 xl:col-span-7">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-100">
                Latest Verified Findings
              </h2>
              <button
                type="button"
                onClick={() => onNavigate("reports")}
                className="text-xs text-sky-400 hover:underline"
              >
                Open Reports
              </button>
            </div>
            {latestFindings.length === 0 ? (
              <p className="mt-4 rounded-md border border-slate-800 bg-[#090b10] p-4 text-xs text-slate-400">
                No invariant violations detected in executed runs so far.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {latestFindings.map((run) => (
                  <button
                    key={run.run_id}
                    type="button"
                    onClick={() => onSelectRun(run.run_id, "reports")}
                    className="w-full rounded-lg border border-red-500/25 bg-[#090b10] p-3.5 text-left transition hover:border-red-500/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-slate-200">{run.run_id}</span>
                        <ModeBadge mode={run.sandbox_mode} />
                      </div>
                      <StatusBadge status={run.verification?.status} />
                    </div>
                    <div className="mt-1.5 text-xs font-medium text-slate-200">
                      {run.workflow_id} / {run.experiment} —{" "}
                      <span className="font-mono text-red-300">
                        actual={run.verification?.actual_count} (max{" "}
                        {run.verification?.expected_max_count})
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-400">
                      {run.verification?.details}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Recent Run Activity & Agent Investigations */}
          <section className="space-y-6 xl:col-span-5">
            <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">Recent Run Activity</h2>
                <button
                  type="button"
                  onClick={() => onNavigate("history")}
                  className="text-xs text-sky-400 hover:underline"
                >
                  View All
                </button>
              </div>
              <div className="mt-3 divide-y divide-slate-800/70">
                {recentRuns.map((run) => (
                  <button
                    key={run.run_id}
                    type="button"
                    onClick={() => onSelectRun(run.run_id, "experiments")}
                    className="flex w-full items-center justify-between gap-2 py-2.5 text-left hover:bg-slate-900/50 px-1 rounded"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs text-slate-200">
                        {run.run_id}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {run.workflow_id} · {run.experiment} ({run.sandbox_mode})
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <StatusBadge status={run.verification?.status ?? run.lifecycle_status} />
                      <span className="font-mono text-[10px] text-slate-500">
                        {formatIsoDateTime(run.created_at)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">
                  Recent Investigations ({sessions.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate("investigations")}
                  className="text-xs text-sky-400 hover:underline"
                >
                  Open Agent
                </button>
              </div>
              {sessions.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  No bounded agent investigations run yet.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {sessions.slice(0, 3).map((s) => (
                    <div
                      key={s.session_id}
                      className="rounded border border-slate-800 bg-[#090b10] p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-slate-200">{s.session_id}</span>
                        <span className="text-slate-400">{s.execution_mode ?? s.planner_mode}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-slate-400">{s.summary ?? s.status}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Available Workflows Strip */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Authorized Target Workflows ({workflows.length})
          </h2>
          <button
            type="button"
            onClick={() => onNavigate("workflows")}
            className="text-xs text-sky-400 hover:underline"
          >
            Inspect Contracts
          </button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          {workflows.map((wf) => (
            <div
              key={wf.workflow_id}
              className="rounded-md border border-slate-800 bg-[#090b10] p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-100">{wf.name}</span>
                <span className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {wf.workflow_id}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">{wf.description}</p>
              <div className="mt-2 font-mono text-[11px] text-slate-500">
                Invariant: {wf.business_invariants[0]?.invariant_id ?? "—"}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

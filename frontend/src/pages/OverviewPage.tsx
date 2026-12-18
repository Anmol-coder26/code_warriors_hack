import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { CoverageMatrix } from "../components/CoverageMatrix";
import { IconBot, IconPlay, IconPresentation, IconReport, IconWorkflow } from "../components/Icons";
import { ModeBadge, StatusBadge, formatIsoDateTime, formatIsoTime } from "../components/StatusBadge";
import { Button, Card, EmptyState } from "../components/ui/Primitives";
import type {
  AgentSession,
  ExperimentName,
  FaultStrategyMetadata,
  HealthResponse,
  PageId,
  RunRecord,
  SandboxMode,
  WorkflowConfig,
  WorkflowEvent,
} from "../types";

interface OverviewPageProps {
  health: HealthResponse | null;
  workflows: WorkflowConfig[];
  experiments?: FaultStrategyMetadata[];
  runs: RunRecord[];
  sessions: AgentSession[];
  onNavigate: (page: PageId) => void;
  onSelectRun: (runId: string, destination?: PageId) => void;
  onStartPreset?: (workflowId: string, experiment: ExperimentName, mode: SandboxMode) => void;
}

export function OverviewPage({
  health,
  workflows,
  experiments = [],
  runs,
  sessions,
  onNavigate,
  onSelectRun,
  onStartPreset,
}: OverviewPageProps) {
  const [latestEvents, setLatestEvents] = useState<WorkflowEvent[]>([]);

  const latestRunId = runs[0]?.run_id ?? null;
  useEffect(() => {
    if (!latestRunId) {
      setLatestEvents([]);
      return;
    }
    let cancelled = false;
    void api
      .getRunEvents(latestRunId)
      .then((evts) => {
        if (!cancelled) setLatestEvents(evts.slice(-6).reverse());
      })
      .catch(() => {
        if (!cancelled) setLatestEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [latestRunId]);

  const stats = useMemo(() => {
    const passed = runs.filter((r) => r.verification?.status === "passed").length;
    const failed = runs.filter((r) => r.verification?.status === "failed").length;
    const inconclusive = runs.filter(
      (r) =>
        r.verification?.status === "inconclusive" || r.lifecycle_status === "inconclusive"
    ).length;
    const blocked = runs.filter(
      (r) =>
        r.verification?.status === "blocked" ||
        r.lifecycle_status === "blocked" ||
        r.lifecycle_status === "error"
    ).length;

    const byWorkflow = workflows.map((wf) => {
      const wfRuns = runs.filter((r) => r.workflow_id === wf.workflow_id);
      return {
        workflow_id: wf.workflow_id,
        name: wf.name,
        total: wfRuns.length,
        passed: wfRuns.filter((r) => r.verification?.status === "passed").length,
        failed: wfRuns.filter((r) => r.verification?.status === "failed").length,
      };
    });

    const expCounts = new Map<string, { total: number; failed: number }>();
    for (const r of runs) {
      const prev = expCounts.get(r.experiment) ?? { total: 0, failed: 0 };
      expCounts.set(r.experiment, {
        total: prev.total + 1,
        failed: prev.failed + (r.verification?.status === "failed" ? 1 : 0),
      });
    }

    return {
      passed,
      failed,
      inconclusive,
      blocked,
      byWorkflow,
      byExperiment: Array.from(expCounts.entries()),
    };
  }, [runs, workflows]);

  const total = runs.length;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const latestFindings = runs.filter((r) => r.verification?.status === "failed").slice(0, 4);

  return (
    <div className="space-y-6">
      {/* Quick Actions Strip */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Quick Actions
            </h2>
            <p className="text-[11px] text-slate-500">
              Jump directly into fault execution, workflow inspection, or live judging walkthrough.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => onNavigate("experiments")}>
              <IconPlay className="h-3.5 w-3.5" />
              <span>Run Experiment</span>
            </Button>
            <Button variant="secondary" onClick={() => onNavigate("investigations")}>
              <IconBot className="h-3.5 w-3.5" />
              <span>New Investigation</span>
            </Button>
            <Button variant="secondary" onClick={() => onNavigate("workflows")}>
              <IconWorkflow className="h-3.5 w-3.5" />
              <span>Explore Workflows</span>
            </Button>
            <Button variant="secondary" onClick={() => onNavigate("reports")}>
              <IconReport className="h-3.5 w-3.5" />
              <span>View Reports</span>
            </Button>
            <Button variant="secondary" onClick={() => onNavigate("demo")}>
              <IconPresentation className="h-3.5 w-3.5" />
              <span>3-Min Demo Guide</span>
            </Button>
          </div>
        </div>
      </Card>

      {/* Real Metric Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Saved Runs / Sessions
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {runs.length} <span className="text-sm text-slate-500">/ {sessions.length}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">SQLite persisted</div>
        </Card>

        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Successful Verifications
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {stats.passed}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Invariants preserved</div>
        </Card>

        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Failed Verifications
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-red-400 tabular-nums">
            {stats.failed}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Confirmed bug reproductions</div>
        </Card>

        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Inconclusive / Blocked
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-amber-400 tabular-nums">
            {stats.inconclusive + stats.blocked}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Unmet preconditions or blocked</div>
        </Card>

        <Card className="col-span-2 p-4 lg:col-span-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            Backend Health
          </div>
          <div className="mt-2 font-mono text-lg font-semibold text-sky-400">
            {health?.status === "ok" ? "ONLINE" : "OFFLINE"}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {workflows.length} workflows · {health?.execution_mode ?? "unknown"}
          </div>
        </Card>
      </div>

      {runs.length === 0 ? (
        <EmptyState
          title="No Experiments Executed Yet"
          description="FAULTLINE renders only verified runtime data from executed Playwright runs. Launch an experiment or open the 3-Minute Demo Guide to collect real observations."
          action={
            <>
              <Button variant="primary" onClick={() => onNavigate("experiments")}>
                Run Real Experiment
              </Button>
              <Button variant="secondary" onClick={() => onNavigate("demo")}>
                Open 3-Min Demo Guide
              </Button>
            </>
          }
        />
      ) : (
        <>
          {/* Real Data Visualizations */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Execution Outcome Distribution */}
            <Card>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Execution Outcome Distribution
              </h2>
              <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-slate-900">
                {stats.passed > 0 && (
                  <div
                    style={{ width: `${pct(stats.passed)}%` }}
                    className="bg-emerald-500"
                    title={`Passed: ${stats.passed}`}
                  />
                )}
                {stats.failed > 0 && (
                  <div
                    style={{ width: `${pct(stats.failed)}%` }}
                    className="bg-red-500"
                    title={`Failed: ${stats.failed}`}
                  />
                )}
                {stats.inconclusive > 0 && (
                  <div
                    style={{ width: `${pct(stats.inconclusive)}%` }}
                    className="bg-amber-500"
                    title={`Inconclusive: ${stats.inconclusive}`}
                  />
                )}
                {stats.blocked > 0 && (
                  <div
                    style={{ width: `${pct(stats.blocked)}%` }}
                    className="bg-slate-500"
                    title={`Blocked: ${stats.blocked}`}
                  />
                )}
              </div>
              <div className="mt-4 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-emerald-300">Passed</span>
                  <span className="font-mono tabular-nums">
                    {stats.passed} ({pct(stats.passed)}%)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-red-300">Failed (Violations)</span>
                  <span className="font-mono tabular-nums">
                    {stats.failed} ({pct(stats.failed)}%)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-amber-300">Inconclusive</span>
                  <span className="font-mono tabular-nums">
                    {stats.inconclusive} ({pct(stats.inconclusive)}%)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Blocked / Error</span>
                  <span className="font-mono tabular-nums">
                    {stats.blocked} ({pct(stats.blocked)}%)
                  </span>
                </div>
              </div>
            </Card>

            {/* Workflow Activity */}
            <Card>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Workflow Activity
              </h2>
              <div className="mt-4 space-y-3">
                {stats.byWorkflow.map((wf) => (
                  <div key={wf.workflow_id} className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="font-mono text-slate-200">{wf.workflow_id}</span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {wf.total} runs ({wf.failed} failed)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded bg-slate-900">
                      <div
                        style={{ width: `${pct(wf.total)}%` }}
                        className="h-full bg-sky-500"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            {/* Strategy Coverage */}
            <Card>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Experiment Strategy History
              </h2>
              <div className="mt-4 space-y-2 text-xs">
                {stats.byExperiment.map(([name, counts]) => (
                  <div
                    key={name}
                    className="flex items-center justify-between rounded border border-slate-800 bg-[#090b10] px-2.5 py-1.5"
                  >
                    <span className="truncate font-mono text-[11px] text-slate-300">{name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                      {counts.total} ({counts.failed} fail)
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <CoverageMatrix
            workflows={workflows}
            experiments={experiments}
            runs={runs}
            onSelectRun={(runId) => onSelectRun(runId, "experiments")}
            onStartExperiment={(wfId, exp, mode) => {
              if (onStartPreset) {
                onStartPreset(wfId, exp, mode);
              } else {
                onNavigate("experiments");
              }
            }}
          />

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Latest Verified Findings */}
            <Card className="xl:col-span-6">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">
                  Recent Verified Findings
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate("reports")}
                  className="text-xs text-sky-400 hover:underline"
                >
                  All Reports
                </button>
              </div>
              {latestFindings.length === 0 ? (
                <p className="mt-4 rounded-md border border-slate-800 bg-[#090b10] p-4 text-xs text-slate-400">
                  No invariant violations detected in executed runs.
                </p>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {latestFindings.map((run) => (
                    <button
                      key={run.run_id}
                      type="button"
                      onClick={() => onSelectRun(run.run_id, "reports")}
                      className="w-full rounded-lg border border-red-500/25 bg-[#090b10] p-3 text-left transition hover:border-red-500/50"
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
            </Card>

            {/* Recent Executions + Latest Events */}
            <div className="space-y-6 xl:col-span-6">
              <Card>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-100">Recent Executions</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate("history")}
                    className="text-xs text-sky-400 hover:underline"
                  >
                    Run History
                  </button>
                </div>
                <div className="mt-3 divide-y divide-slate-800/70">
                  {runs.slice(0, 5).map((run) => (
                    <button
                      key={run.run_id}
                      type="button"
                      onClick={() => onSelectRun(run.run_id, "experiments")}
                      className="flex w-full items-center justify-between gap-2 rounded px-1 py-2 text-left hover:bg-slate-900/50"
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
              </Card>

              <Card>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Latest Investigation Events ({latestRunId ?? "—"})
                  </h2>
                </div>
                {latestEvents.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">No recent events.</p>
                ) : (
                  <div className="mt-3 space-y-1.5">
                    {latestEvents.map((ev) => (
                      <div
                        key={ev.event_id}
                        className="rounded border border-slate-800 bg-[#090b10] px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex justify-between font-mono text-slate-400">
                          <span className="text-sky-300">
                            [{ev.phase}] {ev.event_type}
                          </span>
                          <span>{formatIsoTime(ev.timestamp)}</span>
                        </div>
                        <p className="mt-0.5 truncate text-slate-300">{ev.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

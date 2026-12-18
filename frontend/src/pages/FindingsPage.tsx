import { useMemo, useState } from "react";
import { CoverageMatrix } from "../components/CoverageMatrix";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";
import { Button, Card, EmptyState } from "../components/ui/Primitives";
import type { ContextTabId } from "../components/workbench/WorkbenchContextPanel";
import type {
  ExperimentName,
  FaultStrategyMetadata,
  RunRecord,
  SandboxMode,
  WorkflowConfig,
} from "../types";

interface FindingsPageProps {
  workflows: WorkflowConfig[];
  experiments: FaultStrategyMetadata[];
  runs: RunRecord[];
  onOpenRun: (runId: string, tab?: ContextTabId) => void;
  onStartExperiment: (workflowId: string, experiment: ExperimentName, mode: SandboxMode) => void;
}

export function FindingsPage({
  workflows,
  experiments,
  runs,
  onOpenRun,
  onStartExperiment,
}: FindingsPageProps) {
  const [groupBy, setGroupBy] = useState<"workflow" | "strategy" | "invariant">("workflow");
  const [modeFilter, setModeFilter] = useState<"all" | SandboxMode>("all");

  const counts = useMemo(() => {
    let passed = 0;
    let failed = 0;
    let inconclusive = 0;
    let blocked = 0;
    for (const r of runs) {
      const st = r.verification?.status ?? r.lifecycle_status;
      if (st === "passed") passed += 1;
      else if (st === "failed") failed += 1;
      else if (st === "blocked" || st === "error") blocked += 1;
      else inconclusive += 1;
    }
    return { total: runs.length, passed, failed, inconclusive, blocked };
  }, [runs]);

  const violations = useMemo(
    () =>
      runs.filter(
        (r) =>
          r.verification?.status === "failed" &&
          (modeFilter === "all" || r.sandbox_mode === modeFilter)
      ),
    [runs, modeFilter]
  );

  const groupedViolations = useMemo(() => {
    const map = new Map<string, RunRecord[]>();
    for (const r of violations) {
      const key =
        groupBy === "workflow"
          ? r.workflow_id
          : groupBy === "strategy"
            ? r.experiment
            : r.verification?.invariant ?? "unknown_invariant";
      const list = map.get(key) ?? [];
      list.push(r);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [violations, groupBy]);

  if (runs.length === 0) {
    return (
      <div className="space-y-4">
        <EmptyState
          title="No Verified Findings Yet"
          description="Executed investigations will populate the workflow coverage matrix and verified invariant violations here automatically."
          action={
            <Button
              variant="primary"
              onClick={() =>
                onStartExperiment(
                  workflows[0]?.workflow_id ?? "ordering_sandbox",
                  "post_commit_response_loss",
                  "vulnerable"
                )
              }
            >
              Start First Investigation
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Observed Counts (Only real SQLite counts) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { label: "Persisted Runs", value: counts.total, tone: "text-slate-100" },
          { label: "Invariant Preserved", value: counts.passed, tone: "text-emerald-400" },
          { label: "Invariant Violated", value: counts.failed, tone: "text-red-400" },
          { label: "Inconclusive", value: counts.inconclusive, tone: "text-amber-300" },
          { label: "Blocked / Error", value: counts.blocked, tone: "text-slate-400" },
        ].map((item) => (
          <Card key={item.label} className="p-3">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
              {item.label}
            </div>
            <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${item.tone}`}>
              {item.value}
            </div>
          </Card>
        ))}
      </div>

      {/* Coverage Matrix */}
      <CoverageMatrix
        workflows={workflows}
        experiments={experiments}
        runs={runs}
        onSelectRun={(runId) => onOpenRun(runId, "inspector")}
        onStartExperiment={onStartExperiment}
      />

      {/* Verified Invariant Violations */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Verified Invariant Violations ({violations.length})
            </h2>
            <p className="text-[11px] text-slate-400">
              Click any finding to open its causal sequence, persisted SQLite rows, and report in
              the Investigation Workbench.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Group findings by"
              value={groupBy}
              onChange={(e) =>
                setGroupBy(e.target.value as "workflow" | "strategy" | "invariant")
              }
              className="rounded border border-[#323846] bg-[#0a0b0e] px-2 py-1 font-mono text-[11px] text-slate-200"
            >
              <option value="workflow">Group: Workflow</option>
              <option value="strategy">Group: Strategy</option>
              <option value="invariant">Group: Invariant</option>
            </select>
            <select
              aria-label="Filter findings mode"
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value as "all" | SandboxMode)}
              className="rounded border border-[#323846] bg-[#0a0b0e] px-2 py-1 font-mono text-[11px] text-slate-200"
            >
              <option value="all">All modes</option>
              <option value="vulnerable">vulnerable</option>
              <option value="protected">protected</option>
            </select>
          </div>
        </div>

        {violations.length === 0 ? (
          <div className="rounded border border-[#242832] bg-[#0a0b0e] p-4 text-xs text-slate-400">
            No invariant violations match this filter.
          </div>
        ) : (
          <div className="space-y-4">
            {groupedViolations.map(([groupName, groupRuns]) => (
              <div key={groupName} className="space-y-2">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#8ab4ff]">
                  {groupName} ({groupRuns.length})
                </div>
                <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                  {groupRuns.map((run) => (
                    <div
                      key={run.run_id}
                      className="rounded border border-red-500/30 bg-[#0a0b0e] p-3 text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-mono">
                          <span className="font-semibold text-slate-100">{run.run_id}</span>
                          <ModeBadge mode={run.sandbox_mode} />
                        </div>
                        <StatusBadge status={run.verification?.status} />
                      </div>
                      <div className="font-mono text-[11px] text-slate-300">
                        {run.workflow_id} · {run.experiment} · observed{" "}
                        <strong className="text-red-400">
                          {run.verification?.actual_count}
                        </strong>{" "}
                        (expected max {run.verification?.expected_max_count})
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-2">
                        {run.verification?.details}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#242832]/70">
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatIsoDateTime(run.completed_at ?? run.created_at)}
                        </span>
                        <div className="flex gap-1.5">
                          <Button onClick={() => onOpenRun(run.run_id, "evidence")}>
                            Evidence
                          </Button>
                          <Button onClick={() => onOpenRun(run.run_id, "repro")}>
                            Reproduce
                          </Button>
                          <Button
                            variant="primary"
                            onClick={() => onOpenRun(run.run_id, "report")}
                          >
                            Open Finding
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

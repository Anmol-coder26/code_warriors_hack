import { useEffect, useMemo, useState } from "react";
import { api, reportDownloadUrl } from "../api";
import { IconDownload } from "../components/Icons";
import { ModeBadge, StatusBadge, formatIsoDateTime } from "../components/StatusBadge";
import { Button, Card, EmptyState, JsonViewer } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
import type { BugReport, RunRecord } from "../types";

interface ReportsPageProps {
  runs: RunRecord[];
  selectedRunId: string | null;
  onSelectRunId: (runId: string) => void;
}

type GroupKey = "none" | "workflow" | "experiment" | "mode" | "invariant";

export function ReportsPage({ runs, selectedRunId, onSelectRunId }: ReportsPageProps) {
  const { pushToast } = useToast();
  const [viewMode, setViewMode] = useState<"structured" | "markdown" | "json">("structured");
  const [groupBy, setGroupBy] = useState<GroupKey>("workflow");
  const [modeFilter, setModeFilter] = useState<"all" | "vulnerable" | "protected">("all");
  const [report, setReport] = useState<BugReport | null>(null);
  const [markdown, setMarkdown] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reportableRuns = useMemo(
    () =>
      runs.filter(
        (r) =>
          (r.lifecycle_status === "completed" || r.lifecycle_status === "inconclusive") &&
          (modeFilter === "all" || r.sandbox_mode === modeFilter)
      ),
    [runs, modeFilter]
  );

  const groupedRuns = useMemo(() => {
    const groups = new Map<string, RunRecord[]>();
    for (const r of reportableRuns) {
      let key = "All Reports";
      if (groupBy === "workflow") key = r.workflow_id;
      else if (groupBy === "experiment") key = r.experiment;
      else if (groupBy === "mode") key = r.sandbox_mode;
      else if (groupBy === "invariant") {
        key = r.verification?.invariant ?? "unverified";
      }
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);
    }
    return Array.from(groups.entries());
  }, [reportableRuns, groupBy]);

  const effectiveRunId = selectedRunId ?? reportableRuns[0]?.run_id ?? null;

  useEffect(() => {
    if (!effectiveRunId) {
      setReport(null);
      setMarkdown("");
      return;
    }
    let cancelled = false;
    setErrorMsg(null);
    void Promise.all([api.getRunReport(effectiveRunId), api.getRunReportMarkdown(effectiveRunId)])
      .then(([rep, md]) => {
        if (cancelled) return;
        setReport(rep);
        setMarkdown(md);
      })
      .catch((err) => {
        if (cancelled) return;
        setReport(null);
        setMarkdown("");
        setErrorMsg(err instanceof Error ? err.message : "Report unavailable for this run");
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveRunId]);

  const handleCopyMarkdown = async () => {
    if (!markdown) return;
    try {
      await navigator.clipboard.writeText(markdown);
      pushToast("Copied Markdown report to clipboard", "success");
    } catch {
      pushToast("Clipboard access unavailable", "warning");
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="lg:col-span-4">
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Findings & Reports ({reportableRuns.length})
            </h2>
            <div className="flex gap-1.5">
              <select
                aria-label="Group reports by"
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupKey)}
                className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-[10px] text-slate-200"
              >
                <option value="workflow">Group: Workflow</option>
                <option value="experiment">Group: Strategy</option>
                <option value="invariant">Group: Invariant</option>
                <option value="mode">Group: Mode</option>
                <option value="none">Flat List</option>
              </select>
              <select
                aria-label="Filter reports by mode"
                value={modeFilter}
                onChange={(e) =>
                  setModeFilter(e.target.value as "all" | "vulnerable" | "protected")
                }
                className="rounded border border-slate-700 bg-[#090b10] px-2 py-1 font-mono text-[10px] text-slate-200"
              >
                <option value="all">All modes</option>
                <option value="vulnerable">vulnerable</option>
                <option value="protected">protected</option>
              </select>
            </div>
          </div>
          {reportableRuns.length === 0 ? (
            <p className="text-xs text-slate-500">
              Complete an experiment run to generate an evidence-backed report.
            </p>
          ) : (
            <div className="max-h-[540px] space-y-3 overflow-y-auto pr-1">
              {groupedRuns.map(([groupLabel, groupItems]) => (
                <div key={groupLabel} className="space-y-1.5">
                  {groupBy !== "none" && (
                    <div className="font-mono text-[10px] uppercase tracking-wider text-sky-400">
                      {groupLabel} ({groupItems.length})
                    </div>
                  )}
                  {groupItems.map((r) => (
                    <button
                      key={r.run_id}
                      type="button"
                      onClick={() => onSelectRunId(r.run_id)}
                      className={`w-full rounded border p-2.5 text-left text-xs ${
                        effectiveRunId === r.run_id
                          ? "border-sky-500/60 bg-slate-900"
                          : "border-slate-800 bg-[#090b10] hover:border-slate-700"
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-slate-200">{r.run_id}</span>
                        <StatusBadge status={r.verification?.status} />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          {r.workflow_id} · {r.experiment}
                        </span>
                        <ModeBadge mode={r.sandbox_mode} />
                      </div>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="lg:col-span-8">
        {errorMsg ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-5 text-xs text-amber-200">
            {errorMsg}
          </div>
        ) : !report ? (
          <EmptyState
            title="No Report Selected"
            description="Select a completed run on the left to inspect its structured bug report or export JSON / Markdown."
          />
        ) : (
          <Card className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-100">
                    {report.workflow_id} / {report.experiment}
                  </h2>
                  <ModeBadge mode={report.sandbox_mode} />
                  <StatusBadge status={report.verification_result.status} />
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  Report {report.report_id} · Run {report.run_id} · Generated{" "}
                  {formatIsoDateTime(report.generated_at)}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <a
                  href={reportDownloadUrl(report.run_id, "json")}
                  download={`faultline-${report.run_id}.json`}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  <IconDownload className="h-3.5 w-3.5" />
                  <span>JSON</span>
                </a>
                <a
                  href={reportDownloadUrl(report.run_id, "markdown")}
                  download={`faultline-${report.run_id}.md`}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  <IconDownload className="h-3.5 w-3.5" />
                  <span>Markdown</span>
                </a>
                <Button variant="secondary" onClick={() => void handleCopyMarkdown()}>
                  Copy MD
                </Button>
              </div>
            </div>

            <div className="flex gap-1.5 border-b border-slate-800 pb-3">
              {(["structured", "markdown", "json"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`rounded px-3 py-1 font-mono text-xs uppercase ${
                    viewMode === m
                      ? "bg-slate-800 text-sky-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {viewMode === "json" ? (
              <JsonViewer
                data={report}
                filename={`faultline-${report.run_id}-report.json`}
                maxHeightClass="max-h-[540px]"
              />
            ) : viewMode === "markdown" ? (
              <pre className="max-h-[540px] overflow-auto whitespace-pre-wrap rounded border border-slate-800 bg-[#090b10] p-4 font-mono text-xs text-slate-200">
                {markdown}
              </pre>
            ) : (
              <div className="space-y-4 text-xs">
                {/* VERIFIED FACT */}
                <div
                  className={`rounded-lg border p-4 ${
                    report.bug_reproduced
                      ? "border-red-500/40 bg-red-950/20"
                      : "border-emerald-500/40 bg-emerald-950/20"
                  }`}
                >
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-200">
                    VERIFIED FACT
                  </div>
                  <p className="mt-1.5 text-sm text-slate-100">
                    {report.verified_finding || report.summary}
                  </p>
                  {report.classification && (
                    <div className="mt-2 space-y-1 font-mono text-[11px] text-slate-300">
                      <div>
                        Severity: {report.classification.severity.toUpperCase()} | Categories:{" "}
                        {report.classification.categories.join(", ") || "none"} | Affected
                        Operation: {report.classification.affected_operation ?? "—"}
                      </div>
                      <div className="text-slate-400">
                        {report.classification.severity_rationale}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded border border-slate-800 bg-[#090b10] p-3.5">
                    <div className="text-[11px] font-semibold uppercase text-slate-500">
                      Expected Behaviour & Invariant
                    </div>
                    <p className="mt-1.5 text-slate-300">{report.expected_behaviour}</p>
                    <div className="mt-2 font-mono text-[11px] text-sky-300">
                      {report.business_invariant}
                    </div>
                  </div>
                  <div className="rounded border border-slate-800 bg-[#090b10] p-3.5">
                    <div className="text-[11px] font-semibold uppercase text-slate-500">
                      Observed Behaviour & Timestamps
                    </div>
                    <p className="mt-1.5 text-slate-300">{report.observed_behaviour}</p>
                    <div className="mt-2 font-mono text-[10px] text-slate-500">
                      Started: {formatIsoDateTime(report.timestamps.started_at)} | Completed:{" "}
                      {formatIsoDateTime(report.timestamps.completed_at)}
                    </div>
                  </div>
                </div>

                <div className="rounded border border-slate-800 bg-[#090b10] p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">
                    Reproduction Steps & Evidence References ({report.screenshot_references.length}{" "}
                    screenshots)
                  </div>
                  <ol className="mt-2 space-y-1 text-slate-300">
                    {report.reproduction_steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </div>

                {/* EVIDENCE-SUPPORTED INTERPRETATION */}
                <div className="rounded border border-sky-500/30 bg-sky-950/15 p-3.5 space-y-1">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-sky-300">
                    EVIDENCE-SUPPORTED INTERPRETATION
                  </div>
                  <p className="text-slate-300">
                    {report.bug_reproduced
                      ? `Based on verified SQLite state (${report.verification_result.actual_count} persisted vs expected max ${report.verification_result.expected_max_count}) under "${report.experiment}" fault injection, retrying logical operation "${report.classification?.affected_operation ?? "unknown"}" mutated backend state multiple times instead of deduplicating by operation ID.`
                      : `Observed SQLite count (${report.verification_result.actual_count}) stayed within invariant bound (${report.verification_result.expected_max_count}) under "${report.experiment}".`}
                  </p>
                </div>

                {/* UNVERIFIED HYPOTHESIS */}
                <div className="rounded border border-amber-500/30 bg-amber-950/15 p-3.5 space-y-1">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    UNVERIFIED HYPOTHESIS (Requires Developer Review · mode: {report.ai_mode})
                  </div>
                  <p className="text-slate-300">
                    {report.potential_explanation ??
                      "No unverified model hypothesis attached to this deterministic report."}
                  </p>
                </div>

                {/* SUGGESTED REMEDIATION */}
                <div className="rounded border border-slate-800 bg-[#090b10] p-3.5">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-sky-300">
                    SUGGESTED REMEDIATION (Advisory Only)
                  </div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-slate-300">
                    {report.suggested_remediation.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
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

export function ReportsPage({ runs, selectedRunId, onSelectRunId }: ReportsPageProps) {
  const { pushToast } = useToast();
  const [viewMode, setViewMode] = useState<"structured" | "markdown" | "json">("structured");
  const [report, setReport] = useState<BugReport | null>(null);
  const [markdown, setMarkdown] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reportableRuns = runs.filter(
    (r) => r.lifecycle_status === "completed" || r.lifecycle_status === "inconclusive"
  );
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
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Generated Run Reports ({reportableRuns.length})
          </h2>
          {reportableRuns.length === 0 ? (
            <p className="text-xs text-slate-500">
              Complete an experiment run to generate an evidence-backed report.
            </p>
          ) : (
            <div className="max-h-[520px] space-y-1.5 overflow-y-auto pr-1">
              {reportableRuns.map((r) => (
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

                {/* POTENTIAL EXPLANATION */}
                <div className="rounded border border-amber-500/30 bg-amber-950/15 p-3.5">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    POTENTIAL EXPLANATION (Not Independently Verified Fact · {report.ai_mode})
                  </div>
                  <p className="mt-1.5 text-slate-300">
                    {report.potential_explanation ??
                      "No separate speculative explanation generated for this run."}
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

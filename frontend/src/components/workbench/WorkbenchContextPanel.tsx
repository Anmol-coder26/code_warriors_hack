import { useState } from "react";
import { evidenceFileUrl, reportDownloadUrl } from "../../api";
import { extractDynamicRecordId, extractRecordsFromOraclePayload } from "../../lib/eventTranslator";
import type { CausalNode } from "../FaultCausalityGraph";
import { InvariantInspector } from "../InvariantInspector";
import { ModeBadge, StatusBadge, formatIsoDateTime, formatIsoTime } from "../StatusBadge";
import { Button, JsonViewer, Modal } from "../ui/Primitives";
import { useToast } from "../ui/Toast";
import type {
  BugReport,
  EvidenceItem,
  ReproducibilityResult,
  RunRecord,
  WorkflowConfig,
  WorkflowEvent,
} from "../../types";

export type ContextTabId = "inspector" | "evidence" | "repro" | "report";

interface WorkbenchContextPanelProps {
  activeRun: RunRecord | null;
  runWorkflow: WorkflowConfig | null;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  selectedNode: CausalNode | null;
  selectedEvent: WorkflowEvent | null;
  oracleRecords: Record<string, unknown>[];
  oracleArtifactStatus: "ok" | "missing" | "error";
  oracleError: string | null;
  activeTab: ContextTabId;
  onChangeTab: (tab: ContextTabId) => void;
  // Lazy evidence payloads
  evidencePayloads: Record<string, unknown>;
  evidenceErrors: Record<string, string>;
  onLoadEvidencePayload: (item: EvidenceItem) => void;
  // Repro & Comparison
  repeatCount: number;
  onChangeRepeatCount: (n: number) => void;
  compareProtectedOnRepeat: boolean;
  onChangeCompareProtectedOnRepeat: (b: boolean) => void;
  isRepeating: boolean;
  onRunRepeat: () => void;
  reproResult: ReproducibilityResult | null;
  equivalentProtRun: RunRecord | null;
  equivalentProtRecords: Record<string, unknown>[];
  isRunningProtCompare: boolean;
  onRunEquivalentProtected: () => void;
  onSelectRunId: (runId: string) => void;
  // Report
  report: BugReport | null;
  reportMarkdown: string;
  reportError: string | null;
  isRecordedOffline?: boolean;
}

export function WorkbenchContextPanel({
  activeRun,
  runWorkflow,
  events,
  evidence,
  selectedNode,
  selectedEvent,
  oracleRecords,
  oracleArtifactStatus,
  oracleError,
  activeTab,
  onChangeTab,
  evidencePayloads,
  evidenceErrors,
  onLoadEvidencePayload,
  repeatCount,
  onChangeRepeatCount,
  compareProtectedOnRepeat,
  onChangeCompareProtectedOnRepeat,
  isRepeating,
  onRunRepeat,
  reproResult,
  equivalentProtRun,
  equivalentProtRecords,
  isRunningProtCompare,
  onRunEquivalentProtected,
  onSelectRunId,
  report,
  reportMarkdown,
  reportError,
  isRecordedOffline = false,
}: WorkbenchContextPanelProps) {
  const { pushToast } = useToast();
  const [lightboxShot, setLightboxShot] = useState<EvidenceItem | null>(null);
  const [zoomScale, setZoomScale] = useState<1 | 1.5 | 2>(1);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [reportFormatView, setReportFormatView] = useState<"structured" | "markdown" | "json">(
    "structured"
  );

  if (!activeRun) {
    return (
      <div className="rounded border border-[#242832] bg-[#14171d] p-5 text-xs text-slate-400">
        <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          Context Inspector
        </div>
        <p className="mt-2 leading-relaxed">
          Select a causal stage, execution event, or completed run to inspect its database oracle
          records, captured screenshots, network faults, repeatability attempts, and generated
          reports.
        </p>
      </div>
    );
  }

  const screenshots = evidence.filter((e) => e.kind === "screenshot");
  const jsonArtifacts = evidence.filter((e) => e.kind !== "screenshot");
  const networkLogItem = evidence.find((e) => e.kind === "network_log");
  const loadedNetworkPayload = networkLogItem ? evidencePayloads[networkLogItem.evidence_id] : null;
  const networkEvents: Record<string, unknown>[] =
    loadedNetworkPayload &&
    typeof loadedNetworkPayload === "object" &&
    Array.isArray((loadedNetworkPayload as { events?: unknown[] }).events)
      ? ((loadedNetworkPayload as { events: Record<string, unknown>[] }).events ?? [])
      : [];

  const handleCopyMarkdown = async () => {
    if (!reportMarkdown) return;
    try {
      await navigator.clipboard.writeText(reportMarkdown);
      pushToast("Copied Markdown report", "success");
    } catch {
      pushToast("Clipboard access unavailable", "warning");
    }
  };

  return (
    <div
      className="rounded border border-[#242832] bg-[#14171d] flex flex-col"
      data-testid="workbench-context-panel"
    >
      {/* Context Panel Tabs */}
      <div className="flex border-b border-[#242832] px-2 pt-2 gap-1 overflow-x-auto" role="tablist">
        {(
          [
            { id: "inspector", label: "Inspector" },
            { id: "evidence", label: `Evidence (${evidence.length})` },
            { id: "repro", label: "Reproduce & Compare" },
            { id: "report", label: "Report" },
          ] as { id: ContextTabId; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => onChangeTab(tab.id)}
            data-testid={`context-tab-${tab.id}`}
            className={`whitespace-nowrap rounded-t px-2.5 py-2 text-[11px] font-medium transition border-b-2 ${
              activeTab === tab.id
                ? "border-[#5b8def] text-slate-100 bg-[#1a1e26]/70"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="p-4 space-y-4">
        {/* TAB 1: INSPECTOR */}
        {activeTab === "inspector" && (
          <div className="space-y-4">
            {/* Selected Stage / Event Detail */}
            {(selectedEvent || selectedNode) && (
              <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#8ab4ff]">
                    {selectedEvent
                      ? `Event: ${selectedEvent.event_type}`
                      : `Stage: ${selectedNode?.title}`}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatIsoTime(selectedEvent?.timestamp ?? selectedNode?.timestamp)}
                  </span>
                </div>
                <p className="text-slate-300">
                  {selectedEvent?.message ?? selectedNode?.summary}
                </p>
                <div className="font-mono text-[10px] text-slate-500">
                  Run: {activeRun.run_id} · Strategy: {activeRun.experiment}
                </div>
                {((selectedEvent && Object.keys(selectedEvent.data).length > 0) ||
                  (selectedNode?.event && Object.keys(selectedNode.event.data).length > 0)) && (
                  <pre className="max-h-40 overflow-auto rounded border border-[#242832] bg-[#14171d] p-2 font-mono text-[10px] text-slate-300">
                    {JSON.stringify(
                      selectedEvent?.data ?? selectedNode?.event?.data ?? {},
                      null,
                      2
                    )}
                  </pre>
                )}
              </div>
            )}

            <InvariantInspector
              run={activeRun}
              workflow={runWorkflow}
              events={events}
              evidence={evidence}
              oracleRecords={oracleRecords}
              oracleArtifactStatus={oracleArtifactStatus}
              oracleError={oracleError}
            />
          </div>
        )}

        {/* TAB 2: EVIDENCE */}
        {activeTab === "evidence" && (
          <div className="space-y-4">
            {isRecordedOffline && (
              <div className="rounded border border-amber-500/40 bg-amber-950/20 p-2.5 text-[11px] text-amber-200">
                Historical offline snapshot: live binary screenshot downloads require an active
                backend connection.
              </div>
            )}

            {/* Database Persisted Records (Dynamic generic columns) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono uppercase tracking-wider text-slate-400">
                  Database Observations ({oracleRecords.length})
                </span>
                {oracleArtifactStatus !== "ok" && (
                  <span className="font-mono text-amber-300">
                    Oracle artifact {oracleArtifactStatus}
                  </span>
                )}
              </div>
              {oracleError && (
                <div
                  className="rounded border border-amber-500/40 bg-amber-950/20 p-2 text-[11px] text-amber-200"
                  data-testid="evidence-oracle-error"
                >
                  {oracleError}
                </div>
              )}
              {oracleRecords.length > 0 ? (
                <div className="overflow-x-auto rounded border border-[#242832] bg-[#0a0b0e]">
                  <table className="w-full text-left font-mono text-[10px]">
                    <thead className="border-b border-[#242832] text-slate-500">
                      <tr>
                        {Object.keys(oracleRecords[0]).map((col) => (
                          <th key={col} className="px-2 py-1.5 font-medium">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#242832]/70 text-slate-300">
                      {oracleRecords.map((row, idx) => (
                        <tr key={idx}>
                          {Object.keys(oracleRecords[0]).map((col) => (
                            <td key={col} className="px-2 py-1.5 whitespace-nowrap">
                              {String(row[col] ?? "—")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 text-[11px] text-slate-500">
                  No persisted database rows returned for logical operation{" "}
                  <span className="font-mono">{activeRun.logical_operation_id ?? "—"}</span>.
                </div>
              )}
            </div>

            {/* Screenshots */}
            {screenshots.length > 0 && !isRecordedOffline && (
              <div className="space-y-2">
                <div className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                  Captured Screenshots ({screenshots.length})
                </div>
                <div className="grid grid-cols-1 gap-2.5">
                  {screenshots.map((shot) => (
                    <div
                      key={shot.evidence_id}
                      className="overflow-hidden rounded border border-[#242832] bg-[#0a0b0e]"
                    >
                      {brokenImages[shot.evidence_id] ? (
                        <div
                          className="p-4 text-center text-[11px] text-amber-300"
                          data-testid="missing-screenshot-fallback"
                        >
                          Screenshot missing or unreadable ({shot.filename})
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setZoomScale(1);
                            setLightboxShot(shot);
                          }}
                          className="block w-full text-left"
                        >
                          <img
                            src={evidenceFileUrl(activeRun.run_id, shot.evidence_id)}
                            alt={shot.label}
                            loading="lazy"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [shot.evidence_id]: true }))
                            }
                            className="w-full border-b border-[#242832] object-cover hover:opacity-90"
                          />
                        </button>
                      )}
                      <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px]">
                        <span className="text-slate-300">{shot.label}</span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {shot.filename}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Structured Artifacts (Lazy Loaded JSON: Network, Console, Oracle) */}
            <div className="space-y-2">
              <div className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                Network, Console & Oracle Artifacts ({jsonArtifacts.length})
              </div>
              <div className="space-y-1.5">
                {jsonArtifacts.map((item) => {
                  const loaded = evidencePayloads[item.evidence_id];
                  const err = evidenceErrors[item.evidence_id];
                  return (
                    <div
                      key={item.evidence_id}
                      className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 text-xs space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-200">{item.label}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {item.kind} · {item.filename} · {formatIsoTime(item.created_at)}
                          </div>
                        </div>
                        {!isRecordedOffline && (
                          <Button
                            onClick={() => onLoadEvidencePayload(item)}
                            data-testid={`inspect-evidence-${item.filename}`}
                          >
                            {loaded ? "Refresh JSON" : "Inspect JSON"}
                          </Button>
                        )}
                      </div>

                      {err && (
                        <div
                          className="rounded border border-amber-500/40 bg-amber-950/20 p-2 text-[11px] text-amber-200"
                          data-testid="evidence-json-error"
                        >
                          {err}
                        </div>
                      )}

                      {loaded !== undefined && (
                        <JsonViewer
                          data={
                            item.kind === "oracle_snapshot"
                              ? {
                                  records_count: extractRecordsFromOraclePayload(loaded).length,
                                  payload: loaded,
                                }
                              : loaded
                          }
                          filename={`${activeRun.run_id}-${item.filename}`}
                          maxHeightClass="max-h-56"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {networkEvents.length > 0 && (
                <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 space-y-1.5">
                  <div className="font-mono text-[10px] uppercase text-slate-400">
                    Captured Network Requests ({networkEvents.length})
                  </div>
                  <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-[10px]">
                    {networkEvents.slice(0, 20).map((ne, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 border-b border-[#242832]/50 py-1"
                      >
                        <span className="truncate text-slate-300">
                          {String(ne.method ?? "REQ")} {String(ne.url ?? "")}
                        </span>
                        <span
                          className={
                            ne.event === "requestfailed"
                              ? "shrink-0 text-amber-300"
                              : Number(ne.status ?? 0) >= 400
                                ? "shrink-0 text-red-300"
                                : "shrink-0 text-emerald-300"
                          }
                        >
                          {String(ne.status ?? ne.failure ?? ne.event ?? "")}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: REPRODUCE & COMPARE */}
        {activeTab === "repro" && (
          <div className="space-y-4">
            {/* Reproducibility Runner */}
            <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold uppercase text-slate-300">
                  Reproduce Finding
                </span>
                <span className="font-mono text-[10px] text-slate-500">POST /repeat</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] text-slate-400" htmlFor="wb-repeat-count">
                  Attempts:
                </label>
                <input
                  id="wb-repeat-count"
                  type="number"
                  min={1}
                  max={5}
                  value={repeatCount}
                  disabled={isRepeating || isRecordedOffline}
                  onChange={(e) => {
                    const p = parseInt(e.target.value, 10);
                    if (!Number.isNaN(p)) onChangeRepeatCount(Math.min(5, Math.max(1, p)));
                  }}
                  className="w-14 rounded border border-[#323846] bg-[#14171d] px-2 py-1 font-mono text-xs text-slate-100"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={compareProtectedOnRepeat}
                    onChange={(e) => onChangeCompareProtectedOnRepeat(e.target.checked)}
                  />
                  <span>Include Protected</span>
                </label>
                <Button
                  variant="primary"
                  disabled={isRepeating || isRecordedOffline || !activeRun.verification}
                  onClick={onRunRepeat}
                  data-testid="repeat-submit-btn"
                  className="ml-auto"
                >
                  {isRepeating ? "Reproducing..." : "Repeat Experiment"}
                </Button>
              </div>

              {reproResult && (() => {
                const completedAttempts = reproResult.attempt_runs.filter(
                  (a) => a.status === "passed" || a.status === "failed"
                );
                const nonReproducedCompleted = completedAttempts.filter((a) => a.status === "passed");
                const blockedAttempts = reproResult.attempt_runs.filter((a) => a.status === "blocked");
                const incompleteAttempts = reproResult.attempt_runs.filter(
                  (a) => a.status === "inconclusive" || a.status === "not_executed"
                );

                return (
                  <div className="space-y-2 border-t border-[#242832] pt-2.5">
                    <div className="font-mono text-[11px] font-semibold text-[#8ab4ff]">
                      {reproResult.reproduced_count} of {completedAttempts.length} completed attempts
                      reproduced invariant violation
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                      <div className="rounded border border-[#242832] bg-[#14171d] px-2 py-1 text-red-300">
                        Reproduced: {reproResult.reproduced_count}
                      </div>
                      <div className="rounded border border-[#242832] bg-[#14171d] px-2 py-1 text-emerald-300">
                        Non-Reproduced: {nonReproducedCompleted.length}
                      </div>
                      <div className="rounded border border-[#242832] bg-[#14171d] px-2 py-1 text-slate-400">
                        Blocked (Excluded): {blockedAttempts.length}
                      </div>
                      <div className="rounded border border-[#242832] bg-[#14171d] px-2 py-1 text-amber-300">
                        Incomplete: {incompleteAttempts.length}
                      </div>
                    </div>
                    <div className="space-y-1">
                      {reproResult.attempt_runs.map((att) => (
                        <div
                          key={att.run_id}
                          className="flex items-center justify-between gap-2 rounded border border-[#242832] bg-[#14171d] px-2 py-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectRunId(att.run_id)}
                            className="font-mono text-[10px] text-[#8ab4ff] hover:underline truncate"
                          >
                            #{att.attempt} · {att.run_id} (count={att.actual_count ?? "—"})
                          </button>
                          <StatusBadge status={att.status} />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Equivalent Protected Comparison */}
            <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-[11px] font-semibold uppercase text-slate-300">
                    Protected Comparison
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Same workflow ({activeRun.workflow_id}) & fault ({activeRun.experiment})
                  </div>
                </div>
                {activeRun.sandbox_mode === "vulnerable" && (
                  <Button
                    variant="secondary"
                    disabled={isRunningProtCompare || isRecordedOffline}
                    onClick={onRunEquivalentProtected}
                    data-testid="run-equivalent-protected-btn"
                  >
                    {isRunningProtCompare ? "Running Protected..." : "Run Equivalent Protected"}
                  </Button>
                )}
              </div>

              {activeRun.sandbox_mode === "protected" ? (
                <p className="text-[11px] text-slate-400">
                  Active run is already targeting <span className="font-mono">protected</span> mode.
                </p>
              ) : equivalentProtRun ? (
                <div className="space-y-2">
                  <div className="rounded border border-[#242832] bg-[#14171d] px-2.5 py-1.5 font-mono text-[10px] text-emerald-300">
                    Condition Parity: Same workflow ({activeRun.workflow_id}) & strategy (
                    {activeRun.experiment})
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded border border-red-500/30 bg-[#14171d] p-2.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <ModeBadge mode="vulnerable" />
                        <StatusBadge status={activeRun.verification?.status} />
                      </div>
                      <div className="font-mono text-[10px] text-slate-400 truncate">
                        {activeRun.run_id}
                      </div>
                      <div className="font-mono text-xs text-slate-200">
                        Count:{" "}
                        <strong className="text-red-400">
                          {activeRun.verification?.actual_count ?? "—"}
                        </strong>{" "}
                        / {activeRun.verification?.expected_max_count ?? 1}
                      </div>
                      <div className="space-y-0.5 font-mono text-[10px] text-slate-400">
                        {oracleRecords.map((r, i) => (
                          <div key={i} className="truncate">
                            #{i + 1}: {extractDynamicRecordId(r)}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded border border-emerald-500/30 bg-[#14171d] p-2.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <ModeBadge mode="protected" />
                        <StatusBadge status={equivalentProtRun.verification?.status} />
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectRunId(equivalentProtRun.run_id)}
                        className="block font-mono text-[10px] text-[#8ab4ff] hover:underline truncate"
                      >
                        {equivalentProtRun.run_id}
                      </button>
                      <div className="font-mono text-xs text-slate-200">
                        Count:{" "}
                        <strong className="text-emerald-400">
                          {equivalentProtRun.verification?.actual_count ?? "—"}
                        </strong>{" "}
                        / {equivalentProtRun.verification?.expected_max_count ?? 1}
                      </div>
                      <div className="space-y-0.5 font-mono text-[10px] text-slate-400">
                        {equivalentProtRecords.map((r, i) => (
                          <div key={i} className="truncate">
                            #{i + 1}: {extractDynamicRecordId(r)}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Scope notice: Passing this controlled Protected test confirms idempotency under{" "}
                    <span className="font-mono">{activeRun.experiment}</span>; it does not imply
                    universal security across untested failure classes.
                  </p>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  No equivalent Protected run recorded yet for{" "}
                  <span className="font-mono">
                    {activeRun.workflow_id} / {activeRun.experiment}
                  </span>
                  . Click <strong className="text-slate-300">Run Equivalent Protected</strong> above
                  to execute side-by-side comparison.
                </p>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: REPORT */}
        {activeTab === "report" && (
          <div className="space-y-3">
            {reportError ? (
              <div
                role="alert"
                className="rounded border border-amber-500/40 bg-amber-950/25 p-3 text-xs text-amber-200"
              >
                {reportError}
              </div>
            ) : !report ? (
              <div className="rounded border border-[#242832] bg-[#0a0b0e] p-4 text-xs text-slate-500">
                Report is generated once independent verification finishes.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1">
                    {(["structured", "markdown", "json"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setReportFormatView(fmt)}
                        className={`rounded px-2 py-1 font-mono text-[10px] uppercase ${
                          reportFormatView === fmt
                            ? "bg-[#1a1e26] text-[#8ab4ff]"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!isRecordedOffline && (
                      <>
                        <a
                          href={reportDownloadUrl(report.run_id, "json")}
                          download={`faultline-${report.run_id}.json`}
                          className="rounded border border-[#323846] bg-[#1a1e26] px-2 py-1 text-[11px] text-slate-200 hover:border-slate-500"
                        >
                          JSON
                        </a>
                        <a
                          href={reportDownloadUrl(report.run_id, "markdown")}
                          download={`faultline-${report.run_id}.md`}
                          className="rounded border border-[#323846] bg-[#1a1e26] px-2 py-1 text-[11px] text-slate-200 hover:border-slate-500"
                        >
                          Markdown
                        </a>
                      </>
                    )}
                    <Button onClick={() => void handleCopyMarkdown()}>Copy MD</Button>
                  </div>
                </div>

                {reportFormatView === "json" ? (
                  <JsonViewer
                    data={report}
                    filename={`faultline-${report.run_id}.json`}
                    maxHeightClass="max-h-96"
                  />
                ) : reportFormatView === "markdown" ? (
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded border border-[#242832] bg-[#0a0b0e] p-3 font-mono text-[11px] text-slate-200">
                    {reportMarkdown}
                  </pre>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div
                      className={`rounded border p-3 ${
                        report.bug_reproduced
                          ? "border-red-500/40 bg-red-950/15"
                          : "border-emerald-500/35 bg-emerald-950/15"
                      }`}
                    >
                      <div className="font-mono text-[10px] font-bold uppercase text-slate-200">
                        VERIFIED FACT
                      </div>
                      <p className="mt-1 text-slate-100">{report.verified_finding || report.summary}</p>
                      <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                        Operation: {report.classification?.affected_operation ?? "—"} · Invariant:{" "}
                        {report.business_invariant}
                      </div>
                    </div>

                    <div className="rounded border border-[#5b8def]/35 bg-[#0a0b0e] p-3 space-y-1">
                      <div className="font-mono text-[10px] font-bold uppercase text-[#8ab4ff]">
                        EVIDENCE-SUPPORTED INTERPRETATION
                      </div>
                      <p className="text-slate-300">
                        {report.bug_reproduced
                          ? `Persisted count (${report.verification_result.actual_count}) exceeded bound (${report.verification_result.expected_max_count}) under "${report.experiment}" because replay with identical logical operation ID mutated backend state twice.`
                          : `Persisted count (${report.verification_result.actual_count}) remained within invariant bounds under "${report.experiment}".`}
                      </p>
                    </div>

                    <div className="rounded border border-amber-500/30 bg-[#0a0b0e] p-3 space-y-1">
                      <div className="font-mono text-[10px] font-bold uppercase text-amber-300">
                        UNVERIFIED HYPOTHESIS ({report.ai_mode})
                      </div>
                      <p className="text-slate-300">
                        {report.potential_explanation ??
                          "No unverified model hypothesis attached to this report."}
                      </p>
                    </div>

                    <div className="rounded border border-[#242832] bg-[#0a0b0e] p-3 space-y-1">
                      <div className="font-mono text-[10px] font-bold uppercase text-slate-300">
                        SUGGESTED REMEDIATION (Advisory Only)
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-300">
                        {report.suggested_remediation.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="font-mono text-[10px] text-slate-500">
                      Started: {formatIsoDateTime(report.timestamps.started_at)} · Completed:{" "}
                      {formatIsoDateTime(report.timestamps.completed_at)}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Screenshot Lightbox */}
      <Modal
        open={Boolean(lightboxShot)}
        title={lightboxShot?.label ?? "Screenshot Inspection"}
        onClose={() => setLightboxShot(null)}
      >
        {lightboxShot && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono text-slate-400">
                {activeRun.run_id} · {lightboxShot.filename} ·{" "}
                {formatIsoDateTime(lightboxShot.created_at)}
              </div>
              <div className="flex items-center gap-1.5">
                {([1, 1.5, 2] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoomScale(z)}
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                      zoomScale === z
                        ? "border-[#5b8def] bg-[#5b8def]/15 text-[#8ab4ff]"
                        : "border-[#242832] bg-[#0a0b0e] text-slate-300"
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-[72vh] overflow-auto rounded border border-[#242832] bg-[#0a0b0e] p-2">
              <img
                src={evidenceFileUrl(activeRun.run_id, lightboxShot.evidence_id)}
                alt={lightboxShot.label}
                style={{ width: `${zoomScale * 100}%`, maxWidth: "none" }}
                className="rounded"
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

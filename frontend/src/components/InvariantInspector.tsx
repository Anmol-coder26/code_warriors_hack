import { evidenceFileUrl } from "../api";
import { StatusBadge } from "./StatusBadge";
import type { EvidenceItem, RunRecord, WorkflowConfig, WorkflowEvent } from "../types";

function extractRecordId(rec: Record<string, unknown>): string {
  const preferred = rec.order_id ?? rec.reservation_id ?? rec.id;
  if (preferred !== undefined && preferred !== null) return String(preferred);
  const dynamicId = Object.entries(rec).find(
    ([k, v]) =>
      k.endsWith("_id") &&
      k !== "run_id" &&
      k !== "logical_operation_id" &&
      v !== undefined &&
      v !== null
  );
  if (dynamicId) return String(dynamicId[1]);
  return JSON.stringify(rec).slice(0, 64);
}

interface InvariantInspectorProps {
  run: RunRecord;
  workflow: WorkflowConfig | null;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  oracleRecords?: Record<string, unknown>[];
  oracleArtifactStatus?: "ok" | "missing" | "error";
  oracleError?: string | null;
}

export function InvariantInspector({
  run,
  workflow,
  events,
  evidence,
  oracleRecords = [],
  oracleArtifactStatus = "ok",
  oracleError = null,
}: InvariantInspectorProps) {
  const verification = run.verification;
  const spec = workflow?.business_invariants.find(
    (b) => b.invariant_id === verification?.invariant
  ) ?? workflow?.business_invariants[0];

  const uiTerminalEvent = [...events]
    .reverse()
    .find((e) => e.event_type === "ui_after_retry" || e.event_type === "ui_terminal_state" || e.event_type === "ui_after_delay");
  const uiStatusText =
    typeof uiTerminalEvent?.data?.status === "string"
      ? uiTerminalEvent.data.status
      : null;
  const uiHeadline =
    typeof uiTerminalEvent?.data?.headline === "string"
      ? uiTerminalEvent.data.headline
      : null;

  const isEvaluated =
    verification !== null &&
    verification.status !== "not_executed" &&
    run.lifecycle_status !== "queued" &&
    run.lifecycle_status !== "running";

  const displayStatus =
    verification && verification.status !== "not_executed"
      ? verification.status.toUpperCase()
      : "NOT EVALUATED";
  const badgeStatus = verification ? verification.status : "not_executed";

  const showUiVsInvariantDivergence =
    uiStatusText === "success" && verification?.status === "failed";
  const isBlockedOrInfraError =
    run.lifecycle_status === "blocked" ||
    run.lifecycle_status === "error" ||
    verification?.status === "blocked" ||
    Boolean(run.runtime_error);
  const hasMissingOracleArtifact =
    isEvaluated &&
    !isBlockedOrInfraError &&
    (oracleArtifactStatus === "missing" || oracleArtifactStatus === "error");

  return (
    <div
      className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4 space-y-3"
      data-testid="invariant-inspector"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Invariant Inspector
          </h3>
          <p className="text-[11px] text-slate-400">
            Business correctness evaluated from independent database records, not browser UI text.
          </p>
        </div>
        <StatusBadge status={badgeStatus} label={displayStatus} />
      </div>

      {/* Infrastructure Failure vs Application Defect Guard */}
      {isBlockedOrInfraError && (
        <div
          className="rounded-md border border-slate-600 bg-slate-900/70 p-3 text-xs text-slate-200"
          data-testid="infra-blocked-banner"
        >
          <div className="font-mono text-[11px] font-bold uppercase text-amber-300">
            INFRASTRUCTURE / EXECUTION BLOCKED — NOT AN APPLICATION INVARIANT VERDICT
          </div>
          <p className="mt-1 text-slate-300">
            {run.runtime_error ??
              verification?.details ??
              "Run failed or blocked before independent verification could complete."}
          </p>
        </div>
      )}

      {/* Missing / Unreadable Raw Oracle Snapshot Guard */}
      {hasMissingOracleArtifact && (
        <div
          className="rounded-md border border-amber-500/45 bg-amber-950/20 p-3 text-xs text-amber-200"
          data-testid="missing-oracle-evidence-warning"
        >
          <div className="font-mono text-[11px] font-bold uppercase">
            MISSING / UNREADABLE ORACLE SNAPSHOT ARTIFACT
          </div>
          <p className="mt-1">
            {oracleError ??
              "Verification metadata exists on the run, but raw oracle_final.json evidence is missing or could not be fetched for independent record inspection."}
          </p>
        </div>
      )}

      {/* Browser Execution vs Business Correctness Divergence Banner */}
      {showUiVsInvariantDivergence && (
        <div
          className="rounded-md border border-red-500/45 bg-red-950/25 p-3 text-xs"
          data-testid="ui-vs-invariant-divergence"
        >
          <div className="font-mono text-[11px] font-bold text-red-300">
            BROWSER SUCCESS ≠ BUSINESS CORRECTNESS
          </div>
          <p className="mt-1 text-slate-200">
            The browser UI reported <span className="font-mono text-emerald-300">success</span>{" "}
            {uiHeadline ? `("${uiHeadline}")` : ""}, yet the independent database oracle observed{" "}
            <span className="font-mono font-bold text-red-300">
              {verification.actual_count} committed records
            </span>{" "}
            (expected max {verification.expected_max_count}).
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
        <div className="rounded border border-slate-800 bg-[#090b10] p-3">
          <div className="text-[10px] uppercase text-slate-500">Human-Readable Invariant</div>
          <div className="mt-1 text-slate-200">
            {spec?.description ??
              (verification
                ? `One logical operation must create between ${verification.expected_min_count} and ${verification.expected_max_count} record(s).`
                : "No invariant metadata available for this workflow.")}
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-sky-300 break-all">
            ID: {verification?.invariant ?? spec?.invariant_id ?? "unavailable"}
          </div>
        </div>

        <div className="rounded border border-slate-800 bg-[#090b10] p-3">
          <div className="text-[10px] uppercase text-slate-500">Expected vs Actual State</div>
          <div className="mt-1 font-mono text-slate-200">
            Expected:{" "}
            <span className="text-slate-100">
              {verification || spec
                ? `${verification?.expected_min_count ?? spec?.expected_min_count}..${verification?.expected_max_count ?? spec?.expected_max_count}`
                : "—"}
            </span>{" "}
            | Observed:{" "}
            <span
              className={`font-bold ${
                verification?.status === "failed"
                  ? "text-red-400"
                  : verification?.status === "passed"
                    ? "text-emerald-400"
                    : "text-amber-300"
              }`}
            >
              {isEvaluated ? verification.actual_count : "NOT EVALUATED"}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-slate-400">
            Source:{" "}
            {isBlockedOrInfraError || !isEvaluated
              ? "Not Evaluated (verification incomplete or blocked)"
              : "Independent Read-Only Database Oracle"}
          </div>
        </div>

        <div className="rounded border border-slate-800 bg-[#090b10] p-3">
          <div className="text-[10px] uppercase text-slate-500">Affected Logical Operation</div>
          <div className="mt-1 font-mono text-[11px] text-slate-200 break-all">
            {run.logical_operation_id ?? "Not assigned"}
          </div>
          {uiStatusText && (
            <div className="mt-1 font-mono text-[10px] text-slate-500">
              Browser terminal UI state: {uiStatusText}
            </div>
          )}
        </div>

        <div className="rounded border border-slate-800 bg-[#090b10] p-3">
          <div className="text-[10px] uppercase text-slate-500">
            Relevant Database Records ({oracleRecords.length})
          </div>
          {oracleArtifactStatus !== "ok" ? (
            <div className="mt-1 font-mono text-[11px] text-amber-300">
              Raw oracle records {oracleArtifactStatus === "missing" ? "missing" : "failed to load"}
            </div>
          ) : oracleRecords.length === 0 ? (
            <div className="mt-1 font-mono text-[11px] text-slate-500">
              {isEvaluated
                ? `${verification.actual_count} committed record(s) reported`
                : "No records evaluated"}
            </div>
          ) : (
            <div className="mt-1 space-y-0.5 font-mono text-[11px] text-slate-200">
              {oracleRecords.map((rec, i) => (
                <div key={i}>
                  #{i + 1}: {extractRecordId(rec)}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {verification && (
        <p className="text-xs text-slate-300">{verification.details}</p>
      )}

      {evidence.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] font-mono">
          <span className="text-slate-500">Supporting evidence:</span>
          {evidence.slice(0, 5).map((ev) => (
            <a
              key={ev.evidence_id}
              href={evidenceFileUrl(run.run_id, ev.evidence_id)}
              target="_blank"
              rel="noreferrer"
              className="rounded border border-slate-700 bg-[#090b10] px-1.5 py-0.5 text-sky-300 hover:border-sky-500"
            >
              {ev.filename}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

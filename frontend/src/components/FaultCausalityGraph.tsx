import { useMemo, useState } from "react";
import { evidenceFileUrl } from "../api";
import { formatIsoTime } from "./StatusBadge";
import type { EvidenceItem, RunRecord, WorkflowEvent } from "../types";

export interface CausalNode {
  id: string;
  title: string;
  epistemology: "verified_event" | "inferred_link" | "unavailable";
  tone: "neutral" | "info" | "fault" | "violation" | "preserved";
  timestamp: string | null;
  summary: string;
  event: WorkflowEvent | null;
  evidence: EvidenceItem[];
}

function findEvent(events: WorkflowEvent[], predicate: (e: WorkflowEvent) => boolean): WorkflowEvent | null {
  return events.find(predicate) ?? null;
}

export function buildCausalSequence(
  run: RunRecord,
  events: WorkflowEvent[],
  evidence: EvidenceItem[]
): CausalNode[] {
  const shotInitial = evidence.filter((e) => e.filename.includes("01_"));
  const shotFault = evidence.filter((e) => e.filename.includes("02_"));
  const shotRetry = evidence.filter((e) => e.filename.includes("03_"));
  const oraclePre = evidence.filter((e) => e.filename.includes("oracle_before_retry") || e.filename.includes("oracle_during") || e.filename.includes("oracle_after_refresh"));
  const oracleFinal = evidence.filter((e) => e.filename === "oracle_final.json");

  const readyEv = findEvent(events, (e) => e.event_type === "workflow_ready" || e.event_type === "sandbox_ready");
  const submitEv = findEvent(
    events,
    (e) =>
      e.event_type === "submit_initial_operation" ||
      e.event_type === "submit_operation" ||
      e.event_type === "submit_order" ||
      e.event_type === "rapid_double_submission"
  );
  const interceptEv = findEvent(
    events,
    (e) =>
      e.event_type === "intercept_post_commit_start" ||
      e.event_type === "abort_pre_request" ||
      e.event_type === "delaying_response"
  );
  const serverCommitEv = findEvent(
    events,
    (e) =>
      e.event_type === "server_committed_before_abort" ||
      e.event_type === "server_committed_before_refresh"
  );
  const oracleMidEv = findEvent(events, (e) => e.event_type === "oracle_mid_fault_check");
  const faultAbortEv = findEvent(
    events,
    (e) =>
      e.event_type === "server_committed_before_abort" ||
      e.event_type === "abort_pre_request" ||
      e.event_type === "delaying_response" ||
      e.event_type === "server_committed_before_refresh" ||
      e.event_type === "rapid_double_submission"
  );
  const clientObsEv = findEvent(
    events,
    (e) =>
      e.event_type === "browser_ambiguous_error" ||
      e.event_type === "ui_after_delay" ||
      e.event_type === "ui_terminal_state"
  );
  const retryEv = findEvent(events, (e) => e.event_type === "retry_same_operation");
  const afterRetryEv = findEvent(events, (e) => e.event_type === "ui_after_retry");
  const oracleFinalEv = findEvent(events, (e) => e.event_type === "oracle_final_check");
  const verEv = findEvent(events, (e) => e.event_type === "invariant_evaluated");

  const verStatus = run.verification?.status;

  // 1. USER ACTION
  const userNode: CausalNode = readyEv
    ? {
        id: "user_action",
        title: "USER ACTION",
        epistemology: "verified_event",
        tone: "info",
        timestamp: readyEv.timestamp,
        summary: `Prepared ${run.workflow_id} (${run.sandbox_mode}) with logical ID ${run.logical_operation_id ?? "pending"}.`,
        event: readyEv,
        evidence: shotInitial,
      }
    : {
        id: "user_action",
        title: "USER ACTION",
        epistemology: "unavailable",
        tone: "neutral",
        timestamp: null,
        summary: "User preparation event not yet recorded.",
        event: null,
        evidence: shotInitial,
      };

  // 2. APPLICATION REQUEST
  const reqEv = submitEv ?? interceptEv;
  const reqNode: CausalNode = reqEv
    ? {
        id: "app_request",
        title: "APPLICATION REQUEST",
        epistemology: "verified_event",
        tone: "info",
        timestamp: reqEv.timestamp,
        summary: reqEv.message,
        event: reqEv,
        evidence: [],
      }
    : {
        id: "app_request",
        title: "APPLICATION REQUEST",
        epistemology: "unavailable",
        tone: "neutral",
        timestamp: null,
        summary: "Mutation request dispatch event unavailable.",
        event: null,
        evidence: [],
      };

  // 3. SERVER-SIDE COMMIT
  let commitNode: CausalNode;
  if (run.experiment === "pre_request_interruption") {
    commitNode = oracleMidEv
      ? {
          id: "server_commit",
          title: "SERVER-SIDE COMMIT",
          epistemology: "verified_event",
          tone: Number(oracleMidEv.data.committed_count ?? 0) === 0 ? "preserved" : "violation",
          timestamp: oracleMidEv.timestamp,
          summary: `Pre-request abort confirmed committed_count=${String(oracleMidEv.data.committed_count ?? 0)} on server.`,
          event: oracleMidEv,
          evidence: oraclePre,
        }
      : {
          id: "server_commit",
          title: "SERVER-SIDE COMMIT",
          epistemology: "unavailable",
          tone: "neutral",
          timestamp: null,
          summary: "Request aborted prior to server commit.",
          event: null,
          evidence: oraclePre,
        };
  } else if (serverCommitEv || oracleMidEv) {
    const ev = oracleMidEv ?? serverCommitEv!;
    const midCount = Number(oracleMidEv?.data.committed_count ?? 1);
    commitNode = {
      id: "server_commit",
      title: "SERVER-SIDE COMMIT",
      epistemology: "verified_event",
      tone: midCount >= 1 ? "info" : "fault",
      timestamp: ev.timestamp,
      summary: oracleMidEv
        ? `Independent oracle verified initial commit (count=${midCount}) prior to retry.`
        : ev.message,
      event: ev,
      evidence: oraclePre,
    };
  } else if (run.experiment === "baseline_normal" && oracleFinalEv) {
    commitNode = {
      id: "server_commit",
      title: "SERVER-SIDE COMMIT",
      epistemology: "inferred_link",
      tone: "info",
      timestamp: oracleFinalEv.timestamp,
      summary: "No mid-fault oracle check in baseline; final oracle observed commit.",
      event: oracleFinalEv,
      evidence: oracleFinal,
    };
  } else {
    commitNode = {
      id: "server_commit",
      title: "SERVER-SIDE COMMIT",
      epistemology: "unavailable",
      tone: "neutral",
      timestamp: null,
      summary: "Server-side commit not independently observed before fault.",
      event: null,
      evidence: oraclePre,
    };
  }

  // 4. CONTROLLED RESPONSE FAILURE
  const faultNode: CausalNode =
    run.experiment === "baseline_normal"
      ? {
          id: "fault_injection",
          title: "CONTROLLED RESPONSE FAILURE",
          epistemology: "unavailable",
          tone: "neutral",
          timestamp: null,
          summary: "No fault injected (baseline_normal control run).",
          event: null,
          evidence: [],
        }
      : faultAbortEv
        ? {
            id: "fault_injection",
            title: "CONTROLLED RESPONSE FAILURE",
            epistemology: "verified_event",
            tone: "fault",
            timestamp: faultAbortEv.timestamp,
            summary: faultAbortEv.message,
            event: faultAbortEv,
            evidence: [],
          }
        : {
            id: "fault_injection",
            title: "CONTROLLED RESPONSE FAILURE",
            epistemology: "unavailable",
            tone: "neutral",
            timestamp: null,
            summary: "Fault injection event not confirmed in logs.",
            event: null,
            evidence: [],
          };

  // 5. CLIENT OBSERVATION
  const clientNode: CausalNode = clientObsEv
    ? {
        id: "client_observation",
        title: "CLIENT OBSERVATION",
        epistemology: "verified_event",
        tone: clientObsEv.event_type === "browser_ambiguous_error" ? "fault" : "info",
        timestamp: clientObsEv.timestamp,
        summary: clientObsEv.message,
        event: clientObsEv,
        evidence: shotFault,
      }
    : shotFault.length > 0
      ? {
          id: "client_observation",
          title: "CLIENT OBSERVATION",
          epistemology: "inferred_link",
          tone: "fault",
          timestamp: shotFault[0].created_at,
          summary: `Captured browser state screenshot (${shotFault[0].label}).`,
          event: null,
          evidence: shotFault,
        }
      : {
          id: "client_observation",
          title: "CLIENT OBSERVATION",
          epistemology: "unavailable",
          tone: "neutral",
          timestamp: null,
          summary: "Browser observation event not recorded.",
          event: null,
          evidence: [],
        };

  // 6. RETRY
  const retryNode: CausalNode = retryEv
    ? {
        id: "retry",
        title: "RETRY",
        epistemology: "verified_event",
        tone: "info",
        timestamp: retryEv.timestamp,
        summary: afterRetryEv ? `${retryEv.message} → ${afterRetryEv.message}` : retryEv.message,
        event: afterRetryEv ?? retryEv,
        evidence: shotRetry,
      }
    : run.experiment === "repeated_submission" && submitEv
      ? {
          id: "retry",
          title: "RETRY / DOUBLE SUBMIT",
          epistemology: "verified_event",
          tone: "fault",
          timestamp: submitEv.timestamp,
          summary: "Rapid consecutive submit dispatched with identical logical_operation_id.",
          event: submitEv,
          evidence: shotFault,
        }
      : {
          id: "retry",
          title: "RETRY",
          epistemology: "unavailable",
          tone: "neutral",
          timestamp: null,
          summary:
            run.experiment === "baseline_normal" || run.experiment === "delayed_response"
              ? "Not applicable for single-request strategy."
              : "Retry step was not executed.",
          event: null,
          evidence: shotRetry,
        };

  // 7. INDEPENDENT DATABASE VERIFICATION
  const oracleNode: CausalNode = oracleFinalEv
    ? {
        id: "db_verification",
        title: "INDEPENDENT DATABASE VERIFICATION",
        epistemology: "verified_event",
        tone:
          verStatus === "failed"
            ? "violation"
            : verStatus === "passed"
              ? "preserved"
              : "fault",
        timestamp: oracleFinalEv.timestamp,
        summary: oracleFinalEv.message,
        event: oracleFinalEv,
        evidence: oracleFinal,
      }
    : {
        id: "db_verification",
        title: "INDEPENDENT DATABASE VERIFICATION",
        epistemology: "unavailable",
        tone: "neutral",
        timestamp: null,
        summary: "Final database oracle snapshot not yet recorded.",
        event: null,
        evidence: oracleFinal,
      };

  // 8. INVARIANT RESULT
  const invNode: CausalNode = run.verification
    ? {
        id: "invariant_result",
        title: "INVARIANT RESULT",
        epistemology: "verified_event",
        tone:
          verStatus === "failed"
            ? "violation"
            : verStatus === "passed"
              ? "preserved"
              : "fault",
        timestamp: verEv?.timestamp ?? run.completed_at,
        summary: `${run.verification.status.toUpperCase()} — actual=${run.verification.actual_count}, expected max=${run.verification.expected_max_count}. ${run.verification.details}`,
        event: verEv,
        evidence: oracleFinal,
      }
    : {
        id: "invariant_result",
        title: "INVARIANT RESULT",
        epistemology: "unavailable",
        tone: "neutral",
        timestamp: null,
        summary: "Awaiting invariant evaluation.",
        event: null,
        evidence: [],
      };

  return [
    userNode,
    reqNode,
    commitNode,
    faultNode,
    clientNode,
    retryNode,
    oracleNode,
    invNode,
  ];
}

const TONE_BORDER: Record<CausalNode["tone"], string> = {
  neutral: "border-slate-800 bg-[#090b10]",
  info: "border-sky-500/35 bg-sky-950/10",
  fault: "border-amber-500/45 bg-amber-950/15",
  violation: "border-red-500/55 bg-red-950/20",
  preserved: "border-emerald-500/45 bg-emerald-950/15",
};

const EPISTEMOLOGY_BADGE: Record<CausalNode["epistemology"], { label: string; cls: string }> = {
  verified_event: {
    label: "VERIFIED EVENT",
    cls: "border-sky-500/30 text-sky-300",
  },
  inferred_link: {
    label: "INFERRED LINK",
    cls: "border-amber-500/30 text-amber-300",
  },
  unavailable: {
    label: "NOT OBSERVED",
    cls: "border-slate-700 text-slate-500",
  },
};

export function FaultCausalityGraph({
  run,
  events,
  evidence,
  compact = false,
}: {
  run: RunRecord;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  compact?: boolean;
}) {
  const nodes = useMemo(
    () => buildCausalSequence(run, events, evidence),
    [run, events, evidence]
  );
  const [selectedId, setSelectedId] = useState<string>("invariant_result");
  const activeNode = nodes.find((n) => n.id === selectedId) ?? nodes[nodes.length - 1];

  return (
    <div className="space-y-3" data-testid="fault-causality-graph">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Fault Causality Sequence
          </h3>
          <p className="text-[11px] text-slate-400">
            Generated strictly from captured events & oracle snapshots. Click any node to inspect
            evidence.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
          <span className="rounded border border-amber-500/40 px-1.5 py-0.5 text-amber-300">
            FAULT / ANOMALY
          </span>
          <span className="rounded border border-red-500/40 px-1.5 py-0.5 text-red-300">
            VIOLATION
          </span>
          <span className="rounded border border-emerald-500/40 px-1.5 py-0.5 text-emerald-300">
            PRESERVED
          </span>
        </div>
      </div>

      {/* Causal Node Chain */}
      <div className={compact ? "space-y-1.5" : "grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"}>
        {nodes.map((node, index) => {
          const isSelected = activeNode.id === node.id;
          const badge = EPISTEMOLOGY_BADGE[node.epistemology];
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => setSelectedId(node.id)}
              data-testid={`causal-node-${node.id}`}
              className={`w-full rounded-md border p-2.5 text-left transition focus:outline-none focus:ring-2 focus:ring-sky-500/60 ${
                TONE_BORDER[node.tone]
              } ${isSelected ? "ring-2 ring-sky-400/70" : "hover:border-slate-600"}`}
            >
              <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                <span className="text-slate-400">
                  {index + 1}. {node.title}
                </span>
                <span className="text-slate-500">{formatIsoTime(node.timestamp)}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-slate-200">{node.summary}</p>
              <div className="mt-1.5 flex items-center justify-between gap-1">
                <span className={`rounded border px-1 py-0.5 font-mono text-[9px] ${badge.cls}`}>
                  {badge.label}
                </span>
                {node.evidence.length > 0 && (
                  <span className="font-mono text-[9px] text-slate-400">
                    {node.evidence.length} artifact(s)
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Node Inspector */}
      {activeNode && (
        <div
          className="rounded-md border border-slate-800 bg-[#090b10] p-3.5 text-xs space-y-2.5"
          data-testid="causal-node-inspector"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono font-semibold text-sky-300">
              Inspecting Stage: {activeNode.title}
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              Timestamp: {activeNode.timestamp ?? "Unavailable"} · Source:{" "}
              {EPISTEMOLOGY_BADGE[activeNode.epistemology].label}
            </span>
          </div>
          <p className="text-slate-200">{activeNode.summary}</p>

          {activeNode.event && (
            <div className="rounded border border-slate-800 bg-slate-950 p-2 font-mono text-[11px] text-slate-300">
              <div className="text-slate-500">
                Event ID: {activeNode.event.event_id} ({activeNode.event.event_type})
              </div>
              {Object.keys(activeNode.event.data).length > 0 && (
                <pre className="mt-1 max-h-28 overflow-auto text-[10px] text-slate-400">
                  {JSON.stringify(activeNode.event.data, null, 2)}
                </pre>
              )}
            </div>
          )}

          {activeNode.evidence.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {activeNode.evidence.map((ev) =>
                ev.kind === "screenshot" ? (
                  <a
                    key={ev.evidence_id}
                    href={evidenceFileUrl(run.run_id, ev.evidence_id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[10px] text-sky-300 hover:border-sky-500"
                  >
                    Screenshot: {ev.filename}
                  </a>
                ) : (
                  <a
                    key={ev.evidence_id}
                    href={evidenceFileUrl(run.run_id, ev.evidence_id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[10px] text-emerald-300 hover:border-emerald-500"
                  >
                    Oracle/Log: {ev.filename}
                  </a>
                )
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

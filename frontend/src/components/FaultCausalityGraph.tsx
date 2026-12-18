import { useMemo, useState } from "react";
import { evidenceFileUrl } from "../api";
import { formatIsoTime } from "./StatusBadge";
import type { EvidenceItem, RunRecord, WorkflowEvent } from "../types";

export interface CausalNode {
  id: string;
  title: string;
  epistemology: "verified_event" | "inferred_link" | "unavailable";
  tone: "neutral" | "info" | "fault" | "violation" | "preserved";
  contributesToViolation: boolean;
  timestamp: string | null;
  summary: string;
  event: WorkflowEvent | null;
  evidence: EvidenceItem[];
}

function findEvent(
  events: WorkflowEvent[],
  predicate: (e: WorkflowEvent) => boolean
): WorkflowEvent | null {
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
  const oraclePre = evidence.filter(
    (e) =>
      e.filename.includes("oracle_before_retry") ||
      e.filename.includes("oracle_during") ||
      e.filename.includes("oracle_after_refresh")
  );
  const oracleFinal = evidence.filter((e) => e.filename === "oracle_final.json");
  const netLogs = evidence.filter((e) => e.kind === "network_log");

  const readyEv = findEvent(
    events,
    (e) => e.event_type === "workflow_ready" || e.event_type === "sandbox_ready"
  );
  const submitEv = findEvent(
    events,
    (e) =>
      e.event_type === "submit_initial_operation" ||
      e.event_type === "submit_operation" ||
      e.event_type === "submit_order" ||
      e.event_type === "rapid_double_submission"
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
  const isViolated = verStatus === "failed";
  const nodes: CausalNode[] = [];

  // 1. REQUEST SENT (always part of executed runs once dispatched or prepared)
  const reqEv = submitEv ?? readyEv;
  if (reqEv) {
    nodes.push({
      id: "request_sent",
      title:
        run.experiment === "repeated_submission"
          ? "RAPID SUBMISSIONS SENT"
          : "REQUEST SENT",
      epistemology: "verified_event",
      tone: run.experiment === "repeated_submission" ? "fault" : "info",
      contributesToViolation: isViolated && run.experiment === "repeated_submission",
      timestamp: reqEv.timestamp,
      summary: submitEv
        ? submitEv.message
        : `Prepared ${run.workflow_id} (${run.sandbox_mode}) with logical ID ${run.logical_operation_id ?? "pending"}.`,
      event: reqEv,
      evidence: shotInitial,
    });
  } else {
    nodes.push({
      id: "request_sent",
      title: "REQUEST SENT",
      epistemology: "unavailable",
      tone: "neutral",
      contributesToViolation: false,
      timestamp: null,
      summary: "No request submission event captured yet.",
      event: null,
      evidence: shotInitial,
    });
  }

  // 2. PRE-FAULT SERVER / COMMIT CHECK (Strictly driven by observed oracle or HTTP status)
  if (run.experiment === "pre_request_interruption") {
    nodes.push({
      id: "fault_injection",
      title: "REQUEST ABORTED BEFORE SERVER",
      epistemology: faultAbortEv ? "verified_event" : "unavailable",
      tone: faultAbortEv ? "fault" : "neutral",
      contributesToViolation: false,
      timestamp: faultAbortEv?.timestamp ?? null,
      summary: faultAbortEv
        ? faultAbortEv.message
        : "Pre-request interruption was not confirmed.",
      event: faultAbortEv,
      evidence: netLogs,
    });

    if (oracleMidEv) {
      const midCount = Number(oracleMidEv.data.committed_count ?? 0);
      nodes.push({
        id: "pre_retry_oracle",
        title: midCount === 0 ? "ZERO COMMITS BEFORE RETRY" : "UNEXPECTED COMMIT BEFORE RETRY",
        epistemology: "verified_event",
        tone: midCount === 0 ? "preserved" : "violation",
        contributesToViolation: midCount > 0,
        timestamp: oracleMidEv.timestamp,
        summary: `Mid-fault database check observed committed_count=${midCount}.`,
        event: oracleMidEv,
        evidence: oraclePre,
      });
    }
  } else if (run.experiment === "baseline_normal") {
    if (oracleFinalEv) {
      const count = Number(oracleFinalEv.data.committed_count ?? run.verification?.actual_count ?? 0);
      if (count > 0) {
        nodes.push({
          id: "server_commit",
          title: "SERVER COMMITTED OPERATION",
          epistemology: "inferred_link",
          tone: "info",
          contributesToViolation: false,
          timestamp: oracleFinalEv.timestamp,
          summary: `Observed ${count} persisted record(s) at final oracle check without fault injection.`,
          event: oracleFinalEv,
          evidence: oracleFinal,
        });
      }
    }
  } else if (run.experiment === "delayed_response") {
    if (faultAbortEv) {
      nodes.push({
        id: "fault_injection",
        title: "RESPONSE DELAYED",
        epistemology: "verified_event",
        tone: "fault",
        contributesToViolation: false,
        timestamp: faultAbortEv.timestamp,
        summary: faultAbortEv.message,
        event: faultAbortEv,
        evidence: netLogs,
      });
    }
  } else {
    // post_commit_response_loss, refresh_during_operation, repeated_submission
    const serverStatus =
      typeof serverCommitEv?.data?.server_status === "number"
        ? serverCommitEv.data.server_status
        : null;
    const midCount =
      typeof oracleMidEv?.data?.committed_count === "number"
        ? oracleMidEv.data.committed_count
        : null;

    if (midCount !== null) {
      if (midCount >= 1) {
        nodes.push({
          id: "server_commit",
          title: "SERVER COMMITTED OPERATION",
          epistemology: "verified_event",
          tone: "info",
          contributesToViolation: isViolated,
          timestamp: oracleMidEv?.timestamp ?? serverCommitEv?.timestamp ?? null,
          summary: `Independent database oracle verified initial commit (count=${midCount}) prior to recovery.`,
          event: oracleMidEv ?? serverCommitEv,
          evidence: oraclePre,
        });
      } else {
        // Explicit honesty: DO NOT claim server committed when committed_count == 0
        nodes.push({
          id: "server_no_commit",
          title:
            serverStatus && serverStatus >= 400
              ? `SERVER REJECTED (HTTP ${serverStatus})`
              : "NO PRE-FAULT COMMIT OBSERVED",
          epistemology: "verified_event",
          tone: "fault",
          contributesToViolation: false,
          timestamp: oracleMidEv?.timestamp ?? serverCommitEv?.timestamp ?? null,
          summary: `Oracle observed committed_count=0 prior to retry${
            serverStatus ? ` (server HTTP ${serverStatus})` : ""
          }.`,
          event: oracleMidEv ?? serverCommitEv,
          evidence: oraclePre,
        });
      }
    } else if (serverCommitEv && (serverStatus === null || serverStatus < 400)) {
      nodes.push({
        id: "server_commit",
        title: "SERVER RESPONDED BEFORE FAULT",
        epistemology: "inferred_link",
        tone: "info",
        contributesToViolation: isViolated,
        timestamp: serverCommitEv.timestamp,
        summary: serverCommitEv.message,
        event: serverCommitEv,
        evidence: netLogs,
      });
    }

    if (faultAbortEv && run.experiment !== "repeated_submission") {
      nodes.push({
        id: "fault_injection",
        title:
          run.experiment === "refresh_during_operation"
            ? "PAGE REFRESHED MID-FLIGHT"
            : "RESPONSE INTERRUPTED",
        epistemology: "verified_event",
        tone: "fault",
        contributesToViolation: isViolated,
        timestamp: faultAbortEv.timestamp,
        summary: faultAbortEv.message,
        event: faultAbortEv,
        evidence: netLogs,
      });
    }
  }

  // 3. CLIENT OBSERVATION (Only if observed)
  if (clientObsEv || shotFault.length > 0) {
    nodes.push({
      id: "client_observation",
      title:
        clientObsEv?.event_type === "browser_ambiguous_error"
          ? "CLIENT OBSERVED AMBIGUOUS FAILURE"
          : "CLIENT OBSERVED TERMINAL STATE",
      epistemology: clientObsEv ? "verified_event" : "inferred_link",
      tone: clientObsEv?.event_type === "browser_ambiguous_error" ? "fault" : "info",
      contributesToViolation:
        isViolated && clientObsEv?.event_type === "browser_ambiguous_error",
      timestamp: clientObsEv?.timestamp ?? shotFault[0]?.created_at ?? null,
      summary:
        clientObsEv?.message ??
        `Captured browser screenshot (${shotFault[0]?.label ?? "post-fault UI"}).`,
      event: clientObsEv,
      evidence: shotFault,
    });
  }

  // 4. RETRY OCCURRED (ONLY when an actual retry_same_operation event fired!)
  if (retryEv) {
    nodes.push({
      id: "retry",
      title: "RETRY WITH SAME LOGICAL ID",
      epistemology: "verified_event",
      tone: isViolated ? "violation" : "info",
      contributesToViolation: isViolated,
      timestamp: retryEv.timestamp,
      summary: afterRetryEv
        ? `${retryEv.message} -> ${afterRetryEv.message}`
        : retryEv.message,
      event: afterRetryEv ?? retryEv,
      evidence: shotRetry,
    });
  }

  // 5. INDEPENDENT DATABASE VERIFICATION
  if (oracleFinalEv || oracleFinal.length > 0) {
    nodes.push({
      id: "db_verification",
      title: "INDEPENDENT VERIFICATION",
      epistemology: oracleFinalEv ? "verified_event" : "inferred_link",
      tone:
        verStatus === "failed"
          ? "violation"
          : verStatus === "passed"
            ? "preserved"
            : "fault",
      contributesToViolation: isViolated,
      timestamp: oracleFinalEv?.timestamp ?? oracleFinal[0]?.created_at ?? null,
      summary:
        oracleFinalEv?.message ??
        "Independent database oracle snapshot recorded for final evaluation.",
      event: oracleFinalEv,
      evidence: oracleFinal,
    });
  }

  // 6. INVARIANT RESULT
  if (run.verification) {
    const invTitle =
      verStatus === "failed"
        ? run.verification.actual_count > run.verification.expected_max_count
          ? "DUPLICATE RECORDS FOUND"
          : "INVARIANT VIOLATED"
        : verStatus === "passed"
          ? "INVARIANT PRESERVED"
          : verStatus === "inconclusive"
            ? "VERIFICATION INCONCLUSIVE"
            : "EXECUTION BLOCKED";

    nodes.push({
      id: "invariant_result",
      title: invTitle,
      epistemology: verEv ? "verified_event" : "inferred_link",
      tone:
        verStatus === "failed"
          ? "violation"
          : verStatus === "passed"
            ? "preserved"
            : verStatus === "blocked"
              ? "neutral"
              : "fault",
      contributesToViolation: isViolated,
      timestamp: verEv?.timestamp ?? run.completed_at,
      summary: `${run.verification.status.toUpperCase()} — expected ${run.verification.expected_min_count}..${run.verification.expected_max_count}, observed ${run.verification.actual_count}. ${run.verification.details}`,
      event: verEv,
      evidence: oracleFinal,
    });
  } else if (run.lifecycle_status === "queued" || run.lifecycle_status === "running") {
    nodes.push({
      id: "invariant_result",
      title: "AWAITING VERIFICATION",
      epistemology: "unavailable",
      tone: "neutral",
      contributesToViolation: false,
      timestamp: null,
      summary: "Run still active; independent oracle evaluation has not completed.",
      event: null,
      evidence: [],
    });
  }

  return nodes;
}

const TONE_BORDER: Record<CausalNode["tone"], string> = {
  neutral: "border-[#242832] bg-[#0a0b0e]",
  info: "border-[#5b8def]/35 bg-[#5b8def]/5",
  fault: "border-amber-500/45 bg-amber-950/15",
  violation: "border-red-500/55 bg-red-950/20",
  preserved: "border-emerald-500/45 bg-emerald-950/15",
};

const EPISTEMOLOGY_BADGE: Record<CausalNode["epistemology"], { label: string; cls: string }> = {
  verified_event: {
    label: "OBSERVED",
    cls: "border-[#5b8def]/35 text-[#8ab4ff]",
  },
  inferred_link: {
    label: "INFERRED",
    cls: "border-amber-500/35 text-amber-300",
  },
  unavailable: {
    label: "UNAVAILABLE",
    cls: "border-[#242832] text-slate-500",
  },
};

export function FaultCausalityGraph({
  run,
  events,
  evidence,
  compact = false,
  selectedNodeId,
  onSelectNode,
}: {
  run: RunRecord;
  events: WorkflowEvent[];
  evidence: EvidenceItem[];
  compact?: boolean;
  selectedNodeId?: string | null;
  onSelectNode?: (node: CausalNode, prevNode: CausalNode | null, nextNode: CausalNode | null) => void;
}) {
  const nodes = useMemo(
    () => buildCausalSequence(run, events, evidence),
    [run, events, evidence]
  );
  const [internalSelectedId, setInternalSelectedId] = useState<string>("invariant_result");
  const effectiveSelectedId = selectedNodeId ?? internalSelectedId;
  const activeIndex = Math.max(
    0,
    nodes.findIndex((n) => n.id === effectiveSelectedId)
  );
  const activeNode = nodes[activeIndex] ?? nodes[nodes.length - 1];
  const prevNode = activeIndex > 0 ? nodes[activeIndex - 1] : null;
  const nextNode = activeIndex < nodes.length - 1 ? nodes[activeIndex + 1] : null;

  const handleSelect = (idx: number) => {
    const node = nodes[idx];
    if (!node) return;
    setInternalSelectedId(node.id);
    onSelectNode?.(
      node,
      idx > 0 ? nodes[idx - 1] : null,
      idx < nodes.length - 1 ? nodes[idx + 1] : null
    );
  };

  return (
    <div className="space-y-3" data-testid="fault-causality-graph">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Causal Investigation Sequence ({nodes.length} stages)
          </h3>
          <p className="text-[11px] text-slate-400">
            Constructed dynamically from real observed events. Select a stage to inspect upstream
            cause, downstream effect, and evidence.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
          <span className="rounded border border-amber-500/40 px-1.5 py-0.5 text-amber-300">
            FAULT
          </span>
          <span className="rounded border border-red-500/40 px-1.5 py-0.5 text-red-300">
            VIOLATION
          </span>
          <span className="rounded border border-emerald-500/40 px-1.5 py-0.5 text-emerald-300">
            PRESERVED
          </span>
        </div>
      </div>

      {/* Connected Stage Chain */}
      <div className={compact ? "space-y-1.5" : "grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"}>
        {nodes.map((node, index) => {
          const isSelected = activeNode?.id === node.id;
          const badge = EPISTEMOLOGY_BADGE[node.epistemology];
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => handleSelect(index)}
              data-testid={`causal-node-${node.id}`}
              className={`w-full rounded border p-2.5 text-left transition focus:outline-none focus:ring-1 focus:ring-[#5b8def] ${
                TONE_BORDER[node.tone]
              } ${isSelected ? "ring-1 ring-[#5b8def]" : "hover:border-[#323846]"}`}
            >
              <div className="flex items-center justify-between gap-1 font-mono text-[10px]">
                <span className="font-semibold text-slate-300 truncate">
                  {index + 1}. {node.title}
                </span>
                <span className="shrink-0 text-slate-500">{formatIsoTime(node.timestamp)}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-slate-300">{node.summary}</p>
              <div className="mt-1.5 flex items-center justify-between gap-1">
                <span className={`rounded border px-1 py-0.5 font-mono text-[9px] ${badge.cls}`}>
                  {badge.label}
                </span>
                {node.contributesToViolation && (
                  <span className="font-mono text-[9px] text-red-300">
                    causal contributor
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Preceded By -> Selected Stage -> Followed By Inspector */}
      {activeNode && !compact && (
        <div
          className="rounded border border-[#242832] bg-[#0a0b0e] p-3 text-xs space-y-2.5"
          data-testid="causal-node-inspector"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              {prevNode ? (
                <button
                  type="button"
                  onClick={() => handleSelect(activeIndex - 1)}
                  className="rounded border border-[#242832] px-1.5 py-0.5 text-slate-400 hover:border-[#323846] hover:text-slate-200"
                >
                  ← {prevNode.title}
                </button>
              ) : (
                <span className="text-slate-600">START</span>
              )}
              <span className="text-slate-600">/</span>
              <span className="font-semibold text-[#8ab4ff]">{activeNode.title}</span>
              <span className="text-slate-600">/</span>
              {nextNode ? (
                <button
                  type="button"
                  onClick={() => handleSelect(activeIndex + 1)}
                  className="rounded border border-[#242832] px-1.5 py-0.5 text-slate-400 hover:border-[#323846] hover:text-slate-200"
                >
                  {nextNode.title} →
                </button>
              ) : (
                <span className="text-slate-600">END</span>
              )}
            </div>
            <span className="font-mono text-[10px] text-slate-400">
              {EPISTEMOLOGY_BADGE[activeNode.epistemology].label} ·{" "}
              {activeNode.timestamp ? formatIsoTime(activeNode.timestamp) : "No timestamp"}
            </span>
          </div>

          <p className="text-slate-200">{activeNode.summary}</p>

          <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-slate-400">
            <span>
              Contributed to invariant violation:{" "}
              <strong
                className={activeNode.contributesToViolation ? "text-red-300" : "text-slate-300"}
              >
                {activeNode.contributesToViolation ? "YES" : "NO"}
              </strong>
            </span>
            {activeNode.event && (
              <span>
                Event: {activeNode.event.event_id} ({activeNode.event.event_type})
              </span>
            )}
          </div>

          {activeNode.evidence.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {activeNode.evidence.map((ev) => (
                <a
                  key={ev.evidence_id}
                  href={evidenceFileUrl(run.run_id, ev.evidence_id)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded border border-[#242832] bg-[#14171d] px-2 py-0.5 font-mono text-[10px] text-[#8ab4ff] hover:border-[#5b8def]"
                >
                  {ev.kind === "screenshot" ? `Screenshot: ${ev.filename}` : ev.filename}
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

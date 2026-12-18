import type { EvidenceItem, WorkflowEvent } from "../types";

export interface TranslatedEvent {
  event: WorkflowEvent;
  headline: string;
  detail: string;
  category: "setup" | "browser" | "fault" | "oracle" | "verification" | "error";
  linkedEvidence: EvidenceItem[];
}

export function extractDynamicRecordId(rec: Record<string, unknown>): string {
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

export function extractRecordsFromOraclePayload(raw: unknown): Record<string, unknown>[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  const listVal =
    obj.records ??
    obj.orders ??
    obj.reservations ??
    Object.values(obj).find((v) => Array.isArray(v));
  if (!Array.isArray(listVal)) return [];
  return listVal.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null);
}

function matchEvidenceForEvent(ev: WorkflowEvent, evidence: EvidenceItem[]): EvidenceItem[] {
  switch (ev.event_type) {
    case "workflow_ready":
    case "sandbox_ready":
      return evidence.filter((e) => e.filename.includes("01_"));
    case "browser_ambiguous_error":
    case "ui_after_delay":
    case "ui_terminal_state":
      return evidence.filter((e) => e.filename.includes("02_"));
    case "ui_after_retry":
      return evidence.filter((e) => e.filename.includes("03_"));
    case "oracle_mid_fault_check":
      return evidence.filter(
        (e) =>
          e.filename.includes("oracle_before_retry") ||
          e.filename.includes("oracle_during") ||
          e.filename.includes("oracle_after_refresh")
      );
    case "oracle_final_check":
    case "invariant_evaluated":
      return evidence.filter((e) => e.filename === "oracle_final.json");
    case "intercept_post_commit_start":
    case "server_committed_before_abort":
    case "abort_pre_request":
    case "delaying_response":
      return evidence.filter((e) => e.kind === "network_log");
    default:
      return [];
  }
}

export function translateWorkflowEvent(
  ev: WorkflowEvent,
  evidence: EvidenceItem[]
): TranslatedEvent {
  const linkedEvidence = matchEvidenceForEvent(ev, evidence);

  let headline = ev.event_type.replace(/_/g, " ");
  let detail = ev.message;

  switch (ev.event_type) {
    case "run_created":
      headline = "Investigation run queued";
      break;
    case "run_started":
      headline = "Started isolated browser session";
      break;
    case "navigate":
      headline = "Navigated browser to authorized local target";
      break;
    case "workflow_ready":
    case "sandbox_ready":
      headline = "Target form ready with client logical operation ID";
      break;
    case "submit_initial_operation":
    case "submit_operation":
    case "submit_order":
      headline = "Browser dispatched primary mutation request";
      break;
    case "intercept_post_commit_start":
      headline = "Fault interceptor captured mutation request and forwarded to server";
      break;
    case "server_committed_before_abort": {
      const code = ev.data?.server_status;
      headline =
        typeof code === "number" && code >= 400
          ? `Server returned HTTP ${code}; response aborted before browser delivery`
          : "Server responded before response delivery was interrupted";
      break;
    }
    case "abort_pre_request":
      headline = "Blocked mutation request prior to reaching server";
      break;
    case "delaying_response":
      headline = "Applied bounded response delay before fulfilling HTTP response";
      break;
    case "rapid_double_submission":
      headline = "Dispatched rapid consecutive duplicate submissions";
      break;
    case "server_committed_before_refresh":
      headline = "Reloaded browser mid-operation after server request dispatched";
      break;
    case "browser_ambiguous_error":
      headline = "Browser displayed error state with transaction status ambiguous";
      break;
    case "oracle_mid_fault_check":
      headline = "Independent database check executed mid-experiment";
      break;
    case "retry_same_operation":
      headline = "Retried operation using identical logical operation ID";
      break;
    case "ui_after_retry":
      headline = "Observed browser terminal state after retry";
      break;
    case "ui_after_delay":
    case "ui_terminal_state":
      headline = "Observed browser terminal UI state";
      break;
    case "oracle_final_check":
      headline = "Queried independent database oracle for persisted record count";
      break;
    case "invariant_evaluated":
      headline = "Deterministic verifier evaluated business invariant";
      break;
    case "run_completed":
      headline = "Run finalized and report persisted";
      break;
    case "runtime_error":
      headline = "Execution blocked by infrastructure or automation error";
      break;
  }

  const category: TranslatedEvent["category"] =
    ev.phase === "fault"
      ? "fault"
      : ev.phase === "oracle"
        ? "oracle"
        : ev.phase === "verification"
          ? "verification"
          : ev.phase === "error"
            ? "error"
            : ev.phase === "browser"
              ? "browser"
              : "setup";

  return {
    event: ev,
    headline,
    detail,
    category,
    linkedEvidence,
  };
}

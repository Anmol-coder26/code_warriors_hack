import type { RunLifecycleStatus, VerificationStatus } from "../types";

export function statusBadgeClass(status: VerificationStatus | RunLifecycleStatus | string | undefined): string {
  switch (status) {
    case "passed":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    case "failed":
      return "border-red-500/40 bg-red-500/10 text-red-300";
    case "inconclusive":
    case "running":
    case "queued":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    case "blocked":
    case "error":
      return "border-slate-600 bg-slate-800/80 text-slate-300";
    case "completed":
      return "border-sky-500/35 bg-sky-500/10 text-sky-300";
    default:
      return "border-slate-700 bg-slate-900 text-slate-400";
  }
}

export function StatusBadge({
  status,
  label,
}: {
  status: string | undefined;
  label?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wide ${statusBadgeClass(
        status
      )}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          status === "passed"
            ? "bg-emerald-400"
            : status === "failed"
              ? "bg-red-400"
              : status === "inconclusive" || status === "running" || status === "queued"
                ? "bg-amber-400"
                : "bg-slate-400"
        }`}
      />
      {label ?? status ?? "unknown"}
    </span>
  );
}

export function ModeBadge({ mode }: { mode: "vulnerable" | "protected" }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
        mode === "vulnerable"
          ? "border-red-500/30 bg-red-950/30 text-red-300"
          : "border-emerald-500/30 bg-emerald-950/30 text-emerald-300"
      }`}
    >
      {mode}
    </span>
  );
}

export function formatIsoTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatIsoDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

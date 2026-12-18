import {
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { IconClose, IconDownload } from "../Icons";
import { useToast } from "./Toast";

export function Card({
  children,
  className = "",
  ...rest
}: HTMLAttributes<HTMLElement> & {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      {...rest}
      className={`rounded-lg border border-slate-800/90 bg-[#0f131c] p-5 ${className}`}
    >
      {children}
    </section>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 border border-transparent",
  secondary:
    "border border-slate-700 bg-slate-900 text-slate-200 font-medium hover:border-slate-500 hover:bg-slate-800",
  ghost:
    "border border-transparent text-slate-300 hover:bg-slate-800/70 hover:text-slate-100",
  danger:
    "border border-red-500/40 bg-red-950/40 text-red-200 font-medium hover:bg-red-950/70",
};

export function Button({
  variant = "secondary",
  className = "",
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
}) {
  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition focus:outline-none focus:ring-2 focus:ring-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/60 p-10 text-center">
      <h2 className="text-sm font-semibold text-slate-200">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-400">{description}</p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2.5">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading data..." }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-[#0f131c] p-5 text-xs text-slate-400"
    >
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
      <span>{label}</span>
    </div>
  );
}

export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <span className="group relative inline-flex items-center">
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] font-normal text-slate-200 opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {label}
      </span>
    </span>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-5xl overflow-auto rounded-xl border border-slate-700 bg-[#0f131c] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
          <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/60"
          >
            <IconClose className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function renderHighlightedLine(line: string): ReactNode {
  const keyMatch = /^(\s*)"([^"]+)"(\s*:\s*)(.*)$/.exec(line);
  if (!keyMatch) {
    return <span className="text-slate-300">{line}</span>;
  }
  const [, indent, key, colon, rest] = keyMatch;
  let valueClass = "text-slate-200";
  if (rest.startsWith('"')) valueClass = "text-emerald-300";
  else if (/^(true|false)/.test(rest)) valueClass = "text-amber-300";
  else if (/^-?\d/.test(rest)) valueClass = "text-purple-300";
  else if (rest.startsWith("null")) valueClass = "text-slate-500";

  return (
    <>
      <span>{indent}</span>
      <span className="text-sky-300">"{key}"</span>
      <span className="text-slate-500">{colon}</span>
      <span className={valueClass}>{rest}</span>
    </>
  );
}

export function JsonViewer({
  data,
  filename = "evidence.json",
  maxHeightClass = "max-h-80",
}: {
  data: unknown;
  filename?: string;
  maxHeightClass?: string;
}) {
  const { pushToast } = useToast();
  const [copied, setCopied] = useState(false);
  const formatted = useMemo(() => JSON.stringify(data, null, 2) ?? "null", [data]);
  const lines = useMemo(() => formatted.split("\n"), [formatted]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      pushToast(`Copied ${filename} to clipboard`, "success");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      pushToast("Clipboard access unavailable in this browser context", "warning");
    }
  };

  const handleDownload = () => {
    const blob = new Blob([formatted], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    pushToast(`Downloaded ${filename}`, "success");
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-[#090b10]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <span className="font-mono text-[11px] text-slate-400">{filename}</span>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:border-slate-500"
          >
            {copied ? "Copied" : "Copy JSON"}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:border-slate-500"
          >
            <IconDownload className="h-3 w-3" />
            <span>Download</span>
          </button>
        </div>
      </div>
      <pre className={`${maxHeightClass} overflow-auto p-3 font-mono text-[11px] leading-relaxed`}>
        {lines.map((line, i) => (
          <div key={i}>{renderHighlightedLine(line)}</div>
        ))}
      </pre>
    </div>
  );
}

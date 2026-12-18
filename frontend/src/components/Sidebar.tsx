import type { ReactNode } from "react";
import type { HealthResponse, PageId } from "../types";
import {
  IconActivity,
  IconBot,
  IconClose,
  IconColumns,
  IconEvidence,
  IconHistory,
  IconPlay,
  IconPresentation,
  IconReport,
  IconSettings,
  IconShield,
  IconWorkflow,
} from "./Icons";

interface SidebarProps {
  currentPage: PageId;
  onNavigate: (page: PageId) => void;
  health: HealthResponse | null;
  backendReachable: boolean;
  runsCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: PageId; label: string; icon: ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <IconActivity className="h-4 w-4" /> },
  { id: "demo", label: "3-Min Demo Guide", icon: <IconPresentation className="h-4 w-4" /> },
  { id: "workflows", label: "Workflows", icon: <IconWorkflow className="h-4 w-4" /> },
  { id: "experiments", label: "Experiments", icon: <IconPlay className="h-4 w-4" /> },
  { id: "compare", label: "Compare Modes", icon: <IconColumns className="h-4 w-4" /> },
  { id: "investigations", label: "Investigations", icon: <IconBot className="h-4 w-4" /> },
  { id: "history", label: "Run History", icon: <IconHistory className="h-4 w-4" /> },
  { id: "evidence", label: "Evidence Library", icon: <IconEvidence className="h-4 w-4" /> },
  { id: "reports", label: "Reports", icon: <IconReport className="h-4 w-4" /> },
  { id: "settings", label: "Settings", icon: <IconSettings className="h-4 w-4" /> },
];

export function Sidebar({
  currentPage,
  onNavigate,
  health,
  backendReachable,
  runsCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col justify-between bg-[#0c0f17] border-r border-slate-800/80">
      <div>
        <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <IconShield className="h-4 w-4" />
            </div>
            <div>
              <div className="font-mono text-sm font-bold tracking-wider text-slate-100">
                FAULTLINE
              </div>
              <div className="text-[11px] text-slate-500">Resilience Platform</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 lg:hidden"
          >
            <IconClose className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-0.5 px-2.5 py-3" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const active = currentPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[13px] font-medium transition ${
                  active
                    ? "bg-slate-800/80 text-slate-100 border border-slate-700/70"
                    : "text-slate-400 border border-transparent hover:bg-slate-900 hover:text-slate-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span className={active ? "text-sky-400" : "text-slate-500"}>{item.icon}</span>
                  <span>{item.label}</span>
                </span>
                {item.id === "history" && runsCount > 0 && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                    {runsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Sidebar: Real Backend Status, Mode, Version */}
      <div className="border-t border-slate-800/80 p-3.5 text-xs space-y-2.5">
        <div className="rounded-md border border-slate-800/90 bg-[#090b10] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Backend API</span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                backendReachable ? "text-emerald-400" : "text-red-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  backendReachable ? "bg-emerald-400" : "bg-red-400"
                }`}
              />
              {backendReachable ? "Connected" : "Offline"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Sandbox</span>
            <span
              className={`font-mono text-[11px] ${
                health?.sandbox_reachable ? "text-emerald-400" : "text-amber-400"
              }`}
            >
              {health ? (health.sandbox_reachable ? "Reachable" : "Unavailable") : "—"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Execution Mode</span>
            <span className="font-mono text-[11px] text-slate-300">
              {health?.execution_mode ?? "unknown"}
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between px-1 text-[11px] text-slate-500 font-mono">
          <span>API v0.2.0</span>
          <span>Loopback Only</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 lg:block">{navContent}</aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-64 max-w-[80vw]">{navContent}</div>
        </div>
      )}
    </>
  );
}

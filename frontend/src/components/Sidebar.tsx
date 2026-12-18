import type { ReactNode } from "react";
import type { HealthResponse, PageId } from "../types";
import {
  IconActivity,
  IconClose,
  IconHistory,
  IconPlay,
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
  failedCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: PageId; label: string; icon: ReactNode }[] = [
  { id: "investigate", label: "Investigate", icon: <IconPlay className="h-4 w-4" /> },
  { id: "findings", label: "Findings", icon: <IconActivity className="h-4 w-4" /> },
  { id: "workflows", label: "Workflows", icon: <IconWorkflow className="h-4 w-4" /> },
  { id: "history", label: "History", icon: <IconHistory className="h-4 w-4" /> },
  { id: "settings", label: "Settings", icon: <IconSettings className="h-4 w-4" /> },
];

export function Sidebar({
  currentPage,
  onNavigate,
  health,
  backendReachable,
  runsCount,
  failedCount,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col justify-between border-r border-[#242832] bg-[#101217]">
      <div>
        <div className="flex items-center justify-between border-b border-[#242832] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded border border-[#5b8def]/40 bg-[#5b8def]/10 text-[#5b8def]">
              <IconShield className="h-4 w-4" />
            </div>
            <div>
              <div className="font-mono text-[13px] font-bold tracking-wider text-slate-100">
                FAULTLINE
              </div>
              <div className="text-[11px] text-slate-500">Failure Investigation</div>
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
                className={`flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-[13px] font-medium transition ${
                  active
                    ? "border border-[#323846] bg-[#1a1e26] text-slate-100"
                    : "border border-transparent text-slate-400 hover:bg-[#14171d] hover:text-slate-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span className={active ? "text-[#5b8def]" : "text-slate-500"}>{item.icon}</span>
                  <span>{item.label}</span>
                </span>
                {item.id === "findings" && failedCount > 0 && (
                  <span className="rounded border border-red-500/35 bg-red-500/10 px-1.5 py-0.5 font-mono text-[10px] text-red-300 tabular-nums">
                    {failedCount}
                  </span>
                )}
                {item.id === "history" && runsCount > 0 && (
                  <span className="rounded border border-[#242832] bg-[#0a0b0e] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                    {runsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Diagnostics Strip */}
      <div className="border-t border-[#242832] p-3 text-xs space-y-2">
        <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Backend</span>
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
            <span className="text-[11px] text-slate-500">Planner</span>
            <span className="font-mono text-[11px] text-slate-300">
              {health?.execution_mode ?? "unknown"}
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between px-1 font-mono text-[10px] text-slate-500">
          <span>Loopback Only</span>
          <span>v0.2.0</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-56 shrink-0 lg:block">{navContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-60 max-w-[80vw]">{navContent}</div>
        </div>
      )}
    </>
  );
}

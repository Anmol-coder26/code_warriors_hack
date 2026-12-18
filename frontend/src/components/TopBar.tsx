import type { PageId, ThemeMode } from "../types";
import { IconMenu, IconMoon, IconPlay, IconRefresh, IconSun } from "./Icons";

const PAGE_TITLES: Record<PageId, { title: string; subtitle: string }> = {
  investigate: {
    title: "Investigation Workbench",
    subtitle: "Configure faults, observe live execution, inspect causal evidence & verify invariants",
  },
  findings: {
    title: "Findings & Coverage",
    subtitle: "Verified invariant outcomes across workflows and fault strategies",
  },
  workflows: {
    title: "Workflow Contracts",
    subtitle: "Authorized loopback target applications, mutation requests, and invariants",
  },
  history: {
    title: "Execution History",
    subtitle: "SQLite-persisted fault runs and autonomous investigation sessions",
  },
  settings: {
    title: "System & Diagnostics",
    subtitle: "Backend health, agent configuration, local preferences, and cache controls",
  },
};

interface TopBarProps {
  currentPage: PageId;
  backendReachable: boolean;
  isRefreshing: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onRefresh: () => void;
  onNewInvestigation: () => void;
  onOpenMobileMenu: () => void;
}

export function TopBar({
  currentPage,
  backendReachable,
  isRefreshing,
  theme,
  onToggleTheme,
  onRefresh,
  onNewInvestigation,
  onOpenMobileMenu,
}: TopBarProps) {
  const meta = PAGE_TITLES[currentPage];

  return (
    <header className="sticky top-0 z-30 border-b border-[#242832] bg-[#0c0d10]/95 backdrop-blur px-4 py-2.5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation"
            className="rounded border border-[#242832] bg-[#14171d] p-1.5 text-slate-300 hover:border-[#323846] lg:hidden"
          >
            <IconMenu className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
              <span>FAULTLINE</span>
              <span>/</span>
              <span className="text-slate-300 uppercase">{currentPage}</span>
            </div>
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">{meta.title}</h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10px] ${
              backendReachable
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-red-500/40 bg-red-500/10 text-red-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                backendReachable ? "bg-emerald-400" : "bg-red-400"
              }`}
            />
            {backendReachable ? "API Connected" : "API Disconnected"}
          </span>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            className="inline-flex items-center justify-center rounded border border-[#242832] bg-[#14171d] p-1.5 text-slate-300 transition hover:border-[#323846] hover:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[#5b8def]"
          >
            {theme === "dark" ? (
              <IconSun className="h-3.5 w-3.5" />
            ) : (
              <IconMoon className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded border border-[#242832] bg-[#14171d] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-[#323846] disabled:opacity-50"
          >
            <IconRefresh className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={onNewInvestigation}
            className="inline-flex items-center gap-1.5 rounded bg-[#5b8def] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#497ce0]"
          >
            <IconPlay className="h-3.5 w-3.5" />
            <span>New Investigation</span>
          </button>
        </div>
      </div>
    </header>
  );
}

import type { PageId, ThemeMode } from "../types";
import { IconBot, IconMenu, IconMoon, IconRefresh, IconSun } from "./Icons";

const PAGE_TITLES: Record<PageId, { title: string; subtitle: string }> = {
  overview: {
    title: "Overview",
    subtitle: "Operational resilience posture derived from executed runs",
  },
  demo: {
    title: "3-Minute Demo Workspace",
    subtitle: "Guided live walkthrough: one logical operation, one lost response, two database outcomes",
  },
  workflows: {
    title: "Workflows",
    subtitle: "Validated declarative workflow contracts & allowed targets",
  },
  experiments: {
    title: "Experiments",
    subtitle: "Controlled Playwright fault injection, live monitor & repeatability",
  },
  compare: {
    title: "Vulnerable vs Protected Comparison",
    subtitle: "Side-by-side proof of how a single lost response causes duplicate operations",
  },
  investigations: {
    title: "Autonomous Investigations",
    subtitle: "Bounded PLAN → EXECUTE → OBSERVE → VERIFY → ADAPT agent workspace",
  },
  history: {
    title: "Run History",
    subtitle: "Searchable, SQLite-persisted experiment audit log",
  },
  evidence: {
    title: "Evidence Library",
    subtitle: "Captured screenshots, sanitized network traces, console & oracle snapshots",
  },
  reports: {
    title: "Bug Reports",
    subtitle: "Verified findings separated from explanations and advisory remediation",
  },
  settings: {
    title: "Settings & Diagnostics",
    subtitle: "Backend connectivity, execution mode, and loopback target boundaries",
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
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b0e16]/95 backdrop-blur px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation"
            className="rounded-md border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:border-slate-700 lg:hidden"
          >
            <IconMenu className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500">
              <span>FAULTLINE</span>
              <span>/</span>
              <span className="text-slate-300">{meta.title}</span>
            </div>
            <h1 className="text-base font-semibold tracking-tight text-slate-100">{meta.title}</h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ${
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
            className="inline-flex items-center justify-center rounded-md border border-slate-700/80 bg-slate-900 p-1.5 text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/60"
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
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
          >
            <IconRefresh className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={onNewInvestigation}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <IconBot className="h-3.5 w-3.5" />
            <span>New Investigation</span>
          </button>
        </div>
      </div>
    </header>
  );
}

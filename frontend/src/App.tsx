import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { LoadingState } from "./components/ui/Primitives";
import { ToastProvider, useToast } from "./components/ui/Toast";
import { OverviewPage } from "./pages/OverviewPage";
import type {
  AgentSession,
  ExperimentName,
  FaultStrategyMetadata,
  HealthResponse,
  PageId,
  RunRecord,
  SandboxMode,
  UserPreferences,
  WorkflowConfig,
} from "./types";

const DemoGuidePage = lazy(() =>
  import("./pages/DemoGuidePage").then((m) => ({ default: m.DemoGuidePage }))
);
const WorkflowsPage = lazy(() =>
  import("./pages/WorkflowsPage").then((m) => ({ default: m.WorkflowsPage }))
);
const ExperimentsPage = lazy(() =>
  import("./pages/ExperimentsPage").then((m) => ({ default: m.ExperimentsPage }))
);
const ComparisonPage = lazy(() =>
  import("./pages/ComparisonPage").then((m) => ({ default: m.ComparisonPage }))
);
const InvestigationsPage = lazy(() =>
  import("./pages/InvestigationsPage").then((m) => ({ default: m.InvestigationsPage }))
);
const RunHistoryPage = lazy(() =>
  import("./pages/RunHistoryPage").then((m) => ({ default: m.RunHistoryPage }))
);
const EvidenceLibraryPage = lazy(() =>
  import("./pages/EvidenceLibraryPage").then((m) => ({ default: m.EvidenceLibraryPage }))
);
const ReportsPage = lazy(() =>
  import("./pages/ReportsPage").then((m) => ({ default: m.ReportsPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);

const PREFS_STORAGE_KEY = "faultline_ui_preferences_v1";
const NAV_STORAGE_KEY = "faultline_nav_state_v1";

const VALID_PAGES: PageId[] = [
  "overview",
  "demo",
  "workflows",
  "experiments",
  "compare",
  "investigations",
  "history",
  "evidence",
  "reports",
  "settings",
];

function loadNavState(): { page: PageId; selectedRunId: string | null } {
  try {
    const raw = window.sessionStorage.getItem(NAV_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { page?: string; selectedRunId?: string | null };
      if (parsed.page && VALID_PAGES.includes(parsed.page as PageId)) {
        return {
          page: parsed.page as PageId,
          selectedRunId: typeof parsed.selectedRunId === "string" ? parsed.selectedRunId : null,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { page: "overview", selectedRunId: null };
}

function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        theme: parsed.theme === "light" ? "light" : "dark",
        defaultWorkflowId: parsed.defaultWorkflowId || "ordering_sandbox",
        defaultSandboxMode: parsed.defaultSandboxMode === "protected" ? "protected" : "vulnerable",
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    theme: "dark",
    defaultWorkflowId: "ordering_sandbox",
    defaultSandboxMode: "vulnerable",
  };
}

function FaultlineWorkspace() {
  const { pushToast } = useToast();
  const [preferences, setPreferences] = useState<UserPreferences>(loadPreferences);
  const initialNav = useRef(loadNavState());
  const [currentPage, setCurrentPage] = useState<PageId>(initialNav.current.page);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [backendReachable, setBackendReachable] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [workflows, setWorkflows] = useState<WorkflowConfig[]>([]);
  const [experiments, setExperiments] = useState<FaultStrategyMetadata[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [sessions, setSessions] = useState<AgentSession[]>([]);

  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialNav.current.selectedRunId);
  const [launchWorkflowId, setLaunchWorkflowId] = useState(preferences.defaultWorkflowId);
  const [launchMode, setLaunchMode] = useState<SandboxMode>(preferences.defaultSandboxMode);
  const [launchExperiment, setLaunchExperiment] =
    useState<ExperimentName>("post_commit_response_loss");

  const wasDisconnectedRef = useRef(false);
  const inFlightLoadRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        NAV_STORAGE_KEY,
        JSON.stringify({ page: currentPage, selectedRunId })
      );
    } catch {
      // ignore storage errors
    }
  }, [currentPage, selectedRunId]);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (preferences.theme === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
    }
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // ignore storage errors
    }
  }, [preferences]);

  const loadWorkspaceData = useCallback(async () => {
    if (inFlightLoadRef.current) return inFlightLoadRef.current;
    const task = (async () => {
      setIsRefreshing(true);
      try {
        const [h, wfs, exps, runList, agentList] = await Promise.all([
          api.getHealth(),
          api.getWorkflows(),
          api.getExperiments(),
          api.listRuns(100),
          api.listAgentSessions(),
        ]);
        setHealth(h);
        setWorkflows(wfs);
        setExperiments(exps);
        setRuns(runList);
        setSessions(agentList);
        setBackendReachable(true);
        setConnectionError(null);
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          pushToast("Reconnected to FAULTLINE backend API", "success");
        }
      } catch (err) {
        wasDisconnectedRef.current = true;
        setBackendReachable(false);
        setHealth(null);
        setConnectionError(
          err instanceof Error
            ? `Backend API unavailable (${err.message}). Start backend at http://127.0.0.1:8000 and retry.`
            : "Backend API unavailable."
        );
      } finally {
        setIsRefreshing(false);
        inFlightLoadRef.current = null;
      }
    })();
    inFlightLoadRef.current = task;
    return task;
  }, [pushToast]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const handleSelectRun = useCallback((runId: string, destination: PageId = "experiments") => {
    setSelectedRunId(runId);
    setCurrentPage(destination);
  }, []);

  const handleLaunchWorkflow = useCallback(
    (
      workflowId: string,
      mode: SandboxMode = preferences.defaultSandboxMode,
      exp: ExperimentName = "post_commit_response_loss"
    ) => {
      setLaunchWorkflowId(workflowId);
      setLaunchMode(mode);
      setLaunchExperiment(exp);
      setCurrentPage("experiments");
    },
    [preferences.defaultSandboxMode]
  );

  const handleToggleTheme = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      theme: prev.theme === "dark" ? "light" : "dark",
    }));
  }, []);

  const handleRunsChanged = useCallback(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  return (
    <div className="flex min-h-screen bg-[#090b10] text-slate-100">
      <Sidebar
        currentPage={currentPage}
        onNavigate={setCurrentPage}
        health={health}
        backendReachable={backendReachable}
        runsCount={runs.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          currentPage={currentPage}
          backendReachable={backendReachable}
          isRefreshing={isRefreshing}
          theme={preferences.theme}
          onToggleTheme={handleToggleTheme}
          onRefresh={() => void loadWorkspaceData()}
          onNewInvestigation={() => setCurrentPage("investigations")}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {connectionError && (
          <div
            role="alert"
            className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-950/35 px-4 py-2.5 text-xs text-red-200 sm:mx-6"
          >
            <span>{connectionError}</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage("demo")}
                className="rounded border border-amber-400/50 bg-amber-950/60 px-2.5 py-1 font-medium text-amber-100 hover:bg-amber-900/60"
              >
                Open Demo Recovery
              </button>
              <button
                type="button"
                onClick={() => void loadWorkspaceData()}
                className="rounded border border-red-400/50 bg-red-950/60 px-2.5 py-1 font-medium text-red-100 hover:bg-red-900/60"
              >
                Retry Connection
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6">
          <div className="mx-auto max-w-7xl">
            {currentPage === "overview" && (
              <OverviewPage
                health={health}
                workflows={workflows}
                experiments={experiments}
                runs={runs}
                sessions={sessions}
                onNavigate={setCurrentPage}
                onSelectRun={handleSelectRun}
                onStartPreset={(wfId, exp, mode) => handleLaunchWorkflow(wfId, mode, exp)}
              />
            )}

            <Suspense fallback={<LoadingState label="Loading workspace..." />}>
              {currentPage === "demo" && (
                <DemoGuidePage
                  runs={runs}
                  workflows={workflows}
                  backendReachable={backendReachable}
                  onRetryConnection={() => void loadWorkspaceData()}
                  onRunsChanged={handleRunsChanged}
                  onSelectRun={handleSelectRun}
                  onNavigate={setCurrentPage}
                />
              )}

              {currentPage === "workflows" && (
                <WorkflowsPage workflows={workflows} onLaunchWorkflow={handleLaunchWorkflow} />
              )}

              {currentPage === "experiments" && (
                <ExperimentsPage
                  workflows={workflows}
                  experiments={experiments}
                  initialWorkflowId={launchWorkflowId}
                  initialMode={launchMode}
                  initialExperiment={launchExperiment}
                  selectedRunId={selectedRunId}
                  onSelectRunId={setSelectedRunId}
                  onRunsChanged={handleRunsChanged}
                  onNavigate={setCurrentPage}
                />
              )}

              {currentPage === "compare" && (
                <ComparisonPage
                  workflows={workflows}
                  runs={runs}
                  onRunsChanged={handleRunsChanged}
                  onOpenRun={handleSelectRun}
                />
              )}

              {currentPage === "investigations" && (
                <InvestigationsPage
                  health={health}
                  workflows={workflows}
                  sessions={sessions}
                  onRunsChanged={handleRunsChanged}
                  onSelectRun={handleSelectRun}
                />
              )}

              {currentPage === "history" && (
                <RunHistoryPage runs={runs} onSelectRun={handleSelectRun} />
              )}

              {currentPage === "evidence" && (
                <EvidenceLibraryPage
                  runs={runs}
                  workflows={workflows}
                  selectedRunId={selectedRunId}
                  onSelectRunId={setSelectedRunId}
                />
              )}

              {currentPage === "reports" && (
                <ReportsPage
                  runs={runs}
                  selectedRunId={selectedRunId}
                  onSelectRunId={setSelectedRunId}
                />
              )}

              {currentPage === "settings" && (
                <SettingsPage
                  health={health}
                  workflows={workflows}
                  experiments={experiments}
                  backendReachable={backendReachable}
                  preferences={preferences}
                  onUpdatePreferences={(next) => {
                    setPreferences(next);
                    setLaunchWorkflowId(next.defaultWorkflowId);
                    setLaunchMode(next.defaultSandboxMode);
                  }}
                  onRefresh={() => void loadWorkspaceData()}
                />
              )}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <FaultlineWorkspace />
    </ToastProvider>
  );
}

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { LoadingState } from "./components/ui/Primitives";
import { ToastProvider, useToast } from "./components/ui/Toast";
import type { ContextTabId } from "./components/workbench/WorkbenchContextPanel";
import { WorkbenchPage } from "./pages/WorkbenchPage";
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

const FindingsPage = lazy(() =>
  import("./pages/FindingsPage").then((m) => ({ default: m.FindingsPage }))
);
const WorkflowsPage = lazy(() =>
  import("./pages/WorkflowsPage").then((m) => ({ default: m.WorkflowsPage }))
);
const HistoryPage = lazy(() =>
  import("./pages/HistoryPage").then((m) => ({ default: m.HistoryPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);

const PREFS_STORAGE_KEY = "faultline_ui_preferences_v1";
const NAV_STORAGE_KEY = "faultline_nav_state_v2";

const VALID_PAGES: PageId[] = ["investigate", "findings", "workflows", "history", "settings"];

function loadNavState(): {
  page: PageId;
  selectedRunId: string | null;
  selectedSessionId: string | null;
} {
  try {
    const raw = window.sessionStorage.getItem(NAV_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        page?: string;
        selectedRunId?: string | null;
        selectedSessionId?: string | null;
      };
      if (parsed.page && VALID_PAGES.includes(parsed.page as PageId)) {
        return {
          page: parsed.page as PageId,
          selectedRunId: typeof parsed.selectedRunId === "string" ? parsed.selectedRunId : null,
          selectedSessionId:
            typeof parsed.selectedSessionId === "string" ? parsed.selectedSessionId : null,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { page: "investigate", selectedRunId: null, selectedSessionId: null };
}

function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        theme: parsed.theme === "light" ? "light" : "dark",
        defaultWorkflowId: typeof parsed.defaultWorkflowId === "string" ? parsed.defaultWorkflowId : "",
        defaultSandboxMode: parsed.defaultSandboxMode === "protected" ? "protected" : "vulnerable",
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    theme: "dark",
    defaultWorkflowId: "",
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
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialNav.current.selectedSessionId
  );
  const [initialContextTab, setInitialContextTab] = useState<ContextTabId | undefined>(undefined);
  const [workbenchResetNonce, setWorkbenchResetNonce] = useState<number>(0);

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
        JSON.stringify({ page: currentPage, selectedRunId, selectedSessionId })
      );
    } catch {
      // ignore storage errors
    }
  }, [currentPage, selectedRunId, selectedSessionId]);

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

  const handleOpenRunInWorkbench = useCallback((runId: string, tab: ContextTabId = "inspector") => {
    setSelectedRunId(runId);
    setSelectedSessionId(null);
    setInitialContextTab(tab);
    setCurrentPage("investigate");
  }, []);

  const handleOpenSessionInWorkbench = useCallback((sessionId: string) => {
    setSelectedSessionId(sessionId);
    setSelectedRunId(null);
    setInitialContextTab("inspector");
    setCurrentPage("investigate");
  }, []);

  const handleStartExperimentPreset = useCallback(
    (
      workflowId: string,
      exp: ExperimentName = "post_commit_response_loss",
      mode: SandboxMode = preferences.defaultSandboxMode
    ) => {
      setLaunchWorkflowId(workflowId);
      setLaunchExperiment(exp);
      setLaunchMode(mode);
      setSelectedRunId(null);
      setSelectedSessionId(null);
      setWorkbenchResetNonce((n) => n + 1);
      setCurrentPage("investigate");
    },
    [preferences.defaultSandboxMode]
  );

  const handleNewInvestigation = useCallback(() => {
    setSelectedRunId(null);
    setSelectedSessionId(null);
    setWorkbenchResetNonce((n) => n + 1);
    setCurrentPage("investigate");
  }, []);

  const handleToggleTheme = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      theme: prev.theme === "dark" ? "light" : "dark",
    }));
  }, []);

  const handleRunsChanged = useCallback(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const failedCount = runs.filter((r) => r.verification?.status === "failed").length;

  return (
    <div className="flex min-h-screen bg-[#0c0d10] text-slate-100">
      <Sidebar
        currentPage={currentPage}
        onNavigate={setCurrentPage}
        health={health}
        backendReachable={backendReachable}
        runsCount={runs.length}
        failedCount={failedCount}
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
          onNewInvestigation={handleNewInvestigation}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {connectionError && (
          <div
            role="alert"
            className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-red-500/40 bg-red-950/30 px-4 py-2 text-xs text-red-200 sm:mx-6"
          >
            <span>{connectionError}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage("investigate")}
                className="rounded border border-amber-400/50 bg-amber-950/50 px-2.5 py-1 font-medium text-amber-100 hover:bg-amber-900/50"
              >
                Open Workbench Recovery
              </button>
              <button
                type="button"
                onClick={() => void loadWorkspaceData()}
                className="rounded border border-red-400/50 bg-red-950/50 px-2.5 py-1 font-medium text-red-100 hover:bg-red-900/50"
              >
                Retry Connection
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-5">
          <div className="mx-auto max-w-[1440px]">
            {currentPage === "investigate" && (
              <WorkbenchPage
                health={health}
                backendReachable={backendReachable}
                workflows={workflows}
                experiments={experiments}
                runs={runs}
                sessions={sessions}
                initialWorkflowId={launchWorkflowId}
                initialMode={launchMode}
                initialExperiment={launchExperiment}
                selectedRunId={selectedRunId}
                selectedSessionId={selectedSessionId}
                initialContextTab={initialContextTab}
                resetNonce={workbenchResetNonce}
                onSelectRunId={setSelectedRunId}
                onSelectSessionId={setSelectedSessionId}
                onRunsChanged={handleRunsChanged}
                onRetryConnection={() => void loadWorkspaceData()}
              />
            )}

            <Suspense fallback={<LoadingState label="Loading workspace..." />}>
              {currentPage === "findings" && (
                <FindingsPage
                  workflows={workflows}
                  experiments={experiments}
                  runs={runs}
                  onOpenRun={handleOpenRunInWorkbench}
                  onStartExperiment={handleStartExperimentPreset}
                />
              )}

              {currentPage === "workflows" && (
                <WorkflowsPage
                  workflows={workflows}
                  onLaunchWorkflow={(wfId, mode, exp) =>
                    handleStartExperimentPreset(wfId, exp, mode)
                  }
                />
              )}

              {currentPage === "history" && (
                <HistoryPage
                  runs={runs}
                  sessions={sessions}
                  onOpenRun={handleOpenRunInWorkbench}
                  onOpenSession={handleOpenSessionInWorkbench}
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

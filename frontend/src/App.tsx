import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { ComparisonPage } from "./pages/ComparisonPage";
import { EvidenceLibraryPage } from "./pages/EvidenceLibraryPage";
import { ExperimentsPage } from "./pages/ExperimentsPage";
import { InvestigationsPage } from "./pages/InvestigationsPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ReportsPage } from "./pages/ReportsPage";
import { RunHistoryPage } from "./pages/RunHistoryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { WorkflowsPage } from "./pages/WorkflowsPage";
import type {
  AgentSession,
  ExperimentName,
  FaultStrategyMetadata,
  HealthResponse,
  PageId,
  RunRecord,
  SandboxMode,
  WorkflowConfig,
} from "./types";

export default function App() {
  const [currentPage, setCurrentPage] = useState<PageId>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [backendReachable, setBackendReachable] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [workflows, setWorkflows] = useState<WorkflowConfig[]>([]);
  const [experiments, setExperiments] = useState<FaultStrategyMetadata[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [sessions, setSessions] = useState<AgentSession[]>([]);

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [launchWorkflowId, setLaunchWorkflowId] = useState("ordering_sandbox");
  const [launchMode, setLaunchMode] = useState<SandboxMode>("vulnerable");
  const [launchExperiment, setLaunchExperiment] =
    useState<ExperimentName>("post_commit_response_loss");

  const loadWorkspaceData = useCallback(async () => {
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
    } catch (err) {
      setBackendReachable(false);
      setHealth(null);
      setConnectionError(
        err instanceof Error
          ? `Backend API unavailable (${err.message}). Start backend at http://127.0.0.1:8000 and retry.`
          : "Backend API unavailable."
      );
    } finally {
      setIsRefreshing(false);
    }
  }, []);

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
      mode: SandboxMode = "vulnerable",
      exp: ExperimentName = "post_commit_response_loss"
    ) => {
      setLaunchWorkflowId(workflowId);
      setLaunchMode(mode);
      setLaunchExperiment(exp);
      setCurrentPage("experiments");
    },
    []
  );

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
            <button
              type="button"
              onClick={() => void loadWorkspaceData()}
              className="rounded border border-red-400/50 bg-red-950/60 px-2.5 py-1 font-medium text-red-100 hover:bg-red-900/60"
            >
              Retry Connection
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6">
          <div className="mx-auto max-w-7xl">
            {currentPage === "overview" && (
              <OverviewPage
                health={health}
                workflows={workflows}
                runs={runs}
                sessions={sessions}
                onNavigate={setCurrentPage}
                onSelectRun={handleSelectRun}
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
                onRunsChanged={() => void loadWorkspaceData()}
                onNavigate={setCurrentPage}
              />
            )}

            {currentPage === "compare" && (
              <ComparisonPage
                workflows={workflows}
                runs={runs}
                onRunsChanged={() => void loadWorkspaceData()}
              />
            )}

            {currentPage === "investigations" && (
              <InvestigationsPage
                health={health}
                workflows={workflows}
                sessions={sessions}
                onRunsChanged={() => void loadWorkspaceData()}
                onSelectRun={handleSelectRun}
              />
            )}

            {currentPage === "history" && (
              <RunHistoryPage runs={runs} onSelectRun={handleSelectRun} />
            )}

            {currentPage === "evidence" && (
              <EvidenceLibraryPage
                runs={runs}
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
                backendReachable={backendReachable}
                onRefresh={() => void loadWorkspaceData()}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

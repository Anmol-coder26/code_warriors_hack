import { ModeBadge } from "../StatusBadge";
import { Button } from "../ui/Primitives";
import { IconBot, IconPlay } from "../Icons";
import type {
  ExperimentName,
  FaultStrategyMetadata,
  HealthResponse,
  SandboxMode,
  WorkflowConfig,
} from "../../types";

export interface WorkbenchConfigRailProps {
  modeType: "experiment" | "agent";
  onChangeModeType: (m: "experiment" | "agent") => void;
  workflows: WorkflowConfig[];
  workflowId: string;
  onChangeWorkflowId: (id: string) => void;
  sandboxMode: SandboxMode;
  onChangeSandboxMode: (m: SandboxMode) => void;
  experiments: FaultStrategyMetadata[];
  experiment: ExperimentName;
  onChangeExperiment: (exp: ExperimentName) => void;
  dynamicInputs: Record<string, string | number>;
  onChangeDynamicInput: (key: string, val: string | number) => void;
  delayMs: number;
  onChangeDelayMs: (ms: number) => void;
  objective: string;
  onChangeObjective: (val: string) => void;
  maxIterations: number;
  onChangeMaxIterations: (n: number) => void;
  maxExperiments: number;
  onChangeMaxExperiments: (n: number) => void;
  validationError: string | null;
  launchError: string | null;
  isBusy: boolean;
  health: HealthResponse | null;
  backendReachable: boolean;
  hasRecordedSnapshot: boolean;
  onLaunchExperiment: () => void;
  onLaunchAgent: () => void;
  onLoadRecordedSnapshot: () => void;
}

const KNOWN_PRESET_OPTIONS: Record<string, string[]> = {
  item_name: ["Mechanical Keyboard", "USB-C Dock", "NVMe SSD 1TB", "Ergonomic Mouse"],
  slot_name: ["GPU Cluster Node 1", "Conference Room A", "Lab Bench 04"],
};

export function WorkbenchConfigRail({
  modeType,
  onChangeModeType,
  workflows,
  workflowId,
  onChangeWorkflowId,
  sandboxMode,
  onChangeSandboxMode,
  experiments,
  experiment,
  onChangeExperiment,
  dynamicInputs,
  onChangeDynamicInput,
  delayMs,
  onChangeDelayMs,
  objective,
  onChangeObjective,
  maxIterations,
  onChangeMaxIterations,
  maxExperiments,
  onChangeMaxExperiments,
  validationError,
  launchError,
  isBusy,
  health,
  backendReachable,
  hasRecordedSnapshot,
  onLaunchExperiment,
  onLaunchAgent,
  onLoadRecordedSnapshot,
}: WorkbenchConfigRailProps) {
  const activeWorkflow = workflows.find((w) => w.workflow_id === workflowId) ?? workflows[0] ?? null;
  const supportedModes =
    activeWorkflow?.supported_modes && activeWorkflow.supported_modes.length > 0
      ? activeWorkflow.supported_modes
      : (["vulnerable", "protected"] as SandboxMode[]);
  const supportedFaults =
    activeWorkflow?.supported_faults && activeWorkflow.supported_faults.length > 0
      ? activeWorkflow.supported_faults
      : experiments.map((e) => e.name);
  const filteredExperiments = experiments.filter((e) => supportedFaults.includes(e.name));
  const selectedExpMeta = experiments.find((e) => e.name === experiment);
  const primaryInvariant = activeWorkflow?.business_invariants[0] ?? null;

  return (
    <aside
      className="rounded border border-[#242832] bg-[#14171d] p-4 space-y-4"
      aria-label="Investigation Configuration"
    >
      <div className="flex items-center justify-between">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          Investigation Setup
        </h2>
        <span className="font-mono text-[10px] text-slate-500">
          {workflows.length} workflow{workflows.length === 1 ? "" : "s"}
        </span>
      </div>

      {/* Mode Switch: Single Fault vs Autonomous Agent */}
      <div
        className="grid grid-cols-2 rounded border border-[#242832] bg-[#0a0b0e] p-0.5 text-xs"
        role="tablist"
        aria-label="Execution mode"
      >
        <button
          type="button"
          role="tab"
          aria-selected={modeType === "experiment"}
          onClick={() => onChangeModeType("experiment")}
          data-testid="mode-tab-experiment"
          className={`rounded px-2 py-1.5 text-xs font-medium transition ${
            modeType === "experiment"
              ? "bg-[#1a1e26] text-slate-100"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          Single Fault
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={modeType === "agent"}
          onClick={() => onChangeModeType("agent")}
          data-testid="mode-tab-agent"
          className={`rounded px-2 py-1.5 text-xs font-medium transition ${
            modeType === "agent"
              ? "bg-[#1a1e26] text-slate-100"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          Autonomous Agent
        </button>
      </div>

      {/* Dynamic Workflow Discovery Selector */}
      <div>
        <label htmlFor="wb-workflow-select" className="mb-1 block text-xs text-slate-400">
          Authorized Target Workflow
        </label>
        <select
          id="wb-workflow-select"
          value={workflowId}
          onChange={(e) => onChangeWorkflowId(e.target.value)}
          disabled={workflows.length === 0 || isBusy}
          className="w-full rounded border border-[#323846] bg-[#0a0b0e] px-2.5 py-2 text-xs text-slate-100 focus:border-[#5b8def] focus:outline-none"
        >
          {workflows.length === 0 ? (
            <option value="">Discovering workflows...</option>
          ) : (
            workflows.map((wf) => (
              <option key={wf.workflow_id} value={wf.workflow_id}>
                {wf.name} ({wf.workflow_id})
              </option>
            ))
          )}
        </select>

        {activeWorkflow && (
          <div className="mt-2 rounded border border-[#242832] bg-[#0a0b0e] p-2.5 text-[11px] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase text-slate-500">
                Primary Invariant
              </span>
              <span className="font-mono text-[10px] text-emerald-400">
                {activeWorkflow.allowed_origins[0]}
              </span>
            </div>
            <div className="text-slate-300 leading-snug">
              {primaryInvariant?.description ?? "Declared workflow invariant check"}
            </div>
            {primaryInvariant && (
              <div className="font-mono text-[10px] text-[#8ab4ff]">
                {primaryInvariant.invariant_id} ({primaryInvariant.expected_min_count}..
                {primaryInvariant.expected_max_count})
              </div>
            )}
          </div>
        )}
      </div>

      {/* Supported Modes */}
      <div>
        <span className="mb-1 block text-xs text-slate-400">Target Mode</span>
        <div className="grid grid-cols-2 gap-1.5">
          {supportedModes.map((m) => (
            <button
              key={m}
              type="button"
              disabled={isBusy}
              onClick={() => onChangeSandboxMode(m)}
              className={`rounded border px-2.5 py-1.5 text-xs font-medium transition ${
                sandboxMode === m
                  ? m === "vulnerable"
                    ? "border-red-500/50 bg-red-950/30 text-red-200"
                    : "border-emerald-500/50 bg-emerald-950/30 text-emerald-200"
                  : "border-[#242832] bg-[#0a0b0e] text-slate-400 hover:border-[#323846]"
              }`}
            >
              {m === "vulnerable" ? "Vulnerable" : "Protected"}
            </button>
          ))}
        </div>
      </div>

      {modeType === "experiment" ? (
        <>
          {/* Fault Strategy */}
          <div>
            <label htmlFor="wb-strategy-select" className="mb-1 block text-xs text-slate-400">
              Controlled Fault Strategy
            </label>
            <select
              id="wb-strategy-select"
              value={experiment}
              disabled={isBusy || filteredExperiments.length === 0}
              onChange={(e) => onChangeExperiment(e.target.value as ExperimentName)}
              className="w-full rounded border border-[#323846] bg-[#0a0b0e] px-2.5 py-2 text-xs text-slate-100 focus:border-[#5b8def] focus:outline-none"
            >
              {(filteredExperiments.length > 0 ? filteredExperiments : experiments).map((e) => (
                <option key={e.name} value={e.name}>
                  {e.title}
                </option>
              ))}
            </select>
            {selectedExpMeta && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                {selectedExpMeta.description}
              </p>
            )}
          </div>

          {experiment === "delayed_response" && (
            <div>
              <label htmlFor="wb-delay-ms" className="mb-1 block text-xs text-slate-400">
                Response Delay (ms)
              </label>
              <input
                id="wb-delay-ms"
                type="number"
                min={250}
                max={10000}
                step={250}
                value={delayMs}
                onChange={(e) => onChangeDelayMs(Math.max(250, Number(e.target.value) || 2500))}
                className="w-full rounded border border-[#323846] bg-[#0a0b0e] px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
          )}

          {/* Dynamic Declarative Workflow Inputs */}
          {Object.keys(dynamicInputs).length > 0 && (
            <div
              className="space-y-2 rounded border border-[#242832] bg-[#0a0b0e] p-2.5"
              data-testid="dynamic-workflow-inputs"
            >
              <div className="flex items-center justify-between font-mono text-[10px] uppercase text-slate-500">
                <span>Workflow Parameters</span>
                <ModeBadge mode={sandboxMode} />
              </div>
              {Object.entries(dynamicInputs).map(([key, val]) => {
                const presets = KNOWN_PRESET_OPTIONS[key];
                const isNumber = typeof val === "number";
                return (
                  <div key={key}>
                    <label
                      htmlFor={`dyn-input-${key}`}
                      className="mb-1 block font-mono text-[10px] text-slate-400"
                    >
                      {key}
                    </label>
                    {presets ? (
                      <select
                        id={`dyn-input-${key}`}
                        aria-label={key}
                        value={String(val)}
                        disabled={isBusy}
                        onChange={(e) => onChangeDynamicInput(key, e.target.value)}
                        className="w-full rounded border border-[#323846] bg-[#14171d] px-2 py-1.5 text-xs text-slate-100"
                      >
                        {!presets.includes(String(val)) && (
                          <option value={String(val)}>{String(val)}</option>
                        )}
                        {presets.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`dyn-input-${key}`}
                        aria-label={key}
                        type={isNumber ? "number" : "text"}
                        min={isNumber ? 1 : undefined}
                        value={val}
                        disabled={isBusy}
                        onChange={(e) =>
                          onChangeDynamicInput(
                            key,
                            isNumber ? Number(e.target.value) : e.target.value
                          )
                        }
                        className="w-full rounded border border-[#323846] bg-[#14171d] px-2 py-1.5 text-xs text-slate-100"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {(validationError || launchError) && (
            <div
              role="alert"
              className="rounded border border-red-500/40 bg-red-950/30 p-2.5 text-xs text-red-200"
            >
              {validationError ?? launchError}
            </div>
          )}

          <Button
            variant="primary"
            disabled={isBusy || !backendReachable || !activeWorkflow || Boolean(validationError)}
            onClick={onLaunchExperiment}
            data-testid="launch-investigation-btn"
            className="w-full py-2"
          >
            <IconPlay className="h-3.5 w-3.5" />
            <span>{isBusy ? "Running Experiment..." : "Run Investigation"}</span>
          </Button>
        </>
      ) : (
        <>
          <div>
            <label htmlFor="wb-agent-objective" className="mb-1 block text-xs text-slate-400">
              Investigation Objective
            </label>
            <textarea
              id="wb-agent-objective"
              rows={3}
              value={objective}
              disabled={isBusy}
              onChange={(e) => onChangeObjective(e.target.value)}
              className="w-full rounded border border-[#323846] bg-[#0a0b0e] p-2 text-xs text-slate-100 focus:border-[#5b8def] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="wb-agent-iters" className="mb-1 block text-xs text-slate-400">
                Max Iterations
              </label>
              <input
                id="wb-agent-iters"
                type="number"
                min={1}
                max={10}
                value={maxIterations}
                disabled={isBusy}
                onChange={(e) =>
                  onChangeMaxIterations(Math.min(10, Math.max(1, Number(e.target.value) || 6)))
                }
                className="w-full rounded border border-[#323846] bg-[#0a0b0e] px-2 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="wb-agent-budget" className="mb-1 block text-xs text-slate-400">
                Max Experiments
              </label>
              <input
                id="wb-agent-budget"
                type="number"
                min={1}
                max={6}
                value={maxExperiments}
                disabled={isBusy}
                onChange={(e) =>
                  onChangeMaxExperiments(Math.min(6, Math.max(1, Number(e.target.value) || 4)))
                }
                className="w-full rounded border border-[#323846] bg-[#0a0b0e] px-2 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="rounded border border-[#242832] bg-[#0a0b0e] p-2.5 text-[11px] text-slate-400">
            Planner:{" "}
            <span className="font-mono text-slate-200">
              {health?.execution_mode === "llm_agent"
                ? "LIVE GEMINI AGENT"
                : "RULE-BASED PLANNER (GEMINI_API_KEY unset)"}
            </span>
          </div>

          {(validationError || launchError) && (
            <div
              role="alert"
              className="rounded border border-red-500/40 bg-red-950/30 p-2.5 text-xs text-red-200"
            >
              {validationError ?? launchError}
            </div>
          )}

          <Button
            variant="primary"
            disabled={isBusy || !backendReachable || !activeWorkflow || Boolean(validationError)}
            onClick={onLaunchAgent}
            data-testid="launch-agent-btn"
            className="w-full py-2"
          >
            <IconBot className="h-3.5 w-3.5" />
            <span>{isBusy ? "Agent Investigating..." : "Start Bounded Investigation"}</span>
          </Button>
        </>
      )}

      {/* Offline / Explicit Historical Recovery Link */}
      {hasRecordedSnapshot && !backendReachable && (
        <div className="border-t border-[#242832] pt-3">
          <button
            type="button"
            onClick={onLoadRecordedSnapshot}
            data-testid="load-recorded-snapshot-btn"
            className="w-full rounded border border-amber-500/40 bg-amber-950/20 px-2.5 py-2 text-left text-[11px] text-amber-200 hover:bg-amber-950/35"
          >
            <div className="font-mono font-semibold">Backend Offline — Load Recorded Snapshot</div>
            <div className="text-[10px] text-amber-300/80">
              Opens explicitly labeled historical runs from local browser cache.
            </div>
          </button>
        </div>
      )}
    </aside>
  );
}

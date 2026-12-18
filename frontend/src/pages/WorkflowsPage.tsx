import { useEffect, useState } from "react";
import type { ExperimentName, SandboxMode, WorkflowConfig } from "../types";
import { IconPlay } from "../components/Icons";

interface WorkflowsPageProps {
  workflows: WorkflowConfig[];
  onLaunchWorkflow: (workflowId: string, mode?: SandboxMode, experiment?: ExperimentName) => void;
}

export function WorkflowsPage({ workflows, onLaunchWorkflow }: WorkflowsPageProps) {
  const [selectedId, setSelectedId] = useState<string>("");

  useEffect(() => {
    if (!selectedId && workflows.length > 0) {
      setSelectedId(workflows[0].workflow_id);
    }
  }, [workflows, selectedId]);

  const selected = workflows.find((w) => w.workflow_id === selectedId) ?? workflows[0] ?? null;

  if (workflows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/60 p-10 text-center">
        <h2 className="text-sm font-semibold text-slate-200">No Workflows Loaded</h2>
        <p className="mt-1.5 text-xs text-slate-400">
          Ensure the backend API is running at <span className="font-mono">http://127.0.0.1:8000</span>{" "}
          to retrieve validated workflows from <span className="font-mono">GET /api/workflows</span>.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Workflow List */}
      <div className="space-y-3 lg:col-span-4">
        <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Authorized Workflows ({workflows.length})
          </h2>
          <p className="mt-1 text-[11px] text-slate-500">
            Declarative contracts restricted strictly to loopback sandbox targets.
          </p>
          <div className="mt-3 space-y-2.5">
            {workflows.map((wf) => {
              const active = selected?.workflow_id === wf.workflow_id;
              return (
                <button
                  key={wf.workflow_id}
                  type="button"
                  onClick={() => setSelectedId(wf.workflow_id)}
                  className={`w-full rounded-lg border p-3.5 text-left transition ${
                    active
                      ? "border-sky-500/60 bg-slate-900/90"
                      : "border-slate-800 bg-[#090b10] hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{wf.name}</span>
                    <span className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                      {wf.is_reference_fixture ? "fixture" : "local"}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-sky-400">{wf.workflow_id}</div>
                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-400">{wf.description}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Selected Workflow Inspector */}
      {selected && (
        <div className="space-y-5 lg:col-span-8">
          <div className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-100">{selected.name}</h2>
                  <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-xs text-sky-300">
                    {selected.workflow_id}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400">{selected.description}</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onLaunchWorkflow(
                    selected.workflow_id,
                    selected.supported_modes[0] ?? "vulnerable",
                    selected.supported_faults[0] ?? "post_commit_response_loss"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                <IconPlay className="h-3.5 w-3.5" />
                <span>Test This Workflow</span>
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-slate-800 bg-[#090b10] p-3">
                <div className="text-[11px] uppercase text-slate-500">Target URL Template</div>
                <div className="mt-1 font-mono text-xs text-slate-200 break-all">
                  {selected.target_url_template}
                </div>
              </div>
              <div className="rounded-md border border-slate-800 bg-[#090b10] p-3">
                <div className="text-[11px] uppercase text-slate-500">Allowed Loopback Origins</div>
                <div className="mt-1 font-mono text-xs text-emerald-300">
                  {selected.allowed_origins.join(", ")}
                </div>
              </div>
              <div className="rounded-md border border-slate-800 bg-[#090b10] p-3">
                <div className="text-[11px] uppercase text-slate-500">Primary Mutation Request</div>
                <div className="mt-1 font-mono text-xs text-slate-200">
                  {selected.mutation_request.method}{" "}
                  {selected.mutation_request.url_pattern_template}
                </div>
              </div>
              <div className="rounded-md border border-slate-800 bg-[#090b10] p-3">
                <div className="text-[11px] uppercase text-slate-500">
                  Independent Oracle Verification
                </div>
                <div className="mt-1 font-mono text-xs text-slate-200 break-all">
                  {selected.oracle_endpoint_template}
                </div>
              </div>
            </div>

            <div className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Verification Invariants
              </h3>
              <div className="mt-2 space-y-2">
                {selected.business_invariants.map((inv) => (
                  <div
                    key={inv.invariant_id}
                    className="rounded-md border border-slate-800 bg-[#090b10] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-sky-300">
                        {inv.invariant_id}
                      </span>
                      <span className="font-mono text-slate-400">
                        allowed count: {inv.expected_min_count}..{inv.expected_max_count}{" "}
                        {inv.subject_label}(s)
                      </span>
                    </div>
                    <p className="mt-1 text-slate-400">{inv.description}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Supported Fault Strategies ({selected.supported_faults.length})
                </h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selected.supported_faults.map((f) => (
                    <span
                      key={f}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300"
                    >
                      {f}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Modes & Execution Limits
                </h3>
                <div className="mt-2 space-y-1 text-xs text-slate-400">
                  <div>
                    Modes:{" "}
                    <span className="font-mono text-slate-200">
                      {selected.supported_modes.join(", ")}
                    </span>
                  </div>
                  <div>
                    Timeout: <span className="font-mono text-slate-200">{selected.timeout_ms}ms</span>{" "}
                    | Max retries:{" "}
                    <span className="font-mono text-slate-200">
                      {selected.max_permitted_retries}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">{selected.cleanup_notes}</div>
                </div>
              </div>
            </div>

            <div className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Allowlisted Browser Prepare Steps ({selected.prepare_steps.length})
              </h3>
              <div className="mt-2 space-y-1.5">
                {selected.prepare_steps.map((step, i) => (
                  <div
                    key={`${step.action}-${i}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-[#090b10] px-3 py-2 font-mono text-[11px]"
                  >
                    <span className="text-slate-200">
                      {i + 1}. {step.action.toUpperCase()} {step.selector ?? ""}
                    </span>
                    <span className="text-slate-500">
                      {step.input_key ? `input:${step.input_key}` : step.label ?? ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

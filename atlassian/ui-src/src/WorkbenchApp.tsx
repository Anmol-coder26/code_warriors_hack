import React, { useCallback, useEffect, useState } from "react";
import { invokeForgeResolver, openJiraUrl } from "./bridge";
import {
  ForgeInvestigationRecord,
  InvestigationDetail,
  JiraBugLinkRecord,
} from "./types";

interface WorkbenchPayload {
  installation_id: string;
  investigations: ForgeInvestigationRecord[];
  bug_links: JiraBugLinkRecord[];
  workflows: Array<{
    workflow_id: string;
    name: string;
    description: string;
    supported_modes: string[];
    supported_faults: string[];
  }>;
}

export const WorkbenchApp: React.FC = () => {
  const [data, setData] = useState<WorkbenchPayload | null>(null);
  const [selected, setSelected] = useState<InvestigationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadWorkbench = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await invokeForgeResolver<WorkbenchPayload>("getWorkbenchSummary");
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkbench();
  }, [loadWorkbench]);

  const inspectInvestigation = async (invId: string) => {
    try {
      const detail = await invokeForgeResolver<InvestigationDetail>("getInvestigationStatus", {
        investigationId: invId,
      });
      setSelected(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (loading) {
    return <div className="p-6 text-xs text-slate-600">Loading Jira installation workbench...</div>;
  }

  return (
    <div className="min-h-screen bg-[#F7F8F9] p-6 text-xs text-[#172B4D]">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-white px-4 py-3">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              FAULTLINE — Jira Release Confidence Workbench
            </h1>
            <p className="text-xs text-slate-500">
              Tenant-isolated fault-injection investigations, database oracle verification, and linked bug tracking
              (Installation: <code>{data?.installation_id ?? "unknown"}</code>).
            </p>
          </div>
          <button
            type="button"
            onClick={loadWorkbench}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium hover:bg-slate-100"
          >
            Refresh Workbench
          </button>
        </header>

        {error && (
          <div className="rounded border border-red-300 bg-red-50 p-3 text-red-800">{error}</div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="lg:col-span-7 rounded border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Issue-Linked Investigations ({data?.investigations.length ?? 0})
            </h2>

            {!data || data.investigations.length === 0 ? (
              <div className="rounded border border-dashed border-slate-300 p-6 text-center space-y-2">
                <p className="font-medium text-slate-800">
                  No investigations executed in this Jira installation yet.
                </p>
                <p className="text-slate-500">
                  Open any Jira issue with acceptance criteria, click <strong>FAULTLINE Release Confidence</strong> in the
                  issue panel, or ask the <strong>FAULTLINE Rovo Agent</strong> to evaluate retry safety.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 font-mono text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-2">Jira Issue</th>
                      <th className="py-2 pr-2">Workflow / Mode</th>
                      <th className="py-2 pr-2">Strategy</th>
                      <th className="py-2 pr-2">DB Verification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.investigations.map((inv) => {
                      const ver = inv.run?.verification;
                      return (
                        <tr
                          key={inv.investigation_id}
                          onClick={() => inspectInvestigation(inv.investigation_id)}
                          className="cursor-pointer hover:bg-slate-50"
                        >
                          <td className="py-2 pr-2 font-mono font-semibold text-blue-700">
                            {inv.issue_key}
                          </td>
                          <td className="py-2 pr-2 font-mono">
                            {inv.workflow_id} ({inv.sandbox_mode})
                          </td>
                          <td className="py-2 pr-2 font-mono">{inv.experiment}</td>
                          <td className="py-2 pr-2 font-mono">
                            {ver ? `${ver.status.toUpperCase()} (${ver.actual_count}/${ver.expected_max_count})` : inv.run?.lifecycle_status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="lg:col-span-5 space-y-4">
            <div className="rounded border border-slate-200 bg-white p-4 space-y-2">
              <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Registered Authorized Sandbox Workflows ({data?.workflows.length ?? 0})
              </h2>
              {(data?.workflows ?? []).map((wf) => (
                <div key={wf.workflow_id} className="rounded border border-slate-200 bg-slate-50 p-2.5">
                  <div className="font-semibold text-slate-900">
                    {wf.name} <span className="font-mono text-[10px] text-slate-500">({wf.workflow_id})</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">{wf.description}</p>
                </div>
              ))}
            </div>

            {selected && (
              <div className="rounded border border-slate-200 bg-white p-4 space-y-2">
                <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Selected Investigation · {selected.investigation.issue_key}
                </h2>
                <div className="font-mono text-[11px]">
                  Confidence: <strong>{selected.release_confidence.status}</strong>
                </div>
                {selected.report && (
                  <p className="text-[11px] text-slate-700">{selected.report.observed_behaviour}</p>
                )}
                {selected.linked_bug && (
                  <button
                    type="button"
                    onClick={() => openJiraUrl(selected.linked_bug?.bug_issue_url ?? `/browse/${selected.linked_bug?.bug_issue_key}`)}
                    className="rounded border border-blue-200 bg-blue-50 px-2 py-1 font-mono text-[11px] text-blue-700"
                  >
                    Linked Bug: {selected.linked_bug.bug_issue_key}
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

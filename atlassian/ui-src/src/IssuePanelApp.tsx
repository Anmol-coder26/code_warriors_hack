import React, { useCallback, useEffect, useState } from "react";
import { getForgeContext, invokeForgeResolver, openJiraUrl } from "./bridge";
import {
  BugPreviewResponse,
  EvidenceItem,
  InvestigationDetail,
  JiraBugLinkRecord,
  JiraIssueDetails,
  ReleaseConfidenceAssessment,
  RequirementMappingResult,
} from "./types";

interface ContextBundle {
  issue: JiraIssueDetails;
  mapping: RequirementMappingResult;
  issue_history: {
    investigations: Array<InvestigationDetail["investigation"]>;
    release_confidence: ReleaseConfidenceAssessment;
    bug_links: JiraBugLinkRecord[];
  };
}

const CONFIDENCE_STYLE: Record<string, string> = {
  "VERIFIED FOR TESTED CONDITIONS": "border-emerald-300 bg-emerald-50 text-emerald-800",
  "INVARIANT VIOLATED": "border-red-300 bg-red-50 text-red-800",
  INCONCLUSIVE: "border-amber-300 bg-amber-50 text-amber-800",
  "NOT TESTED": "border-slate-300 bg-slate-50 text-slate-700",
};

const TERMINAL_RUN_STATES = new Set(["completed", "failed", "blocked", "inconclusive", "error"]);

export const IssuePanelApp: React.FC = () => {
  const [issueKey, setIssueKey] = useState<string | null>(null);
  const [bundle, setBundle] = useState<ContextBundle | null>(null);
  const [activeDetail, setActiveDetail] = useState<InvestigationDetail | null>(null);
  const [sandboxMode, setSandboxMode] = useState<"vulnerable" | "protected">("vulnerable");
  const [selectedExperiment, setSelectedExperiment] = useState<string>("post_commit_response_loss");
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [shotCache, setShotCache] = useState<Record<string, string>>({});
  const [reproResult, setReproResult] = useState<Record<string, unknown> | null>(null);
  const [bugPreview, setBugPreview] = useState<BugPreviewResponse | null>(null);
  const [publishingBug, setPublishingBug] = useState(false);

  const loadIssueContext = useCallback(async (targetKey: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await invokeForgeResolver<ContextBundle>("getIssueInvestigationContext", {
        issueKey: targetKey,
      });
      setBundle(data);
      if (data.mapping.recommended_experiment) {
        setSelectedExperiment(data.mapping.recommended_experiment);
      }
      const latestInv = data.issue_history.investigations[0];
      if (latestInv) {
        const detail = await invokeForgeResolver<InvestigationDetail>("getInvestigationStatus", {
          investigationId: latestInv.investigation_id,
        });
        setActiveDetail(detail);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    getForgeContext().then((ctx) => {
      if (ctx.issueKey) {
        setIssueKey(ctx.issueKey);
        loadIssueContext(ctx.issueKey);
      } else {
        setLoading(false);
        setError("Open this panel inside a Jira issue to inspect its acceptance criteria.");
      }
    });
  }, [loadIssueContext]);

  const pollInvestigation = useCallback(
    async (investigationId: string) => {
      let attempts = 0;
      const poll = async () => {
        attempts += 1;
        try {
          const detail = await invokeForgeResolver<InvestigationDetail>("getInvestigationStatus", {
            investigationId,
          });
          setActiveDetail(detail);
          if (TERMINAL_RUN_STATES.has(detail.run.lifecycle_status) || attempts >= 40) {
            setRunning(false);
            if (issueKey) {
              const refreshed = await invokeForgeResolver<ContextBundle>(
                "getIssueInvestigationContext",
                { issueKey }
              );
              setBundle(refreshed);
            }
            return;
          }
          window.setTimeout(poll, 1500);
        } catch (err) {
          setRunning(false);
          setError(err instanceof Error ? err.message : String(err));
        }
      };
      window.setTimeout(poll, 1200);
    },
    [issueKey]
  );

  const handleRunApproved = async () => {
    if (!bundle?.issue || !bundle.mapping.recommended_workflow_id || running) return;
    setRunning(true);
    setError(null);
    setReproResult(null);
    setStatusMessage("Approved mapping dispatched to FAULTLINE remote Playwright runner...");
    try {
      const detail = await invokeForgeResolver<InvestigationDetail>("startInvestigation", {
        issueKey: bundle.issue.issue_key,
        workflowId: bundle.mapping.recommended_workflow_id,
        sandboxMode,
        experiment: selectedExperiment,
        inputs: bundle.mapping.recommended_inputs,
        wait: false,
      });
      setActiveDetail(detail);
      pollInvestigation(detail.investigation.investigation_id);
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCompareProtected = async () => {
    if (!activeDetail || running) return;
    setRunning(true);
    setError(null);
    setStatusMessage("Executing equivalent Protected idempotent comparison...");
    try {
      const prot = await invokeForgeResolver<InvestigationDetail>("compareProtectedExecution", {
        investigationId: activeDetail.investigation.investigation_id,
      });
      setActiveDetail(prot);
      setStatusMessage("Protected comparison finished.");
      if (issueKey) await loadIssueContext(issueKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleReproduce = async () => {
    if (!activeDetail || running) return;
    setRunning(true);
    setError(null);
    setStatusMessage("Running repeatability check (2x)...");
    try {
      const rep = await invokeForgeResolver<Record<string, unknown>>("reproduceFinding", {
        investigationId: activeDetail.investigation.investigation_id,
        repeatCount: 2,
        compareProtected: false,
      });
      setReproResult(rep);
      setStatusMessage("Reproducibility check completed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleLoadEvidence = async (ev: EvidenceItem) => {
    if (!activeDetail || ev.kind !== "screenshot") return;
    try {
      const res = await invokeForgeResolver<{ data_uri?: string }>("inspectEvidenceContent", {
        investigationId: activeDetail.investigation.investigation_id,
        evidenceId: ev.evidence_id,
      });
      if (res.data_uri) {
        setShotCache((prev) => ({ ...prev, [ev.evidence_id]: res.data_uri! }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenBugPreview = async (allowDuplicate = false) => {
    if (!activeDetail) return;
    setError(null);
    try {
      const prev = await invokeForgeResolver<BugPreviewResponse>("previewJiraBug", {
        investigationId: activeDetail.investigation.investigation_id,
        allowDuplicate,
      });
      setBugPreview(prev);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmCreateBug = async () => {
    if (!bugPreview || publishingBug) return;
    setPublishingBug(true);
    setError(null);
    try {
      const res = await invokeForgeResolver<{
        created: boolean;
        bug_issue_key?: string;
        bug_issue_url?: string;
        reason?: string;
      }>("publishJiraBug", {
        investigationId: bugPreview.investigation_id,
        confirmPublish: true,
        allowDuplicate: Boolean(bugPreview.existing_bug),
      });
      if (res.created && res.bug_issue_key) {
        setStatusMessage(`Created linked Jira bug ${res.bug_issue_key} without modifying ${bugPreview.source_issue_key}.`);
        setBugPreview(null);
        if (issueKey) await loadIssueContext(issueKey);
      } else {
        setError(res.reason ?? "Bug creation declined.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishingBug(false);
    }
  };

  if (loading) {
    return (
      <div className="p-4 text-xs text-slate-600">
        Inspecting Jira issue requirements and FAULTLINE invariant registry...
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <div className="m-3 rounded border border-red-300 bg-red-50 p-3 text-xs text-red-800">
        {error}
      </div>
    );
  }

  if (!bundle) return null;

  const { mapping } = bundle;
  const confidence = activeDetail?.release_confidence ?? bundle.issue_history.release_confidence;
  const ver = activeDetail?.run.verification;
  const screenshots = (activeDetail?.evidence ?? []).filter((e) => e.kind === "screenshot");

  return (
    <div className="space-y-3 p-3 text-xs text-[#172B4D]">
      {/* Release Confidence Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold text-slate-600">
            {bundle.issue.issue_key}
          </span>
          <span
            data-testid="confidence-badge"
            className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
              CONFIDENCE_STYLE[confidence.status] ?? CONFIDENCE_STYLE["NOT TESTED"]
            }`}
          >
            {confidence.status}
          </span>
        </div>
        <button
          type="button"
          onClick={() => issueKey && loadIssueContext(issueKey)}
          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium hover:bg-slate-100"
        >
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-800">{error}</div>
      )}
      {statusMessage && (
        <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-blue-900">
          {statusMessage}
        </div>
      )}

      {/* SOURCE REQUIREMENT */}
      <section className="rounded border border-slate-200 bg-white p-3 space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Source Requirement
          </h3>
          {mapping.extracted_requirements[0] && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
              {mapping.extracted_requirements[0].source_label}
            </span>
          )}
        </div>
        <p className="text-xs font-medium text-slate-900">
          {mapping.extracted_requirements[0]?.text ?? bundle.issue.summary}
        </p>
      </section>

      {/* PROPOSED INVARIANT & CONFIGURATION */}
      <section className="rounded border border-slate-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Proposed Invariant & Investigation
          </h3>
          <span className="font-mono text-[10px] text-slate-500">{mapping.mapping_mode}</span>
        </div>

        {!mapping.supported ? (
          <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900">
            <strong>{mapping.status_message}</strong>
            <p className="mt-1 text-[11px]">{mapping.rationale}</p>
          </div>
        ) : (
          <>
            <p className="font-medium text-slate-900">{mapping.proposed_invariant_description}</p>
            <div className="font-mono text-[11px] text-blue-700">
              {mapping.proposed_invariant_id} · workflow={mapping.recommended_workflow_id}
            </div>
            <p className="text-[11px] text-slate-600">{mapping.rationale}</p>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="block space-y-1">
                <span className="block font-mono text-[10px] text-slate-500">TARGET MODE</span>
                <select
                  value={sandboxMode}
                  onChange={(e) => setSandboxMode(e.target.value as "vulnerable" | "protected")}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="vulnerable">vulnerable</option>
                  <option value="protected">protected</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="block font-mono text-[10px] text-slate-500">FAULT STRATEGY</span>
                <select
                  value={selectedExperiment}
                  onChange={(e) => setSelectedExperiment(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="post_commit_response_loss">post_commit_response_loss</option>
                  <option value="repeated_submission">repeated_submission</option>
                  <option value="refresh_during_operation">refresh_during_operation</option>
                  <option value="pre_request_interruption">pre_request_interruption</option>
                  <option value="delayed_response">delayed_response</option>
                  <option value="baseline_normal">baseline_normal</option>
                </select>
              </label>
            </div>

            <div className="pt-1">
              <button
                type="button"
                disabled={running}
                onClick={handleRunApproved}
                data-testid="forge-run-btn"
                className="rounded bg-[#0C66E4] px-3 py-1.5 font-medium text-white hover:bg-[#0055CC] disabled:opacity-50"
              >
                {running ? "Executing Experiment..." : "Approve & Run Investigation"}
              </button>
            </div>
          </>
        )}
      </section>

      {/* VERIFIED RESULT & NEXT ACTIONS */}
      {activeDetail && (
        <section className="rounded border border-slate-200 bg-white p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Verified Result ({activeDetail.investigation.investigation_id})
            </h3>
            <span className="font-mono text-[10px] uppercase text-slate-600">
              {activeDetail.run.lifecycle_status} · {activeDetail.run.sandbox_mode}
            </span>
          </div>

          {ver ? (
            <div
              className={`rounded border p-2.5 ${
                ver.status === "failed"
                  ? "border-red-300 bg-red-50"
                  : ver.status === "passed"
                  ? "border-emerald-300 bg-emerald-50"
                  : "border-amber-300 bg-amber-50"
              }`}
            >
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div>Expected max: {ver.expected_max_count}</div>
                <div>Observed DB count: {ver.actual_count}</div>
              </div>
              <p className="mt-1 text-[11px]">{ver.details}</p>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500">
              Awaiting independent persisted-state oracle verification...
            </p>
          )}

          {/* Evidence screenshots */}
          {screenshots.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-mono text-[10px] uppercase text-slate-500">
                Captured Screenshots ({screenshots.length})
              </div>
              <div className="grid grid-cols-2 gap-2">
                {screenshots.map((ev) => (
                  <div key={ev.evidence_id} className="rounded border border-slate-200 p-1.5">
                    {shotCache[ev.evidence_id] ? (
                      <img
                        src={shotCache[ev.evidence_id]}
                        alt={ev.label}
                        className="w-full rounded border border-slate-200"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleLoadEvidence(ev)}
                        className="w-full rounded bg-slate-100 py-2 text-[11px] text-slate-700 hover:bg-slate-200"
                      >
                        Load {ev.label}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Next Actions */}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={running || !TERMINAL_RUN_STATES.has(activeDetail.run.lifecycle_status)}
              onClick={handleReproduce}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 disabled:opacity-50"
            >
              Reproduce (2x)
            </button>
            {activeDetail.run.sandbox_mode === "vulnerable" && (
              <button
                type="button"
                disabled={running || !TERMINAL_RUN_STATES.has(activeDetail.run.lifecycle_status)}
                onClick={handleCompareProtected}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-100 disabled:opacity-50"
              >
                Compare Protected
              </button>
            )}
            {ver?.status === "failed" && (
              <button
                type="button"
                onClick={() => handleOpenBugPreview(false)}
                className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100"
              >
                Preview Linked Jira Bug
              </button>
            )}
          </div>

          {reproResult && (
            <div className="rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px]">
              Reproducibility: {String(reproResult.reproduction_label ?? "")}
            </div>
          )}

          {bundle.issue_history.bug_links.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="font-mono text-[10px] uppercase text-slate-500">Linked Verified Bugs</div>
              {bundle.issue_history.bug_links.map((b) => (
                <button
                  key={b.link_id}
                  type="button"
                  onClick={() => openJiraUrl(b.bug_issue_url ?? `/browse/${b.bug_issue_key}`)}
                  className="mr-2 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] text-blue-700 hover:underline"
                >
                  {b.bug_issue_key}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tested Conditions Disclosure */}
      {confidence.evaluated_conditions.length > 0 && (
        <section className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1">
          <div className="font-mono text-[10px] font-semibold uppercase text-slate-500">
            Evaluated Conditions Scope
          </div>
          <p className="text-[11px] text-slate-600">{confidence.disclosure}</p>
        </section>
      )}

      {/* Bug Approval Preview Modal */}
      {bugPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-auto rounded border border-slate-300 bg-white p-4 space-y-3 shadow-lg">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-sm">Approve Linked Jira Bug Creation</h4>
              <button
                type="button"
                onClick={() => setBugPreview(null)}
                className="text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            {bugPreview.duplicate_detected && bugPreview.existing_bug && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
                Duplicate guard: bug <strong>{bugPreview.existing_bug.bug_issue_key}</strong> is already linked to run{" "}
                <code>{bugPreview.run_id}</code>.
              </div>
            )}
            <div className="space-y-1 text-[11px]">
              <div>
                <strong>Project / Type:</strong> {bugPreview.project_key} · {bugPreview.issue_type}
              </div>
              <div>
                <strong>Summary:</strong> {bugPreview.summary}
              </div>
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-[10px]">
              {bugPreview.description_markdown}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBugPreview(null)}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishingBug || bugPreview.duplicate_detected}
                onClick={handleConfirmCreateBug}
                className="rounded bg-[#C9372C] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {publishingBug ? "Creating Jira Bug..." : "Confirm & Create Linked Bug"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

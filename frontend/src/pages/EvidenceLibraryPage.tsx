import { useEffect, useMemo, useState } from "react";
import { api, evidenceFileUrl } from "../api";
import { IconClose } from "../components/Icons";
import { StatusBadge, formatIsoDateTime } from "../components/StatusBadge";
import type { EvidenceItem, RunRecord } from "../types";

interface EvidenceLibraryPageProps {
  runs: RunRecord[];
  selectedRunId: string | null;
  onSelectRunId: (runId: string) => void;
}

type KindFilter = "all" | "screenshot" | "network_log" | "console_log" | "oracle_snapshot";

export function EvidenceLibraryPage({
  runs,
  selectedRunId,
  onSelectRunId,
}: EvidenceLibraryPageProps) {
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [workflowFilter, setWorkflowFilter] = useState("all");
  const [experimentFilter, setExperimentFilter] = useState("all");
  const [evidenceItems, setEvidenceItems] = useState<EvidenceItem[]>([]);
  const [inspectedJson, setInspectedJson] = useState<{
    item: EvidenceItem;
    payload: unknown;
  } | null>(null);
  const [lightboxShot, setLightboxShot] = useState<EvidenceItem | null>(null);
  const [loading, setLoading] = useState(false);

  const effectiveRunId = selectedRunId ?? runs[0]?.run_id ?? null;

  const filteredRuns = useMemo(
    () =>
      runs.filter(
        (r) =>
          (workflowFilter === "all" || r.workflow_id === workflowFilter) &&
          (experimentFilter === "all" || r.experiment === experimentFilter)
      ),
    [runs, workflowFilter, experimentFilter]
  );

  useEffect(() => {
    if (!effectiveRunId) {
      setEvidenceItems([]);
      return;
    }
    setLoading(true);
    setInspectedJson(null);
    void api
      .getRunEvidence(effectiveRunId)
      .then(setEvidenceItems)
      .catch(() => setEvidenceItems([]))
      .finally(() => setLoading(false));
  }, [effectiveRunId]);

  const visibleItems = evidenceItems.filter(
    (item) => kindFilter === "all" || item.kind === kindFilter
  );

  const handleInspectJson = async (item: EvidenceItem) => {
    if (!effectiveRunId) return;
    try {
      const payload = await api.fetchEvidenceJson(effectiveRunId, item.evidence_id);
      setInspectedJson({ item, payload });
    } catch {
      setInspectedJson(null);
    }
  };

  const effectiveRunObj = runs.find((r) => r.run_id === effectiveRunId) ?? null;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Run Selector & Filters */}
      <div className="space-y-4 lg:col-span-4">
        <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Filter Runs & Evidence
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={workflowFilter}
              onChange={(e) => setWorkflowFilter(e.target.value)}
              className="rounded border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Workflows</option>
              <option value="ordering_sandbox">ordering_sandbox</option>
              <option value="reservation_sandbox">reservation_sandbox</option>
            </select>
            <select
              value={experimentFilter}
              onChange={(e) => setExperimentFilter(e.target.value)}
              className="rounded border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Experiments</option>
              <option value="post_commit_response_loss">post_commit_response_loss</option>
              <option value="baseline_normal">baseline_normal</option>
              <option value="pre_request_interruption">pre_request_interruption</option>
              <option value="delayed_response">delayed_response</option>
              <option value="repeated_submission">repeated_submission</option>
              <option value="refresh_during_operation">refresh_during_operation</option>
            </select>
          </div>

          <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
            {filteredRuns.length === 0 ? (
              <p className="text-xs text-slate-500">No runs available.</p>
            ) : (
              filteredRuns.map((r) => (
                <button
                  key={r.run_id}
                  type="button"
                  onClick={() => onSelectRunId(r.run_id)}
                  className={`w-full rounded border p-2.5 text-left text-xs ${
                    effectiveRunId === r.run_id
                      ? "border-sky-500/60 bg-slate-900"
                      : "border-slate-800 bg-[#090b10] hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-slate-200">{r.run_id}</span>
                    <StatusBadge status={r.verification?.status ?? r.lifecycle_status} />
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {r.workflow_id} · {r.experiment} ({r.sandbox_mode})
                  </div>
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Right Evidence Viewer */}
      <div className="space-y-5 lg:col-span-8">
        {!effectiveRunObj ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/50 p-10 text-center text-xs text-slate-400">
            Execute an experiment run to collect screenshots, sanitized network traces, console
            events, and oracle database snapshots.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
              <div>
                <div className="font-mono text-sm font-semibold text-slate-100">
                  {effectiveRunObj.run_id}
                </div>
                <div className="text-xs text-slate-400">
                  {effectiveRunObj.workflow_id} · {effectiveRunObj.experiment} ·{" "}
                  {formatIsoDateTime(effectiveRunObj.created_at)}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(["all", "screenshot", "oracle_snapshot", "network_log", "console_log"] as const).map(
                  (k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setKindFilter(k)}
                      className={`rounded border px-2.5 py-1 font-mono text-[11px] ${
                        kindFilter === k
                          ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                          : "border-slate-700 bg-[#090b10] text-slate-400"
                      }`}
                    >
                      {k}
                    </button>
                  )
                )}
              </div>
            </div>

            {loading ? (
              <div className="rounded-lg border border-slate-800 bg-[#0f131c] p-6 text-xs text-slate-400">
                Loading run evidence...
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-[#0f131c] p-6 text-xs text-slate-400">
                No evidence items match this filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {visibleItems.map((item) =>
                  item.kind === "screenshot" ? (
                    <div
                      key={item.evidence_id}
                      className="overflow-hidden rounded-lg border border-slate-800 bg-[#0f131c]"
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxShot(item)}
                        className="block w-full text-left"
                      >
                        <img
                          src={evidenceFileUrl(effectiveRunObj.run_id, item.evidence_id)}
                          alt={item.label}
                          className="w-full border-b border-slate-800 object-cover hover:opacity-90"
                        />
                      </button>
                      <div className="p-3 text-xs">
                        <div className="font-medium text-slate-200">{item.label}</div>
                        <div className="mt-1 flex justify-between font-mono text-[11px] text-slate-500">
                          <span>{item.filename}</span>
                          <span>{item.evidence_id}</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      key={item.evidence_id}
                      className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#0f131c] p-4 text-xs"
                    >
                      <div>
                        <span className="rounded border border-slate-700 bg-[#090b10] px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                          {item.kind}
                        </span>
                        <div className="mt-2 font-medium text-slate-200">{item.label}</div>
                        <div className="mt-1 font-mono text-[11px] text-slate-500">
                          {item.filename} · {formatIsoDateTime(item.created_at)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleInspectJson(item)}
                        className="mt-3 rounded border border-slate-700 bg-[#090b10] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500"
                      >
                        Inspect Sanitized JSON
                      </button>
                    </div>
                  )
                )}
              </div>
            )}

            {inspectedJson && (
              <section className="rounded-lg border border-slate-800/90 bg-[#0f131c] p-4">
                <div className="flex items-center justify-between">
                  <div className="font-mono text-xs text-sky-300">
                    {inspectedJson.item.filename} ({inspectedJson.item.evidence_id})
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedJson(null)}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    Close
                  </button>
                </div>
                <pre className="mt-3 max-h-80 overflow-auto rounded border border-slate-800 bg-[#090b10] p-3 font-mono text-[11px] text-slate-200">
                  {JSON.stringify(inspectedJson.payload, null, 2)}
                </pre>
              </section>
            )}
          </>
        )}
      </div>

      {/* Screenshot Lightbox */}
      {lightboxShot && effectiveRunObj && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxShot(null)}
        >
          <div
            className="max-h-[90vh] max-w-5xl overflow-auto rounded-xl border border-slate-700 bg-[#0f131c] p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-medium text-slate-100">{lightboxShot.label}</div>
              <button
                type="button"
                onClick={() => setLightboxShot(null)}
                aria-label="Close screenshot viewer"
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <IconClose className="h-4 w-4" />
              </button>
            </div>
            <img
              src={evidenceFileUrl(effectiveRunObj.run_id, lightboxShot.evidence_id)}
              alt={lightboxShot.label}
              className="max-h-[75vh] w-auto rounded border border-slate-800"
            />
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { api, evidenceFileUrl } from "../api";
import { StatusBadge, formatIsoDateTime, formatIsoTime } from "../components/StatusBadge";
import { Button, Card, EmptyState, JsonViewer, LoadingState, Modal } from "../components/ui/Primitives";
import type { EvidenceItem, RunRecord, WorkflowConfig, WorkflowEvent } from "../types";

interface EvidenceLibraryPageProps {
  runs: RunRecord[];
  workflows?: WorkflowConfig[];
  selectedRunId: string | null;
  onSelectRunId: (runId: string) => void;
}

type KindFilter =
  | "all"
  | "screenshot"
  | "oracle_snapshot"
  | "network_log"
  | "console_log"
  | "execution_events";

export function EvidenceLibraryPage({
  runs,
  workflows = [],
  selectedRunId,
  onSelectRunId,
}: EvidenceLibraryPageProps) {
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [workflowFilter, setWorkflowFilter] = useState("all");
  const [experimentFilter, setExperimentFilter] = useState("all");
  const [evidenceItems, setEvidenceItems] = useState<EvidenceItem[]>([]);
  const [runEvents, setRunEvents] = useState<WorkflowEvent[]>([]);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [inspectedJson, setInspectedJson] = useState<{
    item: EvidenceItem;
    payload: unknown;
  } | null>(null);
  const [lightboxShot, setLightboxShot] = useState<EvidenceItem | null>(null);
  const [zoomScale, setZoomScale] = useState<1 | 1.5 | 2>(1);
  const [loading, setLoading] = useState(false);

  const workflowOptions = useMemo(() => {
    const ids = new Set<string>(workflows.map((w) => w.workflow_id));
    for (const r of runs) ids.add(r.workflow_id);
    return Array.from(ids);
  }, [workflows, runs]);

  const experimentOptions = useMemo(() => {
    const exps = new Set<string>([
      "post_commit_response_loss",
      "baseline_normal",
      "pre_request_interruption",
      "delayed_response",
      "repeated_submission",
      "refresh_during_operation",
    ]);
    for (const r of runs) exps.add(r.experiment);
    return Array.from(exps);
  }, [runs]);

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
      setRunEvents([]);
      setEvidenceError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setInspectedJson(null);
    setEvidenceError(null);
    setJsonError(null);
    setBrokenImages({});
    void Promise.all([api.getRunEvidence(effectiveRunId), api.getRunEvents(effectiveRunId)])
      .then(([evs, evts]) => {
        if (cancelled) return;
        setEvidenceItems(evs);
        setRunEvents(evts);
      })
      .catch((err) => {
        if (cancelled) return;
        setEvidenceItems([]);
        setRunEvents([]);
        setEvidenceError(err instanceof Error ? err.message : "Failed to load run evidence");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveRunId]);

  const visibleItems = evidenceItems.filter(
    (item) => kindFilter === "all" || item.kind === kindFilter
  );

  const handleInspectJson = async (item: EvidenceItem) => {
    if (!effectiveRunId) return;
    setJsonError(null);
    try {
      const payload = await api.fetchEvidenceJson(effectiveRunId, item.evidence_id);
      setInspectedJson({ item, payload });
    } catch (err) {
      setInspectedJson(null);
      setJsonError(
        err instanceof Error
          ? `Failed to inspect ${item.filename}: ${err.message}`
          : `Failed to inspect ${item.filename}`
      );
    }
  };

  const effectiveRunObj = runs.find((r) => r.run_id === effectiveRunId) ?? null;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left Run Selector & Filters */}
      <div className="space-y-4 lg:col-span-4">
        <Card className="p-4 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Filter Runs & Evidence
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Filter by workflow"
              value={workflowFilter}
              onChange={(e) => setWorkflowFilter(e.target.value)}
              className="rounded border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Workflows</option>
              {workflowOptions.map((wfId) => (
                <option key={wfId} value={wfId}>
                  {wfId}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by experiment"
              value={experimentFilter}
              onChange={(e) => setExperimentFilter(e.target.value)}
              className="rounded border border-slate-700 bg-[#090b10] px-2 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Experiments</option>
              {experimentOptions.map((exp) => (
                <option key={exp} value={exp}>
                  {exp}
                </option>
              ))}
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
        </Card>
      </div>

      {/* Right Evidence Viewer */}
      <div className="space-y-5 lg:col-span-8">
        {!effectiveRunObj ? (
          <EmptyState
            title="Evidence Center Empty"
            description="Execute an experiment run to collect screenshots, sanitized network traces, console logs, fault injection records, and SQLite oracle snapshots."
          />
        ) : (
          <>
            <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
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
                {(
                  [
                    "all",
                    "screenshot",
                    "oracle_snapshot",
                    "network_log",
                    "console_log",
                    "execution_events",
                  ] as const
                ).map((k) => (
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
                ))}
              </div>
            </Card>

            {evidenceError && (
              <div
                role="alert"
                className="rounded border border-red-500/40 bg-red-950/35 p-3 text-xs text-red-200"
                data-testid="evidence-load-error"
              >
                {evidenceError}
              </div>
            )}

            {jsonError && (
              <div
                role="alert"
                className="rounded border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200"
                data-testid="evidence-json-error"
              >
                {jsonError}
              </div>
            )}

            {loading ? (
              <LoadingState label="Loading run evidence and execution events..." />
            ) : kindFilter === "execution_events" ? (
              <Card className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Execution & Fault Injection Events ({runEvents.length})
                </h3>
                <div className="max-h-[460px] space-y-1.5 overflow-y-auto pr-1">
                  {runEvents.map((ev) => (
                    <div
                      key={ev.event_id}
                      className="rounded border border-slate-800 bg-[#090b10] px-3 py-2 text-xs"
                    >
                      <div className="flex justify-between font-mono text-[11px]">
                        <span className="text-sky-300">
                          [{ev.phase}] {ev.event_type}
                        </span>
                        <span className="text-slate-500">{formatIsoTime(ev.timestamp)}</span>
                      </div>
                      <p className="mt-1 text-slate-300">{ev.message}</p>
                    </div>
                  ))}
                </div>
              </Card>
            ) : visibleItems.length === 0 ? (
              <EmptyState
                title="No Matching Evidence"
                description="No captured artifacts match the selected evidence category."
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {visibleItems.map((item) =>
                  item.kind === "screenshot" ? (
                    <div
                      key={item.evidence_id}
                      className="overflow-hidden rounded-lg border border-slate-800 bg-[#0f131c]"
                    >
                      {brokenImages[item.evidence_id] ? (
                        <div
                          className="flex h-36 items-center justify-center border-b border-slate-800 bg-[#090b10] p-4 text-center text-xs text-amber-300"
                          data-testid="missing-screenshot-fallback"
                        >
                          Screenshot artifact missing or failed to load ({item.filename})
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setZoomScale(1);
                            setLightboxShot(item);
                          }}
                          className="block w-full text-left"
                        >
                          <img
                            src={evidenceFileUrl(effectiveRunObj.run_id, item.evidence_id)}
                            alt={item.label}
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [item.evidence_id]: true }))
                            }
                            className="w-full border-b border-slate-800 object-cover hover:opacity-90"
                          />
                        </button>
                      )}
                      <div className="p-3 text-xs">
                        <div className="font-medium text-slate-200">{item.label}</div>
                        <div className="mt-1 flex justify-between font-mono text-[11px] text-slate-500">
                          <span>{item.filename}</span>
                          <span>{formatIsoTime(item.created_at)}</span>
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
                      <Button
                        variant="secondary"
                        onClick={() => void handleInspectJson(item)}
                        className="mt-3"
                      >
                        Inspect Sanitized JSON
                      </Button>
                    </div>
                  )
                )}
              </div>
            )}

            {inspectedJson && (
              <div className="space-y-2">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setInspectedJson(null)}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    Hide JSON Viewer
                  </button>
                </div>
                <JsonViewer
                  data={inspectedJson.payload}
                  filename={`${effectiveRunObj.run_id}-${inspectedJson.item.filename}`}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Screenshot Lightbox with Zoom */}
      <Modal
        open={Boolean(lightboxShot && effectiveRunObj)}
        title={lightboxShot?.label ?? "Screenshot Preview"}
        onClose={() => setLightboxShot(null)}
      >
        {lightboxShot && effectiveRunObj && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono text-slate-400">
                Run: <span className="text-slate-200">{effectiveRunObj.run_id}</span> ·{" "}
                {effectiveRunObj.experiment} · {formatIsoDateTime(lightboxShot.created_at)}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">Zoom:</span>
                {([1, 1.5, 2] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoomScale(z)}
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                      zoomScale === z
                        ? "border-sky-500 bg-sky-500/15 text-sky-200"
                        : "border-slate-700 bg-slate-900 text-slate-300"
                    }`}
                  >
                    {z}x
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-[72vh] overflow-auto rounded border border-slate-800 bg-[#090b10] p-2">
              <img
                src={evidenceFileUrl(effectiveRunObj.run_id, lightboxShot.evidence_id)}
                alt={lightboxShot.label}
                style={{ width: `${zoomScale * 100}%`, maxWidth: "none" }}
                className="rounded"
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

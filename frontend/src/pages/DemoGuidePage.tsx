import { useEffect, useState } from "react";
import { api, evidenceFileUrl } from "../api";
import { IconPlay, IconPresentation, IconReport } from "../components/Icons";
import { ModeBadge, StatusBadge } from "../components/StatusBadge";
import { Button, Card } from "../components/ui/Primitives";
import { useToast } from "../components/ui/Toast";
import type { EvidenceItem, PageId, RunRecord } from "../types";

interface DemoGuidePageProps {
  runs: RunRecord[];
  onRunsChanged: () => void;
  onSelectRun: (runId: string, destination?: PageId) => void;
  onNavigate: (page: PageId) => void;
}

export function DemoGuidePage({
  runs,
  onRunsChanged,
  onSelectRun,
  onNavigate,
}: DemoGuidePageProps) {
  const { pushToast } = useToast();
  const [vulnRun, setVulnRun] = useState<RunRecord | null>(null);
  const [protRun, setProtRun] = useState<RunRecord | null>(null);
  const [vulnEvidence, setVulnEvidence] = useState<EvidenceItem[]>([]);
  const [protEvidence, setProtEvidence] = useState<EvidenceItem[]>([]);
  const [isRunningVuln, setIsRunningVuln] = useState(false);
  const [isRunningProt, setIsRunningProt] = useState(false);

  // Bind to real existing ordering_sandbox post_commit_response_loss runs if present
  useEffect(() => {
    const existingVuln =
      runs.find(
        (r) =>
          r.workflow_id === "ordering_sandbox" &&
          r.experiment === "post_commit_response_loss" &&
          r.sandbox_mode === "vulnerable" &&
          r.verification?.status === "failed"
      ) ?? null;
    const existingProt =
      runs.find(
        (r) =>
          r.workflow_id === "ordering_sandbox" &&
          r.experiment === "post_commit_response_loss" &&
          r.sandbox_mode === "protected" &&
          r.verification?.status === "passed"
      ) ?? null;

    if (existingVuln && !vulnRun) setVulnRun(existingVuln);
    if (existingProt && !protRun) setProtRun(existingProt);
  }, [runs, vulnRun, protRun]);

  useEffect(() => {
    if (!vulnRun) return;
    void api.getRunEvidence(vulnRun.run_id).then(setVulnEvidence).catch(() => setVulnEvidence([]));
  }, [vulnRun]);

  useEffect(() => {
    if (!protRun) return;
    void api.getRunEvidence(protRun.run_id).then(setProtEvidence).catch(() => setProtEvidence([]));
  }, [protRun]);

  const executeDemoMode = async (mode: "vulnerable" | "protected") => {
    if (mode === "vulnerable") setIsRunningVuln(true);
    else setIsRunningProt(true);
    try {
      const done = await api.createRun(
        {
          workflow_id: "ordering_sandbox",
          sandbox_mode: mode,
          experiment: "post_commit_response_loss",
        },
        true
      );
      if (mode === "vulnerable") setVulnRun(done);
      else setProtRun(done);
      onRunsChanged();
      pushToast(
        `Demo run (${mode}) finished: ${done.verification?.status ?? done.lifecycle_status}`,
        done.verification?.status === "passed" ? "success" : "warning"
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Demo execution failed", "error");
    } finally {
      if (mode === "vulnerable") setIsRunningVuln(false);
      else setIsRunningProt(false);
    }
  };

  const vulnShots = vulnEvidence.filter((e) => e.kind === "screenshot");
  const protShots = protEvidence.filter((e) => e.kind === "screenshot");

  const steps = [
    {
      num: "01–02",
      title: "Introduce Ordering Workflow & Select Vulnerable Mode",
      note: "Target: ordering_sandbox (Mode A: vulnerable — no SQLite uniqueness constraint).",
      done: Boolean(vulnRun),
    },
    {
      num: "03–05",
      title: "Execute Post-Commit Response Loss & Capture Ambiguous Browser Error",
      note: "Server commits Order #1 to SQLite; Playwright drops response delivery; user sees network error + Retry button.",
      done: Boolean(vulnRun?.verification?.preconditions_met),
    },
    {
      num: "06–07",
      title: "Retry Same Logical Operation → Independent Verifier Finds 2 Orders",
      note: vulnRun?.verification
        ? `Verified: actual_count=${vulnRun.verification.actual_count} (expected max ${vulnRun.verification.expected_max_count}) → FAILED.`
        : "Run Vulnerable demo below to collect live verification.",
      done: vulnRun?.verification?.status === "failed",
    },
    {
      num: "08–10",
      title: "Switch to Protected Mode & Repeat → Only 1 Order Committed",
      note: protRun?.verification
        ? `Verified: actual_count=${protRun.verification.actual_count} (expected max ${protRun.verification.expected_max_count}) → PASSED.`
        : "Run Protected demo below to prove atomic idempotency.",
      done: protRun?.verification?.status === "passed",
    },
    {
      num: "11",
      title: "Open Evidence-Backed Bug Report",
      note: "Export sanitized JSON or Markdown report separating verified facts from remediation advice.",
      done: Boolean(vulnRun && protRun),
    },
  ];

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-sky-400">
              <IconPresentation className="h-4 w-4" />
              <span>3-Minute Hackathon Presentation Flow</span>
            </div>
            <h2 className="mt-1.5 text-base font-semibold text-slate-100">
              ONE LOGICAL OPERATION. ONE LOST RESPONSE. TWO ACTUAL DATABASE OUTCOMES.
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Every card below binds exclusively to real Playwright executions and SQLite oracle
              records—never invented demo data.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              disabled={isRunningVuln}
              onClick={() => void executeDemoMode("vulnerable")}
            >
              <IconPlay className="h-3.5 w-3.5" />
              <span>{isRunningVuln ? "Running Vulnerable..." : "1. Run Live Vulnerable"}</span>
            </Button>
            <Button
              variant="primary"
              disabled={isRunningProt}
              onClick={() => void executeDemoMode("protected")}
            >
              <IconPlay className="h-3.5 w-3.5" />
              <span>{isRunningProt ? "Running Protected..." : "2. Run Live Protected"}</span>
            </Button>
          </div>
        </div>

        {/* 11-Step Presenter Script */}
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-5">
          {steps.map((st) => (
            <div
              key={st.num}
              className={`rounded-lg border p-3 text-xs ${
                st.done
                  ? "border-emerald-500/35 bg-emerald-950/15"
                  : "border-slate-800 bg-[#090b10]"
              }`}
            >
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-sky-400">Step {st.num}</span>
                <span className={st.done ? "text-emerald-400" : "text-slate-500"}>
                  {st.done ? "VERIFIED" : "READY"}
                </span>
              </div>
              <div className="mt-1.5 font-semibold text-slate-100">{st.title}</div>
              <p className="mt-1 text-[11px] text-slate-400">{st.note}</p>
            </div>
          ))}
        </div>
      </Card>

      {/* Live Side-by-Side Demo Evidence */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="border-red-500/30 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ModeBadge mode="vulnerable" />
              <span className="font-mono text-xs text-slate-300">
                {vulnRun?.run_id ?? "No run bound"}
              </span>
            </div>
            {vulnRun && <StatusBadge status={vulnRun.verification?.status} />}
          </div>
          {vulnRun?.verification ? (
            <>
              <div className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs">
                <div className="font-mono text-slate-200">
                  Expected Max: {vulnRun.verification.expected_max_count} | Actual Committed:{" "}
                  <span className="font-bold text-red-400">
                    {vulnRun.verification.actual_count}
                  </span>
                </div>
                <p className="mt-1 text-slate-400">{vulnRun.verification.details}</p>
              </div>
              {vulnShots.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {vulnShots.slice(1, 3).map((s) => (
                    <figure key={s.evidence_id} className="rounded border border-slate-800 bg-[#090b10] overflow-hidden">
                      <img
                        src={evidenceFileUrl(vulnRun.run_id, s.evidence_id)}
                        alt={s.label}
                        className="w-full object-cover"
                      />
                      <figcaption className="p-1.5 text-[10px] text-slate-400">{s.label}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Button onClick={() => onSelectRun(vulnRun.run_id, "reports")}>
                  <IconReport className="h-3.5 w-3.5" />
                  <span>Open Bug Report</span>
                </Button>
                <Button onClick={() => onSelectRun(vulnRun.run_id, "evidence")}>
                  Inspect Oracle JSON
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Click <strong className="text-slate-300">1. Run Live Vulnerable</strong> above to
              capture the live duplicate-order failure.
            </p>
          )}
        </Card>

        <Card className="border-emerald-500/30 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ModeBadge mode="protected" />
              <span className="font-mono text-xs text-slate-300">
                {protRun?.run_id ?? "No run bound"}
              </span>
            </div>
            {protRun && <StatusBadge status={protRun.verification?.status} />}
          </div>
          {protRun?.verification ? (
            <>
              <div className="rounded border border-slate-800 bg-[#090b10] p-3 text-xs">
                <div className="font-mono text-slate-200">
                  Expected Max: {protRun.verification.expected_max_count} | Actual Committed:{" "}
                  <span className="font-bold text-emerald-400">
                    {protRun.verification.actual_count}
                  </span>
                </div>
                <p className="mt-1 text-slate-400">{protRun.verification.details}</p>
              </div>
              {protShots.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {protShots.slice(1, 3).map((s) => (
                    <figure key={s.evidence_id} className="rounded border border-slate-800 bg-[#090b10] overflow-hidden">
                      <img
                        src={evidenceFileUrl(protRun.run_id, s.evidence_id)}
                        alt={s.label}
                        className="w-full object-cover"
                      />
                      <figcaption className="p-1.5 text-[10px] text-slate-400">{s.label}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Button onClick={() => onNavigate("compare")}>Open Side-by-Side Compare</Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Click <strong className="text-slate-300">2. Run Live Protected</strong> above to
              prove atomic idempotency keeps committed count at 1.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

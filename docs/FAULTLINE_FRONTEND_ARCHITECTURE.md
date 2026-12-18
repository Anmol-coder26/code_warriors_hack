# FAULTLINE — Frontend Architecture & Product Design

## Overview

The FAULTLINE frontend (`frontend/`) is a React 19 + TypeScript + Vite 6 + Tailwind CSS observability and resilience investigation client connected exclusively to Anmol's FastAPI contract (`http://127.0.0.1:8000`).

Core design principle: **Visual hierarchy mirrors epistemic rigor.** Every screen differentiates verified backend observations from causal links, interpretations, and advisory recommendations.

---

## Workspace Structure & Routing

- **Application Shell (`src/App.tsx`):**
  - Persistent dark/light theme persistence (`localStorage` key `faultline_ui_preferences_v1`).
  - In-flight workspace refresh deduplication (`inFlightLoadRef`) avoiding overlapping `Promise.all` refreshes across `/api/health`, `/api/workflows`, `/api/experiments`, `/api/runs`, and `/api/agent/sessions`.
  - Synchronous initial landing workspace (`OverviewPage`) + `React.lazy` route code-splitting via `Suspense` for all 9 secondary workspaces.
  - Global disconnect banner with **Open Demo Recovery** fallback and automatic toast notice on reconnection.

- **Key Analytical Components (`src/components/`):**
  - `FaultCausalityGraph.tsx`: Deterministically projects `RunRecord`, `WorkflowEvent[]`, and `EvidenceItem[]` into 8 sequential causal nodes (`USER ACTION` → `APPLICATION REQUEST` → `SERVER-SIDE COMMIT` → `CONTROLLED RESPONSE FAILURE` → `CLIENT OBSERVATION` → `RETRY` → `INDEPENDENT DATABASE VERIFICATION` → `INVARIANT RESULT`), tagging every stage as `verified_event`, `inferred_link`, or `unavailable`, with click-to-inspect evidence metadata and screenshot jump links.
  - `InvariantInspector.tsx`: First-class evaluator displaying the human-readable business invariant, machine ID, expected bounds vs actual SQLite count, verification source, `logical_operation_id`, persisted SQLite rows from `oracle_final.json`, and an explicit **UI vs Business Invariant Divergence** warning banner whenever client retries succeeded visually while violating backend invariants.
  - `CoverageMatrix.tsx`: Dynamic `Workflows × Fault Strategies` grid computed purely from persisted `RunRecord[]`, supporting `all` / `vulnerable` / `protected` filtering, five strict states (`untested`, `passed`, `failed`, `inconclusive`, `mixed`), inline disclosure of latest-vs-mixed history semantics, and clickable drilldown drawers to inspect past runs or launch missing combinations.

---

## Workspace Modules (`src/pages/`)

1. `OverviewPage.tsx` — Live metrics, outcome bar, workflow/strategy breakdowns, verified findings, recent events, and `CoverageMatrix`.
2. `DemoGuidePage.tsx` — Timed 7-segment presenter stepper (`0–20s` through `165–180s`), live Vulnerable/Protected triggers, embedded `FaultCausalityGraph` + `InvariantInspector`, and offline `localStorage` Recorded Real-Run Fallback (`faultline_recorded_demo_v1`).
3. `WorkflowsPage.tsx` — Declarative `WorkflowConfig` inspector showing allowed origins, action steps, mutation endpoint patterns, invariants, and launch presets.
4. `ExperimentsPage.tsx` — 3-column live workspace (Configuration · `PLAN/EXECUTE/OBSERVE/VERIFY/ADAPT` SSE/polling monitor · Independent Verification & Reproducibility breakdown) plus full-width `FaultCausalityGraph` and `InvariantInspector`.
5. `ComparisonPage.tsx` — Side-by-side Vulnerable vs Protected inspector with condition parity validation banner, non-universal security scope disclosure, persisted SQLite rows, compact causal graphs, and attempt-level Repeat links.
6. `InvestigationsPage.tsx` — Bounded agent workspace featuring honest `LIVE GEMINI AGENT` / `RULE-BASED PLANNER` / `FALLBACK MODE` badges, interactive `Sequential Investigation Decision Graph`, tool registry panel, and run jump links.
7. `RunHistoryPage.tsx` — Searchable and status-filtered run log persisted in SQLite across backend restarts.
8. `EvidenceLibraryPage.tsx` — Interactive modal screenshot zoom viewer (`1x`, `1.5x`, `2x`), network/console/oracle sanitized JSON viewer, copy & export actions without raw server paths.
9. `ReportsPage.tsx` — Groupable/filterable (`workflow`, `strategy`, `invariant`, `mode`) finding explorer displaying 4 separated epistemic sections (`VERIFIED FACT`, `EVIDENCE-SUPPORTED INTERPRETATION`, `UNVERIFIED HYPOTHESIS`, `SUGGESTED REMEDIATION`) plus JSON/Markdown exports.
10. `SettingsPage.tsx` — Connection diagnostics, execution mode disclosure (`rule_based` vs `llm_agent`), preferences, and safe non-secret inspection.

---

## Security & Reliability Controls

- Zero raw filesystem path exposure (`evidenceFileUrl` addresses run ID + evidence ID only).
- Zero hardcoded credentials or secret persistence in client bundles.
- No unsafe `dangerouslySetInnerHTML` or raw HTML injection in reports/markdown/JSON views.
- Stale asynchronous cleanup via cancellation flags and SSE `EventSource` close handlers (`subscribeRunStream`).
- Strict button disabling while mutations are active to prevent accidental duplicate submission.

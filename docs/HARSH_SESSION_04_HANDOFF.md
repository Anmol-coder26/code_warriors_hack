# FAULTLINE — Harsh Session 04 Final Product & Integration Handoff

**Developer:** Harsh (Frontend & Product Experience)  
**Branch:** `feat/faultline-frontend`  
**Backend Branch Reference:** `feat/faultline-engine` (`e70bc7e` — unmodified)  
**Verification Scope:** Full live stack (`sandbox` on `127.0.0.1:8001`, `backend` on `127.0.0.1:8000`, Vite production preview on `127.0.0.1:5173`).

---

## 1. Key Capabilities Delivered in Session 04

### A. Fault Causality Visualization (`frontend/src/components/FaultCausalityGraph.tsx`)
- Deterministic 8-stage causal sequence synthesized strictly from persisted `RunRecord`, `WorkflowEvent[]`, and `EvidenceItem[]`:
  1. `USER ACTION`
  2. `APPLICATION REQUEST`
  3. `SERVER-SIDE COMMIT`
  4. `CONTROLLED RESPONSE FAILURE`
  5. `CLIENT OBSERVATION`
  6. `RETRY`
  7. `INDEPENDENT DATABASE VERIFICATION`
  8. `INVARIANT RESULT`
- Every node explicitly labels its epistemology (`VERIFIED EVENT`, `INFERRED LINK`, or `UNAVAILABLE`), highlights failure/violation stages, displays timestamped event data JSON on click, and links to supporting screenshot filenames.

### B. First-Class Invariant Inspector (`frontend/src/components/InvariantInspector.tsx`)
- Separates **Browser Completion** from **Business Correctness** with an explicit `BROWSER SUCCESS ≠ BUSINESS CORRECTNESS` banner whenever client retries succeed visually while violating invariants (`passed`, `failed`, `inconclusive`, `not_evaluated`).
- Surfaces machine invariant ID, expected bounds (`expected_min_count` / `expected_max_count`) vs actual SQLite count, `logical_operation_id`, persisted SQLite rows parsed from `oracle_final.json`, and supporting evidence badges.

### C. Enhanced Reproducibility & Vulnerable-vs-Protected Comparison (`ExperimentsPage.tsx`, `ComparisonPage.tsx`)
- **Comparison Condition Parity Banner (`ComparisonPage.tsx`):** Checks whether Vulnerable and Protected runs share identical `workflow_id` and `experiment` strategy, surfaces visible comparison limitations when conditions differ, embeds compact `FaultCausalityGraph` visualizations for both sides, and includes a clear non-universal security scope disclosure.
- **Reproducibility Accuracy:** Separates completed (`passed` / `failed`) attempts from blocked/inconclusive attempts (`X of Y completed attempts reproduced the invariant violation`), with one-click navigation from each repeat attempt into raw run inspection and Evidence Library.

### D. Experiment Coverage Matrix (`frontend/src/components/CoverageMatrix.tsx` & `OverviewPage.tsx`)
- Rows = backend workflows (`ordering_sandbox`, `reservation_sandbox`); Columns = fault strategies (`baseline_normal` through `refresh_during_operation`).
- Computes real-time cell states purely from persisted SQLite runs (`Untested`, `Last Passed`, `Last Failed`, `Inconclusive`, `Mixed Outcomes`), filterable by `all` / `vulnerable` / `protected`, with click-to-inspect drilldown drawers and launch presets.

### E. Investigation Intelligence Graph & Honest Mode Labeling (`InvestigationsPage.tsx`)
- Added **Sequential Investigation Decision Graph** visualizing bounded iterations (`STEP 1 -> STEP 2 -> ...`), rationale, verification badges, and adaptations.
- Prominently displays honest mode badges (`RULE-BASED PLANNER`, `LIVE GEMINI AGENT`, or `FALLBACK MODE`) synced to backend metadata; Gemini remains disabled/untested in this environment because `GEMINI_API_KEY` is unset.

### F. Epistemic Findings & Reports Workspace (`ReportsPage.tsx`)
- Added grouping (`Workflow`, `Strategy`, `Invariant`, `Mode`, `Flat`) and mode filtering (`all`, `vulnerable`, `protected`).
- Enforces 4-tier epistemic separation in structured reports: **VERIFIED FACT**, **EVIDENCE-SUPPORTED INTERPRETATION**, **UNVERIFIED HYPOTHESIS**, and **SUGGESTED REMEDIATION** — without fabricated severity/confidence scores or financial loss estimates.

### G. Competition-Ready 3-Min Demo & Offline Recorded Recovery (`DemoGuidePage.tsx` & `App.tsx`)
- Upgraded to a 7-segment timed presentation stepper (`0–20s` through `165–180s`) with embedded `FaultCausalityGraph` and `InvariantInspector`.
- Persists real verified SQLite runs to `localStorage` (`faultline_recorded_demo_v1`) so presenters can click **Open Demo Recovery → Load Recorded Real-Run Snapshot** if the backend disconnects — strictly badged `RECORDED REAL RUN (OFFLINE / CACHED — NOT A LIVE EXECUTION)`.

### H. Performance & Reliability (`App.tsx`, `Primitives.tsx`)
- Enabled `React.lazy` + `Suspense` route code-splitting for 9 secondary workspaces and added in-flight request deduplication (`inFlightLoadRef`).
- Fixed `<Card>` prop forwarding (`HTMLAttributes<HTMLElement>`) in `Primitives.tsx` so test/accessibility attributes propagate properly.
- Measured Vite bundle reduction on initial entry chunk: `342.53 kB` (`95.15 kB` gzip) -> **`273.46 kB` (`82.88 kB` gzip)**.

---

## 2. Verification Results (All Run After Final Edit)

| Check | Outcome | Observed Result |
|---|---|---|
| TypeScript (`npx tsc --noEmit`) | PASSED | 0 errors |
| Production Build (`npm run build`) | PASSED | `50 modules`, built in `5.00s`, initial JS `273.46 kB` (`82.88 kB` gzip) |
| Backend Regression (`pytest backend/tests -v --tb=short`) | PASSED | `25 passed, 1 warning in 65.44s` |
| Playwright Full Suite (`verify_ui_e2e.py full`) | PASSED | Scenarios `A`–`N`, `R` (`1920x1080`, `1440x900`, `1366x768`, `1024x768`, `768x1024`), `S` (Tab focus), `T` (`page_errors=[]`, `console_errors=[]`, `failed_requests=[]`) |
| Playwright Disconnect/Recovery/Reconnect (`verify_ui_e2e.py reconnect`) | PASSED | `O_disconnected_verified: true`, `Q_recorded_demo_recovery_verified: true`, `P_reconnected_verified: true` |

Visual screenshots verified during this run are stored under `artifacts/ui_screenshots/` (`01_experiments_vulnerable_s4.png` through `06_overview_coverage_matrix_s4.png`).

---

## 3. Deliverables & Files Changed

- **New UI Components:**
  - `frontend/src/components/FaultCausalityGraph.tsx`
  - `frontend/src/components/InvariantInspector.tsx`
  - `frontend/src/components/CoverageMatrix.tsx`
- **Updated Pages & Core:**
  - `frontend/src/App.tsx`, `frontend/src/components/ui/Primitives.tsx`
  - `frontend/src/pages/OverviewPage.tsx`, `DemoGuidePage.tsx`, `ExperimentsPage.tsx`, `ComparisonPage.tsx`, `InvestigationsPage.tsx`, `ReportsPage.tsx`
  - `frontend/verify_ui_e2e.py`
- **Judging & Documentation Package:**
  - `docs/FAULTLINE_DEMO_SCRIPT.md`
  - `docs/FAULTLINE_JUDGE_QUESTIONS.md`
  - `docs/FAULTLINE_FRONTEND_ARCHITECTURE.md`
  - `docs/FAULTLINE_DEMO_RECOVERY.md`
  - `docs/HARSH_SESSION_04_PROGRESS.md`
  - `docs/HARSH_SESSION_04_HANDOFF.md`
  - `README.md`

---

## 4. Known Scope Boundaries & Git Publishing Notes

- **Live Gemini AI Mode:** Remains `execution_mode = "rule_based"` unless `GEMINI_API_KEY` is provided in `backend/.env`. Live Gemini API calls were not tested in this environment.
- **Authorized Scope:** Only loopback sandbox workflows (`ordering_sandbox`, `reservation_sandbox`) are configured and allowed.
- **Git Status:** All changes remain committed locally on `feat/faultline-frontend` with zero changes to `backend/`, `sandbox/`, or `workflows/`, and nothing pushed automatically.

# FAULTLINE — Harsh Frontend Engineering Handoff (`docs/HARSH_FRONTEND_HANDOFF.md`)

**Developer:** Harsh (Frontend Engineering & Product Experience)  
**Backend Owner:** Anmol  
**Branch:** `feat/faultline-frontend` (branched from `feat/faultline-engine` @ `e70bc7e`)  
**Date:** 2026-12-18

---

## 1. Features Completed
1. **Application Shell (`Sidebar`, `TopBar`):** Dark graphite & deep navy developer observability interface with 9 navigation sections (`Overview`, `Workflows`, `Experiments`, `Compare Modes`, `Investigations`, `Run History`, `Evidence Library`, `Reports`, `Settings`), bottom sidebar live status/execution-mode/version footer, top breadcrumbs, Refresh button, New Investigation CTA, disconnected-backend alert banner + Retry Connection button, and responsive tablet/mobile slide-over drawer.
2. **Operational Overview (`OverviewPage.tsx`):** Displays real API-computed counts (`Total Saved Runs`, `Passed`, `Failed`, `Inconclusive / Blocked`, `Workflows`), latest verified findings, recent run activity, recent investigations, and honest empty states when 0 runs exist.
3. **Workflow Explorer (`WorkflowsPage.tsx`):** Consumes `GET /api/workflows` to inspect `ordering_sandbox` and `reservation_sandbox` target templates, allowed loopback origins, mutation request patterns, independent oracle endpoints, business invariants, allowlisted browser prepare steps, and timeouts.
4. **Experiment Execution & Live Monitor (`ExperimentsPage.tsx`):**
   - Dynamic input rendering per workflow (`ordering_sandbox` item/quantity/note vs `reservation_sandbox` slot/seats/requester + `delay_ms` for `delayed_response`).
   - Live `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` stage pipeline driven strictly by real backend events via SSE (`GET /api/runs/{run_id}/stream`) with automatic polling fallback.
   - Signature verification result card (`Expected Max`, `Actual Committed`, `PASS`/`FAIL`/`INCONCLUSIVE`/`BLOCKED`, `failure_stage`, `logical_operation_id`).
   - Reproducibility panel (`POST /api/runs/{run_id}/repeat`) with repetition count (`1–5`), `Compare Protected` toggle, Attempt 1..N cards, and `"Reproduced in X of N attempts"` banner.
5. **Vulnerable vs Protected Side-by-Side Comparison (`ComparisonPage.tsx`):** Compares Vulnerable vs Protected runs side-by-side using actual SQLite records parsed from `oracle_final.json`, expected vs actual counts, and final browser screenshots, plus live two-mode comparison execution.
6. **Autonomous Agent Workspace (`InvestigationsPage.tsx`):** Integrates `POST /api/agent/investigate`, `GET /api/agent/tools`, and `GET /api/agent/sessions`, supporting custom objective and `max_iterations`/`max_experiments` budgets, clearly labeling `rule_based` (no LLM active) vs `llm_agent`, and rendering `phase_trace`, `observation`, `adaptation`, and linked run shortcuts.
7. **Searchable Run History (`RunHistoryPage.tsx`):** Search by run ID, workflow, experiment, or logical operation ID; filter by `all`, `passed`, `failed`, `inconclusive`, `blocked`; open runs directly in Monitor, Evidence, or Report.
8. **Evidence Library (`EvidenceLibraryPage.tsx`):** Filter by workflow, experiment, and evidence type (`screenshot`, `oracle_snapshot`, `network_log`, `console_log`); full-screen screenshot Lightbox viewer; formatted sanitized JSON inspector (no raw host paths exposed).
9. **Bug Report Viewer (`ReportsPage.tsx`):** Integrates `GET /api/runs/{run_id}/report` in Structured, Markdown, and JSON views, explicitly separating `VERIFIED OBSERVATION`, `POTENTIAL EXPLANATION`, and `SUGGESTED REMEDIATION`, with working JSON/Markdown downloads and Copy Markdown button.
10. **Settings & Diagnostics (`SettingsPage.tsx`):** Real backend/sandbox health diagnostics, execution mode display, client timeout/retry settings, and loopback-only origin policy (no fake auth).

## 2. Files Changed / Added
- Modified (frontend only + `README.md`):
  - `frontend/src/App.tsx`
  - `frontend/src/api.ts`
  - `frontend/src/types.ts`
  - `frontend/src/index.css`
  - `README.md`
- Created:
  - `frontend/src/components/Icons.tsx`
  - `frontend/src/components/Sidebar.tsx`
  - `frontend/src/components/TopBar.tsx`
  - `frontend/src/components/StatusBadge.tsx`
  - `frontend/src/pages/OverviewPage.tsx`
  - `frontend/src/pages/WorkflowsPage.tsx`
  - `frontend/src/pages/ExperimentsPage.tsx`
  - `frontend/src/pages/ComparisonPage.tsx`
  - `frontend/src/pages/InvestigationsPage.tsx`
  - `frontend/src/pages/RunHistoryPage.tsx`
  - `frontend/src/pages/EvidenceLibraryPage.tsx`
  - `frontend/src/pages/ReportsPage.tsx`
  - `frontend/src/pages/SettingsPage.tsx`
  - `frontend/verify_ui_e2e.py`
  - `docs/HARSH_FRONTEND_BASELINE.md`
  - `docs/HARSH_FRONTEND_HANDOFF.md`

*(Zero backend, sandbox, workflow JSON, or database files were modified on `feat/faultline-frontend`.)*

## 3. Actual Endpoints Integrated
- `GET /api/health`
- `GET /api/workflows`
- `GET /api/experiments`
- `POST /api/runs`
- `POST /api/runs/{run_id}/repeat`
- `GET /api/runs`
- `GET /api/runs/{run_id}`
- `GET /api/runs/{run_id}/events`
- `GET /api/runs/{run_id}/stream` (SSE with polling fallback)
- `GET /api/runs/{run_id}/evidence`
- `GET /api/runs/{run_id}/evidence/{evidence_id}/file`
- `GET /api/runs/{run_id}/report?format=json|markdown`
- `GET /api/agent/tools`
- `POST /api/agent/investigate`
- `GET /api/agent/sessions`

## 4. Screens & Flows Verified (Real Playwright Browser)
Executed `.\.venv\Scripts\python.exe frontend/verify_ui_e2e.py full` and `disconnected` against live Sandbox (`:8001`), Backend (`:8000`), and Vite (`:5173`):
- API connection (`API Connected`, `Reachable`) -> Passed
- `Workflows` (`ordering_sandbox` & `reservation_sandbox`) -> Passed
- `Experiments`:
  - `ordering_sandbox` (`vulnerable`, `post_commit_response_loss`) -> `FAIL (Duplicate Operation Reproduced)` observed live
  - `Repeat 2x & Verify` -> `"Reproduced in 2 of 2 attempts"` + `Protected Mode Regression Comparison` verified
  - `reservation_sandbox` (`vulnerable`, `post_commit_response_loss`) -> `FAIL` verified; (`protected`, `post_commit_response_loss`) -> `PASS` verified
- `Compare Modes` -> Side-by-side SQLite records & explanation verified
- `Investigations` -> `rule_based` planner execution & `Final Grounded Conclusion` verified
- `Run History` -> `failed` status filter + click-through to `Evidence` verified
- `Evidence Library` -> Sanitized JSON inspection + Screenshot Lightbox verified
- `Reports` -> `VERIFIED OBSERVATION`, `POTENTIAL EXPLANATION`, `SUGGESTED REMEDIATION` + real Markdown download (`faultline-run-f97a2c2fe266.md`) verified
- `Settings` -> Loopback security policy & diagnostics verified
- Responsive viewports (`1440x900` Desktop, `1280x720` Laptop, `768x1024` Tablet + mobile drawer) -> `0` horizontal overflow
- Disconnected backend (`:8000` stopped) -> `[role="alert"]` banner + `Retry Connection` button verified
- Browser errors: `page_errors = []`, `console_errors = []`

## 5. Build Results
- `cd frontend; npx tsc --noEmit` -> Exit code `0` (zero TypeScript errors)
- `cd frontend; npm run build` -> Exit code `0` (`43 modules transformed`, `dist/assets/index-C3dqQ67_.js` `315.87 kB`, `dist/assets/index-Cqh8liBG.css` `20.99 kB`, built in `2.76s`)

## 6. Known Issues & Limitations
- `execution_mode` currently runs as `rule_based` (`deterministic_planner`) when `GEMINI_API_KEY` is unset; `llm_agent` UI display is wired to backend `execution_mode`, but live Gemini model output has not been visually inspected without a key.
- `EvidenceLibraryPage` loads evidence per selected run rather than aggregating thousands of artifacts across all runs simultaneously, keeping API payload size fast and bounded.

## 7. Backend Requirements / Notes for Anmol
- All required endpoints from `docs/API_CONTRACT.md` already exist and integrated cleanly without backend changes.
- Optional future improvement for Session 03: adding a dedicated `/api/workflows/{workflow_id}/runs` filter query param on `GET /api/runs` would make history pagination faster once run counts grow large.

## 8. Git Branch & Commits
- Current branch: `feat/faultline-frontend` (branched from `feat/faultline-engine` @ `e70bc7e`)
- Ready for review/merge with `feat/faultline-engine` before publishing to `origin`:
  ```bash
  git checkout feat/faultline-frontend
  git status
  git push -u origin feat/faultline-frontend
  ```

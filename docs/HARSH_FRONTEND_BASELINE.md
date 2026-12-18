# FAULTLINE — Harsh Frontend Baseline Audit (`docs/HARSH_FRONTEND_BASELINE.md`)

**Branch:** `feat/faultline-frontend` (created from `feat/faultline-engine` @ `e70bc7e`)  
**Audited Directory:** `frontend/`  
**Backend API Contract:** `docs/API_CONTRACT.md` (`http://127.0.0.1:8000`)

---

## 1. Existing Frontend Inventory
- `frontend/package.json` — React `19.0.0`, Vite `6.0.0`, TypeScript `~5.6.2`, Tailwind CSS `^3.4.15`.
- `frontend/vite.config.ts` — Serves on `127.0.0.1:5173` and proxies `/api` to `http://127.0.0.1:8000`.
- `frontend/src/types.ts` — Partial interfaces for `HealthResponse`, `WorkflowConfigSummary`, `RunRecord`, `WorkflowEvent`, `EvidenceItem`, `BugReport`, `ReproducibilityResult`, `AgentSession`.
- `frontend/src/api.ts` — Basic `fetch` wrapper covering `getHealth`, `getWorkflows`, `getExperiments`, `listRuns`, `getRun`, `getRunEvents`, `getRunEvidence`, `getRunReport`, `createRun`, `repeatRun`, `runAgentInvestigation`, `listAgentSessions`, `fetchEvidenceJson`.
- `frontend/src/App.tsx` — Single-page monolithic prototype combining controls, run list, and run inspection in one view.

## 2. Currently Working Features
- Vite production build (`tsc -b && vite build`) compiles cleanly.
- Connects to `/api/health`, `/api/workflows`, `/api/experiments`, `/api/runs`, and `/api/agent/investigate`.
- Launches real experiments, displays verification status, screenshots, JSON evidence, and report downloads.

## 3. Identified Gaps, Bugs & UX Limitations
1. **No Application Shell or Multi-Page Navigation:** Lacks a left navigation sidebar (Overview, Workflows, Experiments, Investigations, Run History, Evidence Library, Reports, Settings), bottom status/version footer, and top navigation with breadcrumbs & quick actions.
2. **Hardcoded Ordering Inputs in Execution Form:** Selecting `reservation_sandbox` still shows `Mechanical Keyboard` / `quantity` inputs instead of rendering the selected workflow's domain inputs (`slot_name`, `seats`, `requester_name`) and filtering supported experiments.
3. **No SSE Stream Integration:** Only polls `GET /api/runs/{run_id}` at 600ms; does not consume `GET /api/runs/{run_id}/stream` (SSE) with automatic polling fallback.
4. **No `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` Monitor:** Missing explicit execution stage visualization, fault-injection confirmation indicator, and failure stage breakdown.
5. **No Vulnerable vs Protected Side-by-Side Comparison View:** Missing dedicated comparison screen showing actual SQLite oracle records (`oracle_final.json`), expected vs actual counts, and side-by-side evidence for why lost responses cause duplicate transactions.
6. **Limited Agent Workspace:** Missing custom `objective` input, `max_experiments` / `max_iterations` budget controls, and structured rendering of `phase_trace`, `observation`, and `adaptation` per step.
7. **Missing Dedicated Product Views:** No Operational Overview dashboard, no searchable/filterable Run History table, no cross-run Evidence Library with screenshot lightbox, no structured Report Viewer clearly separating `VERIFIED OBSERVATION`, `POTENTIAL EXPLANATION`, and `SUGGESTED REMEDIATION`, and no Settings/Diagnostics view.
8. **Missing Request Timeout / Retry Resilience:** `frontend/src/api.ts` lacks `AbortController` timeouts and clean error/retry UX when the backend is disconnected or restarted.

## 4. Development Priorities
1. Centralize typed API client (`frontend/src/api.ts`, `frontend/src/types.ts`) with `AbortController` timeouts, retry helper for idempotent GETs, and full `WorkflowConfig` + `GET /api/runs/{run_id}/stream` SSE support.
2. Build a Linear/Vercel/Sentry-inspired dark graphite & deep navy App Shell (`Sidebar`, `TopBar`, clean responsive layout).
3. Implement all dedicated engineering views backed strictly by live backend API data:
   - `Overview`
   - `Workflows`
   - `Experiments` (dynamic workflow inputs, execution monitor, SSE stream, signature verification card, repeat controls)
   - `Compare` (Vulnerable vs Protected side-by-side with actual DB records & evidence)
   - `Investigations` (bounded agent workspace with `rule_based` vs `llm_agent` honesty)
   - `Run History` (searchable & filterable by status)
   - `Evidence Library` (cross-run explorer + screenshot lightbox + JSON inspector)
   - `Reports` (structured JSON/Markdown viewer + export)
   - `Settings` (connection diagnostics, allowed loopback targets, no fake auth)
4. Verify with `tsc -b`, `vite build`, and live Playwright browser tests against running Sandbox (`:8001`) + Backend (`:8000`) + Frontend (`:5173`).

# FAULTLINE — Session 01 Engineering Handoff Report

## 1. Executive Summary
Session 01 built and verified the core FAULTLINE autonomous resilience testing engine from an empty workspace. Using real Playwright Chromium automation against a local SQLite-backed ordering sandbox, FAULTLINE automatically reproduces the signature **Post-Commit Response Loss** duplicate-order bug in `vulnerable` mode (`2` committed orders for `1` logical operation, verified `FAIL`) and proves that atomic database-backed idempotency in `protected` mode preserves the invariant (`1` committed order, verified `PASS`). All `19` automated unit, integration, and real Chromium E2E tests pass, and a React + TypeScript + Vite + Tailwind developer console compiles cleanly.

## 2. What Was Actually Implemented
- **Dual-Mode Ordering Sandbox (`sandbox/`):** Persistent SQLite storage (`orders_vulnerable` without uniqueness constraints vs `orders_protected` with `UNIQUE(run_id, logical_operation_id)`), self-contained HTML/JS ordering UI (`sandbox/ui.py`), and FastAPI API with read-only oracle endpoints (`sandbox/app.py`).
- **Playwright Browser Engine (`backend/app/engine/browser/runner.py`):** Isolated Chromium contexts restricted strictly to loopback hosts (`127.0.0.1`, `localhost`, `::1`), capturing screenshots, console/pageerror logs, and header-sanitized network traces with guaranteed cleanup.
- **Fault Strategies (`backend/app/engine/faults/strategies.py`):**
  1. `baseline_normal`
  2. `post_commit_response_loss` (signature experiment)
  3. `pre_request_interruption`
  4. `delayed_response`
  5. `repeated_submission`
  6. `refresh_during_operation`
- **Independent Verification Engine (`backend/app/engine/verification/verifier.py`):** Evaluates explicit invariants solely from backend oracle SQLite queries and precondition checks (including marking `post_commit_response_loss` as `inconclusive` if no pre-fault commit occurred).
- **Persistence & Reporting (`backend/app/database/store.py`, `backend/app/reporting/generator.py`):** SQLite persistence for runs, chronological events, evidence metadata, agent sessions, and sanitized JSON/Markdown reports.
- **FastAPI Backend (`backend/app/api/routes.py`, `backend/app/main.py`):** Full REST API + SSE `/api/runs/{run_id}/stream` + safe evidence file serving.
- **Bounded Agent (`backend/app/agent/registry.py`, `backend/app/agent/orchestrator.py`):** 10 allowlisted Pydantic-validated tools, `DeterministicExperimentPlanner` (active), and `GeminiPlannerProvider` (implemented, awaiting `GEMINI_API_KEY`).
- **Developer Frontend (`frontend/`):** React + TypeScript + Vite + Tailwind workspace wired to the real API with honest empty states, invariant display, screenshots, JSON evidence inspection, and report downloads.

## 3. What Was Independently Verified
- Real SQLite persistence across database restarts (`test_sandbox_persistence_across_restarts`, `test_store_run_persistence_and_path_safety`).
- Concurrent race protection in `protected` mode (`test_protected_concurrent_requests_produce_one_order`: 6 concurrent threads -> 1 `201 Created`, 5 `200 OK` replays, DB count `1`).
- Real Chromium E2E execution of all 6 strategies (`backend/tests/test_e2e_browser.py`), loopback external-URL blocking (`test_browser_blocks_non_loopback_requests`), and FastAPI + deterministic agent orchestration (`backend/tests/test_api_and_agent.py`).
- Standalone CLI signature reproduction (`scripts/reproduce_signature.py`) producing persisted SQLite rows, screenshots, network/console logs, and oracle snapshots.
- Frontend TypeScript & Vite production build (`npm run build`).

## 4. Current Architecture
```text
frontend/ (React + TS + Vite :5173)
   │  REST + Polling / SSE (/api/*)
   ▼
backend/ (FastAPI :8000)
   ├── api/routes.py          ──► RunManager / InvestigationAgent
   ├── agent/                 ──► AllowlistedToolRegistry (10 tools)
   ├── engine/browser/        ──► Playwright Chromium (loopback-only)
   ├── engine/faults/         ──► 6 fault interception strategies
   ├── engine/verification/   ──► Independent Oracle Invariant Verifier
   ├── reporting/             ──► Sanitized JSON & Markdown BugReport
   └── database/store.py      ──► SQLite (backend/data/faultline.db) + artifacts/runs/
   │  HTTP + Playwright Route Interception
   ▼
sandbox/ (FastAPI :8001)
   ├── /vulnerable & /protected ordering UI
   ├── POST /api/{mode}/orders
   ├── GET  /api/oracle/runs/{run_id}/operations/{logical_operation_id}
   └── SQLite (sandbox/data/sandbox.db)
```

## 5. Important Files and Responsibilities
- `sandbox/db.py`, `sandbox/app.py`, `sandbox/ui.py` — Controlled dual-mode ordering target & oracle.
- `backend/app/core/config.py` — Env configuration & loopback URL enforcement.
- `backend/app/models/domain.py` — Pydantic schemas for runs, events, evidence, verification, and reports.
- `backend/app/database/store.py` — SQLite persistence, header sanitization, and traversal-safe artifact resolution.
- `backend/app/engine/browser/runner.py` — Isolated Chromium lifecycle & evidence capture.
- `backend/app/engine/faults/strategies.py` — Fault strategy metadata & Playwright execution logic.
- `backend/app/engine/verification/verifier.py` — Independent invariant evaluation.
- `backend/app/engine/experiments/runner.py` — Run orchestration & report persistence.
- `backend/app/agent/registry.py`, `backend/app/agent/orchestrator.py` — Bounded allowlisted agent & planners.
- `backend/app/reporting/generator.py` — JSON & Markdown report builder.
- `backend/app/api/routes.py`, `backend/app/main.py` — FastAPI API & CORS.
- `frontend/src/App.tsx`, `frontend/src/api.ts`, `frontend/src/types.ts` — Developer workspace UI.
- `docs/API_CONTRACT.md` — Frontend/API integration contract for Harsh.

## 6. Exact Startup Commands
**Windows (PowerShell):**
```powershell
.\scripts\start_local.ps1
```
**macOS / Linux:**
```bash
bash scripts/start_local.sh
```
Or run manually (from repo root with `.venv` activated and `PYTHONPATH=.`):
1. `uvicorn sandbox.app:app --host 127.0.0.1 --port 8001`
2. `uvicorn backend.app.main:app --host 127.0.0.1 --port 8000`
3. `cd frontend && npm run dev`

## 7. Exact Testing Commands
```powershell
# Backend + Sandbox + Playwright E2E suite (Windows PowerShell)
$env:PYTHONPATH = "."
.\.venv\Scripts\pytest.exe backend/tests -v --tb=short

# Signature CLI reproduction
$env:PYTHONPATH = "."
.\.venv\Scripts\python.exe scripts/reproduce_signature.py

# Frontend TypeScript & Vite build check
cd frontend; npm run build
```

## 8. Actual Automated Test Results
- **`.\.venv\Scripts\pytest.exe backend/tests -v --tb=short`:** `19 passed, 0 failed in 38.92s` (1 deprecation warning from `starlette.testclient` regarding `httpx`).
  - `test_api_and_agent.py`: 3 passed
  - `test_e2e_browser.py`: 6 passed (real Chromium)
  - `test_sandbox.py`: 4 passed
  - `test_verifier_and_store.py`: 6 passed
- **`cd frontend; npm run build`:** Exited `0` (`tsc -b` + `vite build`, 30 modules transformed, bundle built in `2.66s`).

## 9. Vulnerable vs Protected Experiment Outcomes
Observed via `scripts/reproduce_signature.py` (`post_commit_response_loss`):
- **Mode A (`vulnerable`, `run-8ca3ec3dccc8`, `op-2f413e2f-2919-4445-98ad-8aeb531b16ed`):**
  - Pre-retry oracle count: `1` (`ORD-736245A0EF`)
  - Final oracle count after retry: `2` (`ORD-736245A0EF`, `ORD-98EEFDD1B2`)
  - Expected max: `1`
  - Verifier status: `failed` (duplicate order bug reproduced)
- **Mode B (`protected`, `run-1763fb1e63b8`, `op-5056e581-9c50-4edd-9644-287629e5b85c`):**
  - Pre-retry oracle count: `1` (`ORD-404465F86C`)
  - Final oracle count after retry: `1` (`ORD-404465F86C`)
  - Expected max: `1`
  - Verifier status: `passed` (invariant preserved)

## 10. Evidence Locations
Runtime evidence from `scripts/reproduce_signature.py` (gitignored under `artifacts/runs/`):
- `artifacts/runs/run-8ca3ec3dccc8/`: `01_initial_form.png`, `02_after_fault_error.png`, `03_after_retry.png`, `console_log.json`, `network_log.json`, `oracle_before_retry.json`, `oracle_final.json`
- `artifacts/runs/run-1763fb1e63b8/`: `01_initial_form.png`, `02_after_fault_error.png`, `03_after_retry.png`, `console_log.json`, `network_log.json`, `oracle_before_retry.json`, `oracle_final.json`

## 11. Working and Incomplete Features
- **Working:** Dual-mode SQLite sandbox, Playwright Chromium automation + loopback guard, all 6 fault strategies, independent oracle verifier, SQLite run/event/evidence/report persistence, FastAPI REST + SSE endpoints, deterministic bounded agent, JSON/Markdown reports, React developer console build.
- **Incomplete / Untested Live:**
  - `GeminiPlannerProvider` is implemented cleanly (`backend/app/agent/orchestrator.py`), but **not live-tested** because `GEMINI_API_KEY` is unset in this environment.
  - Full interactive browser E2E test clicking through the Vite `frontend/` UI against running `8000`/`8001` servers was not added yet (only `tsc -b && vite build` and backend API tests were run).

## 12. Known Bugs and Technical Debt
- `starlette.testclient` logs a deprecation warning about `httpx` vs `httpx2` (harmless, from Starlette/FastAPI dependency versions).
- `POST /api/runs` executes background runs via in-process `asyncio.create_task` (sufficient for single-process hackathon demo, not multi-worker Uvicorn scaling).
- Frontend currently polls `GET /api/runs/{run_id}` every 600ms while running; switching `App.tsx` to consume `EventSource('/api/runs/{run_id}/stream')` is available for Session 02.

## 13. API Contract for Harsh
Fully documented in `docs/API_CONTRACT.md` covering `GET /api/health`, `GET /api/experiments`, `POST /api/runs`, `GET /api/runs`, `GET /api/runs/{run_id}`, `GET /api/runs/{run_id}/events`, `GET /api/runs/{run_id}/stream`, `GET /api/runs/{run_id}/evidence`, `GET /api/runs/{run_id}/evidence/{evidence_id}/file`, `GET /api/runs/{run_id}/report`, and `/api/agent/*`.

## 14. Current Git Branch and Commit History
- Active branch: `feat/faultline-engine` (branched from `main`)
- Recent commits:
  - `6af6d81` — `chore: initialize FAULTLINE repository structure and docs`
  - `2d89aca` — `feat: implement sandbox, Playwright engine, verifier, API, reports, agent, and 19 tests`
  - `8d0fa31` — `feat: add React/TypeScript/Tailwind developer console and startup scripts`
  - *(plus final Session 01 handoff docs commit)*

## 15. Safe Commands to Publish Changes to GitHub
Review `git status` and `git diff main..feat/faultline-engine`, then push safely without force-pushing:
```bash
git checkout feat/faultline-engine
git status
git push -u origin main
git push -u origin feat/faultline-engine
```
Then open a Pull Request on GitHub from `feat/faultline-engine` into `main` for review with Harsh.

## 16. Recommended Objectives for Development Session 02
1. Provide `GEMINI_API_KEY` in `backend/.env` and execute live tests of `GeminiPlannerProvider` structured tool selection, verifying it never overrides deterministic verifier results.
2. Add a live full-stack Playwright UI smoke test (`frontend/` `:5173` -> `backend/` `:8000` -> `sandbox/` `:8001`) and switch frontend live updates to SSE (`/api/runs/{run_id}/stream`).
3. Add comparative side-by-side run diff view (`vulnerable` vs `protected` report comparison) in `frontend/` for hackathon demo clarity.
4. Add a second realistic sandbox workflow (e.g., inventory reservation or refund/cancellation) to prove fault-engine generality beyond a single endpoint.

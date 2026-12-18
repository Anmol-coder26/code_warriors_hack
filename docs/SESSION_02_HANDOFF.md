# FAULTLINE — Session 02 Engineering Handoff (`docs/SESSION_02_HANDOFF.md`)

**Session Owner:** Anmol  
**Branch:** `feat/faultline-engine`  
**Date:** 2026-12-18

---

## 1. What Existed Before This Session
- Session 01 left local branch `feat/faultline-engine` (`4660529`) containing a SQLite dual-mode ordering sandbox, Playwright Chromium runner with 6 fault strategies, independent oracle verifier, SQLite run/evidence persistence, FastAPI REST/SSE endpoints, deterministic planner, and React developer console (`19/19` tests passing).
- Session 02 baseline audit (`docs/SESSION_02_BASELINE.md`, `77350f1`) confirmed those 19 tests passed and live Uvicorn + direct SQLite verification worked, while identifying single-workflow coupling, lack of a second workflow, linear agent planning, missing bug classification/repeatability, and no developer CLI.

## 2. What Was Actually Implemented
- **Declarative Workflow Contract & Registry (`backend/app/workflows/schema.py`, `registry.py`, `workflows/*.json`):**
  - Pydantic-validated `WorkflowConfig` enforcing loopback-only origins (`127.0.0.1`, `localhost`, `::1`), constrained `BrowserStep` actions (`navigate`, `fill`, `select`, `click`, `wait_visible`, `read_text`, `screenshot` — zero JS/shell/SQL), mutation request specs, oracle endpoints, and business invariants.
- **Target Adapter Architecture (`backend/app/engine/adapters/`):**
  - Separated `WorkflowAdapter` / `DeclarativeWorkflowAdapter` from generic `FaultStrategy`, `StateVerifier`, `EvidenceCollector`, and `ExperimentRunner`.
- **Second Independent Controlled Fixture (`sandbox/reservation_db.py`, `sandbox/reservation_ui.py`, `workflows/reservation_sandbox.json`):**
  - Limited-capacity reservation workflow (`vulnerable` double capacity drain vs `protected` atomic SQLite idempotency), executed via the exact same generic engine.
- **Adaptive Investigation Agent & Hardened Gemini Provider (`backend/app/agent/orchestrator.py`, `registry.py`):**
  - `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` loop bounded by `max_iterations`, `max_experiments`, and `max_duration_seconds`, with explicit `execution_mode` (`"llm_agent"` vs `"rule_based"`) and 11 allowlisted tools including `repeat_experiment`.
  - `GeminiPlannerProvider` updated with structured error handling for missing credentials, timeouts, rate limits, unsupported models, invalid schemas, and honest fallback to `rule_based`.
- **Evidence-Based Classification, Reproducibility & CLI (`backend/app/reporting/classifier.py`, `runner.py`, `cli.py`):**
  - Deterministic failure classification (`duplicate_operation`, `incorrect_retry_handling`, `lost_confirmation`, `frontend_backend_state_mismatch`, `unexpected_server_error`, `invariant_violation`, `incomplete_evidence`) and documented `high`/`medium`/`low`/`none` severity criteria.
  - `repeat_run` + `POST /api/runs/{run_id}/repeat` measuring actual reproduction count and optional protected-mode regression comparison.
  - Developer CLI (`python -m backend.app.cli`) for `workflows`, `experiments`, `run`, `repeat`, and `report`.
- **API, Concurrency & UI Enhancements:** Added `GET /api/workflows`, `POST /api/runs/{run_id}/repeat`, `asyncio.Semaphore(2)` browser concurrency bound, aligned `RunLifecycleStatus`, and updated `frontend/` + `docs/API_CONTRACT.md`.

## 3. Actual Commands Executed
- Baseline audit: `$env:PYTHONPATH = "."; .\.venv\Scripts\pytest.exe backend/tests -v --tb=short`
- Frontend build: `cd frontend; npm run build`
- Master regression suite: `$env:PYTHONPATH = "."; .\.venv\Scripts\pytest.exe backend/tests -v --tb=short`
- Section 16 whole-product + restart + CLI verification against live `uvicorn` (`:8001` & `:8000`)
- Live full-stack Playwright UI check (`:5173` -> `:8000` -> `:8001`)

## 4. Actual Test Results
- **`pytest backend/tests -v --tb=short`:** **`25 passed, 0 failed in 60.47s`** (1 harmless `starlette.testclient` `httpx` deprecation warning).
  - Covers `ordering_sandbox` and `reservation_sandbox` E2E browser flows, unsafe workflow/origin/action rejection, concurrency races, `inconclusive` guard, adaptive planner behavior, Gemini error/fallback handling, reproducibility API, persistence, and CLI subcommands.
- **`frontend` build (`tsc -b && vite build`):** Passed with exit code `0` (`dist/assets/index-BHo2-pNc.js`, `2.87s`).
- **Live Vite -> Backend -> Sandbox Playwright UI check:** Passed with `pageerrors=0`, verifying `reservation_sandbox` `post_commit_response_loss` execution and live report rendering.

## 5. Measured Vulnerable / Protected Outcomes
- **`ordering_sandbox` (`post_commit_response_loss`):**
  - `vulnerable` (`run-e06806d4a68b`): `status="failed"`, `actual_count=2`, `expected_max_count=1`, `failure_stage="post_commit_response_failure"`, `severity="high"`.
  - `protected` (comparison run via repeat): `status="passed"`, `actual_count=1`, `expected_max_count=1`.
- **`reservation_sandbox` (`post_commit_response_loss`):**
  - `vulnerable` (CLI `run-631488152a32` & E2E pytest): `status="failed"`, `actual_count=2`, `expected_max_count=1`, `severity="high"`, `categories=["invariant_violation", "duplicate_operation", "incorrect_retry_handling", "lost_confirmation"]`.
  - `protected` (E2E pytest): `status="passed"`, `actual_count=1`, `expected_max_count=1`.

## 6. Reproducibility Results
- Executed `POST /api/runs/run-e06806d4a68b/repeat` (`repeat_count=3`, `compare_protected=true`) against live servers:
  - **`reproduction_label`:** `"Reproduced in 3 of 3 attempts"` (`reproduced_count=3`, `total_attempts=3`)
  - **`protected_comparison`:** `status="passed"`, `actual_count=1`
- Executed `POST /api/runs/{id}/repeat` in pytest (`test_api_workflows_repeat_and_reproducibility`): `"Reproduced in 2 of 2 attempts"`, `protected_comparison.status="passed"`.

## 7. Current Agent Execution Mode
- **`execution_mode`:** `"rule_based"` (`planner_mode="deterministic_planner"`, `ai_enabled=false`) because `GEMINI_API_KEY` is unset in the workspace environment.
- Honest labeling is enforced in `/api/health`, `/api/agent/investigate`, `/api/agent/sessions`, and generated reports.

## 8. Gemini Integration Status
- `GeminiPlannerProvider` (`backend/app/agent/orchestrator.py`) is **implemented with schema validation and error handling** (`missing_credentials`, `timeout`, `rate_limit`, `unsupported_model`, `invalid_response`, `api_error`) and tested for error paths + honest fallback (`test_gemini_provider_error_handling_and_honest_fallback`).
- **Live Gemini API execution is UNVERIFIED** because no `GEMINI_API_KEY` was available in this environment.

## 9. Current API Contract
Documented with captured runtime JSON examples in `docs/API_CONTRACT.md`:
- `GET /api/health`, `GET /api/workflows`, `GET /api/experiments`
- `POST /api/runs`, `POST /api/runs/{run_id}/repeat`, `GET /api/runs`, `GET /api/runs/{run_id}`
- `GET /api/runs/{run_id}/events`, `GET /api/runs/{run_id}/stream`
- `GET /api/runs/{run_id}/evidence`, `GET /api/runs/{run_id}/evidence/{evidence_id}/file`
- `GET /api/runs/{run_id}/report`
- `GET /api/agent/tools`, `POST /api/agent/investigate`, `GET /api/agent/sessions`, `GET /api/agent/sessions/{session_id}`

## 10. Evidence and Artifact Locations
- Runtime SQLite DBs (gitignored): `backend/data/faultline.db`, `sandbox/data/sandbox.db`
- Per-run evidence folders (gitignored): `artifacts/runs/<run_id>/` containing PNG screenshots (`01_initial_form.png`, `02_after_fault_error.png`, `03_after_retry.png`), `network_log.json` (headers redacted), `console_log.json`, `oracle_before_retry.json`, and `oracle_final.json`.

## 11. Remaining Bugs
- No failing tests or blocking runtime errors observed in the current `25/25` regression suite or live full-stack check.
- Minor: `starlette.testclient` emits an `httpx` deprecation warning during pytest runs.

## 12. Known Limitations
- Targets are strictly constrained to loopback local fixtures; arbitrary external websites are intentionally rejected.
- Background runs via `POST /api/runs` use in-process `asyncio.create_task` bounded by `asyncio.Semaphore(2)` (single-worker Uvicorn assumption).
- Live Gemini LLM reasoning has not been executed due to missing `GEMINI_API_KEY`.
- While `frontend/` works end-to-end as a developer console, Harsh's final UI polish/integration remains separate.

## 13. Harsh's Integration Requirements
- Consume endpoints documented in `docs/API_CONTRACT.md` (CORS configured for `127.0.0.1:5173` / `localhost:5173`).
- Use `GET /api/workflows` to populate target workflows dynamically and `POST /api/runs/{run_id}/repeat` for reproducibility & protected comparison panels.
- Display `execution_mode` (`"llm_agent"` vs `"rule_based"`) and separate `verified_finding`, `potential_explanation`, and `suggested_remediation` cleanly.

## 14. Git Branch and Commit History
- Branch: `feat/faultline-engine` (branched from `main` `6af6d81`)
- Session 02 commits:
  - `77350f1` — `docs: audit Session 01 baseline and record Session 02 priorities`
  - `c18cb60` — `refactor: add declarative workflow contract, target adapters, and reservation fixture`
  - `39ad43e` — `feat: upgrade bounded PLAN-EXECUTE-OBSERVE-VERIFY-ADAPT planner and Gemini error handling`
  - `54103c2` — `feat: add bug classification, reproducibility engine, CLI, API endpoints, and UI wiring`
  - `d45c9a2` — `test: extend master regression suite to 25 tests across dual workflows and reproducibility`
  - *(plus final Session 02 documentation commit)*

## 15. Safe Commands to Publish
```bash
git checkout feat/faultline-engine
git status
git push -u origin main
git push -u origin feat/faultline-engine
```
Then open a Pull Request on GitHub from `feat/faultline-engine` into `main` (do not force-push).

## 16. Recommended Priorities for Session 03
1. Supply `GEMINI_API_KEY` in `backend/.env` and execute live Gemini `llm_agent` integration tests across both `ordering_sandbox` and `reservation_sandbox`.
2. Integrate Harsh's final frontend components (including live SSE consumption via `/api/runs/{run_id}/stream` and side-by-side vulnerable vs protected evidence comparison).
3. Add a third realistic workflow fixture (e.g., multi-step payment/escrow capture or webhook callback idempotency) via declarative JSON only—requiring zero core engine code changes—for the hackathon demo.

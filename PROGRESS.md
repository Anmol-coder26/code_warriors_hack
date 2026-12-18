# FAULTLINE Development Progress (`PROGRESS.md`)

## Session 01 Summary (Baseline)
- `6af6d81` — Repository setup (`main` + `feat/faultline-engine`)
- `2d89aca` — Dual-mode ordering sandbox, Playwright engine, 6 fault strategies, independent verifier, SQLite persistence, FastAPI API, reports, deterministic agent, and 19 passing tests
- `8d0fa31` — React/TypeScript/Tailwind developer console, startup scripts, README
- `4660529` — Session 01 handoff & progress log

## Session 02 Milestones

### Milestone S2-0: Baseline Audit
- **Status:** Completed (`77350f1`)
- Verified `19/19` Session 01 tests passing, live sandbox/backend execution, and direct SQLite order inspection (`docs/SESSION_02_BASELINE.md`).
- Observed `GEMINI_API_KEY` unset in environment.

### Milestone S2-1: Declarative Workflow Contract, Target Adapters & Second Workflow
- **Status:** Completed & Verified (`c18cb60`)
- Added Pydantic-validated `WorkflowConfig` & `WorkflowRegistry` (`workflows/ordering_sandbox.json`, `workflows/reservation_sandbox.json`) enforcing loopback origins and constrained browser step actions.
- Implemented `WorkflowAdapter`, `DeclarativeWorkflowAdapter`, `FaultStrategy`, `StateVerifier`, `EvidenceCollector`, and `ExperimentRunner`.
- Built second independent fixture: Limited-Capacity Reservation System (`sandbox/reservation_db.py`, `sandbox/reservation_ui.py`, mounted on `sandbox/app.py`).

### Milestone S2-2: Adaptive Investigation Agent & Hardened Gemini Provider
- **Status:** Completed & Verified (`39ad43e`)
- Implemented `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` loop with `execution_mode = "llm_agent" | "rule_based"`, `max_iterations`, `max_experiments`, `max_duration_seconds`, and `repeat_experiment` allowlisted tool.
- Hardened `GeminiPlannerProvider` for missing credentials, timeouts, rate limits, unsupported models, invalid JSON/schemas, and honest fallback (`test_gemini_provider_error_handling_and_honest_fallback`).

### Milestone S2-3: Bug Classification, Reproducibility, CLI, API & UI Wiring
- **Status:** Completed & Verified (`54103c2`)
- Added deterministic `classify_run_outcome` (`backend/app/reporting/classifier.py`) with severity criteria (`high`/`medium`/`low`/`none`) and explicit `verified_finding` / `potential_explanation` / `suggested_remediation` separation.
- Added `RunManager.repeat_run` + `POST /api/runs/{run_id}/repeat`, `GET /api/workflows`, concurrency semaphore (`max_concurrent_browsers=2`), CLI (`python -m backend.app.cli`), and workflow/repeat UI controls (`frontend/`).

### Milestone S2-4: Master Regression, Whole-Product & Live Stack Verification
- **Status:** Completed & Passing (`d45c9a2`)
- **Commands & Verified Outputs:**
  - `cd frontend; npm run build` -> `0` errors (`dist/assets/index-BHo2-pNc.js`, `2.87s`)
  - `$env:PYTHONPATH = "."; .\.venv\Scripts\pytest.exe backend/tests -v --tb=short` -> `25 passed, 0 failed in 60.47s`
  - Whole-product live stack + backend restart verification:
    - `run-e06806d4a68b` (`ordering_sandbox`, `vulnerable`, `post_commit_response_loss`): `status=failed`, `actual_count=2`, `severity=high`
    - `POST /api/runs/run-e06806d4a68b/repeat` (`count=3`, `compare_protected=true`): `Reproduced in 3 of 3 attempts`, `protected_comparison`: `status=passed`, `actual_count=1`
    - Restarted backend on `:8000`: `9` persisted runs retrieved via `GET /api/runs`
    - CLI `python -m backend.app.cli run --workflow reservation_sandbox --mode vulnerable --experiment post_commit_response_loss`: `run-631488152a32`, `status=failed`, `actual_count=2`
    - Live Vite frontend (`:5173`) -> Backend (`:8000`) -> Sandbox (`:8001`) Playwright browser check: `reservation_sandbox` failure + generated report rendered live with `0` page errors.

### Current Blockers / Unverified Items
- Live `GeminiPlannerProvider` execution against Google's Gemini API remains unverified because `GEMINI_API_KEY` is unset in this environment (error handling and honest fallback to `rule_based` were tested via unit tests).

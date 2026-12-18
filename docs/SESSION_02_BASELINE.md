# FAULTLINE — Session 02 Baseline Audit (`docs/SESSION_02_BASELINE.md`)

**Audit Date:** 2026-12-18  
**Audited Branch / Commit:** `feat/faultline-engine` @ `4660529` (`main` @ `6af6d81`)

## 1. Working Functionality Verified During Audit
- **Repository & Documentation:** Clean Git working tree on `feat/faultline-engine` with `PROGRESS.md`, `AGENTS.md`, `CONTRIBUTING.md`, `README.md`, `docs/API_CONTRACT.md`, and `docs/SESSION_01_HANDOFF.md`.
- **Automated Suite (`19/19` passing):**
  - Command: `$env:PYTHONPATH = "."; .\.venv\Scripts\pytest.exe backend/tests -v --tb=short`
  - Result: `19 passed, 0 failed in 38.12s` (real SQLite persistence, concurrent idempotency race test, unit verifier tests, FastAPI + deterministic agent integration, and 6 real Playwright Chromium E2E tests).
- **Live Server & Direct SQLite Audit:**
  - Started `sandbox.app:app` on `http://127.0.0.1:8001` and `backend.app.main:app` on `http://127.0.0.1:8000`.
  - `GET /api/health` returned `{"status": "ok", "service": "faultline-backend", "ai_mode": "deterministic_planner", "ai_enabled": false, "sandbox_base_url": "http://127.0.0.1:8001", "sandbox_reachable": true}`.
  - `POST /api/runs?wait=true` (`post_commit_response_loss`, `vulnerable`): `run-943c81c98d3f` returned `failed`, `actual_count=2`. Direct SQLite query on `sandbox/data/sandbox.db` (`orders_vulnerable`) confirmed `2` rows (`ORD-84B20B9175`, `ORD-3AF2188CD8`) sharing `op-c1057e90-5f4b-4f63-be25-0f7036094d18`.
  - `POST /api/runs?wait=true` (`post_commit_response_loss`, `protected`): `run-ac4df0faabdf` returned `passed`, `actual_count=1`. Direct SQLite query on `sandbox/data/sandbox.db` (`orders_protected`) confirmed `1` row (`ORD-360317FFC5`) for `op-23e8bda3-9229-4302-af65-b3ecabec6807`.
- **Frontend Production Build:** `frontend/` TypeScript (`tsc -b`) and Vite production bundle (`vite build`) exist and compiled cleanly in Session 01.

## 2. Non-Working / Incomplete Functionality Observed
- `GEMINI_API_KEY` is **UNSET** in the environment; live Gemini LLM reasoning has not been executed or verified.
- Interactive Playwright verification of `frontend/` (`:5173`) driving `backend/` (`:8000`) and `sandbox/` (`:8001`) has not been executed end-to-end.

## 3. Architecture Problems & Missing Integrations
1. **Single-Workflow Coupling:** `backend/app/engine/browser/runner.py`, `backend/app/engine/faults/strategies.py`, and `backend/app/engine/verification/verifier.py` hardcode ordering sandbox URLs, `data-testid` selectors, and oracle paths. There is no declarative `WorkflowConfig` or `WorkflowAdapter` abstraction.
2. **Single Test Fixture Only:** Only the ordering sandbox exists; there is no second independent workflow to prove engine reusability across distinct domains and invariants.
3. **Linear Agent Loop & Limited Gemini Error Handling:** `DeterministicExperimentPlanner` executes a static list rather than an adaptive `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` loop, does not repeat discovered failures for reproducibility, and `GeminiPlannerProvider` needs explicit handling for invalid schemas, timeouts, rate limits, API errors, and unsupported models plus clear `execution_mode` (`"llm_agent"` vs `"rule_based"`).
4. **No Bug Classification or Reproducibility Engine:** Reports do not classify failures into structured categories (e.g., `duplicate_operation`, `incorrect_retry_handling`, `incomplete_evidence`), do not separate `verified_finding` / `potential_explanation` / `suggested_remediation`, and lack `POST /api/runs/{run_id}/repeat` + regression comparison (`vulnerable` vs `protected`).
5. **Run Lifecycle & Concurrency Bounds:** `RunLifecycleStatus` lacks direct terminal alignment (`completed` vs `failed` vs `blocked` vs `inconclusive`) and `POST /api/runs` has no concurrency semaphore bounding Chromium instances.
6. **No Developer CLI:** No CLI module exists for listing workflows/experiments, running experiments, repeating runs, or exporting reports without the web UI.

## 4. Priority Improvements for Session 02
1. Introduce Pydantic-validated declarative `WorkflowConfig` + `WorkflowAdapter` / `FaultStrategy` / `StateVerifier` / `EvidenceCollector` / `ExperimentRunner` architecture, preserving backward compatibility for the ordering sandbox.
2. Implement a second independent local workflow (limited-capacity reservation system with `vulnerable` and `protected` modes) running through the exact same generic engine.
3. Upgrade the autonomous agent to a bounded `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` loop with real observation-driven branching and hardened `GeminiPlannerProvider` (`execution_mode = "llm_agent"` vs `"rule_based"`).
4. Add deterministic evidence-based bug classification, repeat-experiment reproducibility + vulnerable/protected regression comparison, concurrency-bounded run lifecycle, CLI (`python -m backend.app.cli`), updated `docs/API_CONTRACT.md`, and master regression tests.

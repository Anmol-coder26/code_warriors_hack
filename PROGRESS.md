# FAULTLINE Development Progress (`PROGRESS.md`)

## Milestone Log

### Milestone 0: Environment Inspection & Initial Repository Setup
- **Status:** Completed (`main` `6af6d81`, branch `feat/faultline-engine`)
- **Environment Observed:**
  - OS: Windows
  - Python: 3.12.3 (`.venv` created)
  - Node.js: v22.23.1, npm: 10.9.8
  - `GEMINI_API_KEY`: Unset (`deterministic_planner` active; `GeminiPlannerProvider` implemented for opt-in activation, untested live without key)

### Milestone 1: Dual-Mode SQLite Test Sandbox (`sandbox/`)
- **Status:** Completed & Verified (`2d89aca`)
- **Implemented:** Persistent SQLite tables (`orders_vulnerable`, `orders_protected`), atomic `UNIQUE(run_id, logical_operation_id)` protection in `protected` mode, self-contained ordering UI, and read-only `/api/oracle/...` endpoints.

### Milestone 2: Playwright Browser Engine, Fault Strategies & Independent Verifier (`backend/app/engine/`)
- **Status:** Completed & Verified (`2d89aca`)
- **Implemented:** Isolated Chromium context with loopback guard (`127.0.0.1`, `localhost`, `::1`), screenshot/console/sanitized-network capture, 6 fault strategies (`baseline_normal`, `post_commit_response_loss`, `pre_request_interruption`, `delayed_response`, `repeated_submission`, `refresh_during_operation`), and independent oracle verifier with `inconclusive` guard.

### Milestone 3: Run Persistence, FastAPI Contract, Bug Reports & Bounded Agent (`backend/app/`)
- **Status:** Completed & Verified (`2d89aca`)
- **Implemented:** `FaultlineStore` SQLite persistence, FastAPI endpoints + SSE stream (`docs/API_CONTRACT.md`), sanitized JSON & Markdown report generator, and bounded agent with 10 allowlisted tools (`DeterministicExperimentPlanner` + `GeminiPlannerProvider`).

### Milestone 4: Automated Test Suite & Signature Reproduction
- **Status:** Completed & Passing (`2d89aca`)
- **Commands & Results:**
  - `$env:PYTHONPATH = "."; .\.venv\Scripts\pytest.exe backend/tests -v --tb=short` -> `19 passed, 0 failed in 38.92s`
  - `$env:PYTHONPATH = "."; .\.venv\Scripts\python.exe scripts/reproduce_signature.py`:
    - `vulnerable` (`run-8ca3ec3dccc8`): `status=failed`, `actual_count=2`, `expected_max_count=1` (`ORD-736245A0EF`, `ORD-98EEFDD1B2`)
    - `protected` (`run-1763fb1e63b8`): `status=passed`, `actual_count=1`, `expected_max_count=1` (`ORD-404465F86C`)

### Milestone 5: Developer React Frontend & Startup Scripts (`frontend/`, `scripts/`)
- **Status:** Completed (`8d0fa31`)
- **Commands & Results:**
  - `cd frontend; npm install; npm run build` -> TypeScript (`tsc -b`) and Vite production bundle (`vite build`) exited with code `0` (`dist/assets/index-*.js`, `dist/assets/index-*.css`).
  - Added `scripts/start_local.ps1` and `scripts/start_local.sh`, updated `README.md` and `docs/SESSION_01_HANDOFF.md`.

### Current Blockers & Limitations
- `GEMINI_API_KEY` is not set in this environment, so `GeminiPlannerProvider` has not been executed against the live Gemini API; the agent runs in `deterministic_planner` mode.
- The built React frontend (`npm run build`) compiles cleanly, and its API contract is backed by passing FastAPI tests, though an interactive browser click-through of the Vite UI against running backend/sandbox servers was not separately automated in Session 01.

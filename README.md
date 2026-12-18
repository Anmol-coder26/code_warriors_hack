# FAULTLINE — Autonomous Software Resilience Testing Platform

**CodeWarriors India 2026 — National Hackathon**  
**Contributors:** Anmol & Harsh

FAULTLINE is a reusable, evidence-backed software resilience testing platform for authorized local applications. Developers define a declarative workflow contract (`workflows/*.json`) describing target URLs, allowlisted browser steps, primary mutation requests, and independent database verification invariants. FAULTLINE drives real isolated Chromium sessions via Playwright, injects controlled failures (such as post-commit response loss, pre-request drops, delayed responses, rapid double submissions, and mid-operation refreshes), independently verifies persisted application state, classifies failures deterministically, and checks reproducibility across repeated runs.

> **Scope & Honesty Disclosure:** Both `ordering_sandbox` and `reservation_sandbox` are controlled local test fixtures (not external commercial systems). All targets are strictly restricted to loopback (`127.0.0.1`, `localhost`, `::1`). Not production-ready.

---

## Architecture

- **Declarative Workflows & Adapters:**
  - `workflows/ordering_sandbox.json` & `workflows/reservation_sandbox.json` validated via Pydantic (`backend/app/workflows/schema.py`, `registry.py`).
  - `WorkflowAdapter` & `DeclarativeWorkflowAdapter` (`backend/app/engine/adapters/`) separate target app mechanics from the generic `ExperimentRunner`, `FaultStrategy`, `StateVerifier`, and `EvidenceCollector`.
- **Controlled Local Test Fixtures (`sandbox/`):**
  - **Reference Ordering Sandbox (`/vulnerable`, `/protected`):** Persistent SQLite tables verifying `one_order_per_logical_operation`.
  - **Limited-Capacity Reservation Fixture (`/reservations/vulnerable`, `/reservations/protected`):** Persistent SQLite capacity & reservation tables verifying `one_reservation_no_double_capacity_drain`.
- **Reproducibility & Evidence-Based Classification (`backend/app/reporting/classifier.py`, `backend/app/engine/experiments/runner.py`):**
  - `POST /api/runs/{run_id}/repeat` repeats an experiment `N` times with fresh run IDs, computes `Reproduced in X of N attempts`, and compares against `protected` mode.
  - Deterministic failure classification (`duplicate_operation`, `incorrect_retry_handling`, `lost_confirmation`, `frontend_backend_state_mismatch`, `unexpected_server_error`, `invariant_violation`, `incomplete_evidence`) with documented severity criteria.
- **Bounded Agent (`backend/app/agent/`):**
  - `PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT` loop restricted to 11 allowlisted Pydantic-validated tools.
  - Runs in `execution_mode = "rule_based"` when `GEMINI_API_KEY` is unset, or `execution_mode = "llm_agent"` via hardened `GeminiPlannerProvider` when configured.
- **Developer Frontend (`frontend/`):** React + TypeScript + Vite + Tailwind CSS console.

---

## Setup Instructions

### Windows (PowerShell)
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
playwright install chromium
Copy-Item backend\.env.example backend\.env

cd frontend
npm install
cd ..
```

### macOS / Linux
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
playwright install chromium
cp backend/.env.example backend/.env

cd frontend
npm install
cd ..
```

---

## Developer CLI (`python -m backend.app.cli`)

Start the local sandbox (`uvicorn sandbox.app:app --host 127.0.0.1 --port 8001`), then run FAULTLINE directly from the terminal:

```powershell
$env:PYTHONPATH = "."

# List validated declarative workflows and fault strategies
.\.venv\Scripts\python.exe -m backend.app.cli workflows
.\.venv\Scripts\python.exe -m backend.app.cli experiments

# Execute signature experiment on either workflow
.\.venv\Scripts\python.exe -m backend.app.cli run --workflow ordering_sandbox --mode vulnerable --experiment post_commit_response_loss
.\.venv\Scripts\python.exe -m backend.app.cli run --workflow reservation_sandbox --mode vulnerable --experiment post_commit_response_loss

# Repeat a run 3 times and compare against protected mode
.\.venv\Scripts\python.exe -m backend.app.cli repeat --run-id <run_id> --count 3

# Export verified bug report
.\.venv\Scripts\python.exe -m backend.app.cli report --run-id <run_id> --format markdown
```

---

## Automated Regression Tests

```powershell
$env:PYTHONPATH = "."
.\.venv\Scripts\pytest.exe backend/tests -v --tb=short
```

---

## Starting the Full Local Stack

**Windows (PowerShell):** `.\scripts\start_local.ps1`  
**macOS / Linux:** `bash scripts/start_local.sh`

- Sandbox Fixtures: `http://127.0.0.1:8001` (`/vulnerable`, `/protected`, `/reservations/vulnerable`, `/reservations/protected`)
- Backend API & Swagger: `http://127.0.0.1:8000/docs`
- Developer Console: `http://127.0.0.1:5173`

### Frontend Development & Verification (`frontend/`)

```bash
cd frontend
npm install
npm run dev      # Starts Vite dev server at http://127.0.0.1:5173 (proxies /api -> 127.0.0.1:8000)
npx tsc --noEmit # TypeScript verification
npm run build    # Production bundle output to frontend/dist/
```

To execute the live Playwright full-stack UI regression suite (Scenarios A–T, with Sandbox on `:8001`, Backend on `:8000`, and Vite on `:5173` running):
```powershell
.\.venv\Scripts\python.exe frontend/verify_ui_e2e.py full
.\.venv\Scripts\python.exe frontend/verify_ui_e2e.py reconnect
```

Frontend workspaces included: **Overview** (outcome & workflow charts + live persisted `CoverageMatrix`), **3-Min Demo Guide** (7-segment timed presentation stepper + `localStorage` Recorded Real-Run Recovery fallback), **Workflows**, **Experiments** (3-column configurator, SSE/polling monitor, Repeat reproducibility, plus full-width `FaultCausalityGraph` and `InvariantInspector`), **Compare Modes** (Vulnerable vs Protected parity verification banner, scope disclaimer, side-by-side DB records & compact causal graphs), **Investigations** (bounded agent decision graph with explicit `RULE-BASED PLANNER` / `LIVE GEMINI AGENT` / `FALLBACK MODE` badges), **Run History**, **Evidence Library** (zoomable lightbox & sanitized JSON), **Reports** (groupable findings separating `VERIFIED FACT`, `EVIDENCE-SUPPORTED INTERPRETATION`, `UNVERIFIED HYPOTHESIS`, and `SUGGESTED REMEDIATION` + JSON/Markdown downloads), and **Settings**.

Judging & demo documentation:
- [docs/FAULTLINE_DEMO_SCRIPT.md](docs/FAULTLINE_DEMO_SCRIPT.md)
- [docs/FAULTLINE_JUDGE_QUESTIONS.md](docs/FAULTLINE_JUDGE_QUESTIONS.md)
- [docs/FAULTLINE_FRONTEND_ARCHITECTURE.md](docs/FAULTLINE_FRONTEND_ARCHITECTURE.md)
- [docs/FAULTLINE_DEMO_RECOVERY.md](docs/FAULTLINE_DEMO_RECOVERY.md)

## Enabling Gemini AI Mode (Optional)

When `GEMINI_API_KEY` is unset, `GET /api/health` reports `"execution_mode": "rule_based"`. To enable live Gemini structured-output decisions:
1. Set `GEMINI_API_KEY=<your-key>` and `GEMINI_MODEL=gemini-2.5-flash` in `backend/.env` (never commit `.env`).
2. Restart the backend; `GET /api/health` will report `"execution_mode": "llm_agent"`.
3. Note: As of Session 02, live Gemini API calls remain unverified because no `GEMINI_API_KEY` was present in the development environment.

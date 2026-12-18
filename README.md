# FAULTLINE — Autonomous Software Resilience Testing Platform

**CodeWarriors India 2026 — National Hackathon**  
**Contributors:** Anmol & Harsh

FAULTLINE investigates what happens when real-world failures interrupt an application workflow—such as post-commit response loss, pre-request network drops, delayed server responses, accidental double submissions, or page refreshes mid-transaction. It executes controlled faults in an isolated Chromium browser via Playwright, independently verifies resulting SQLite database state against explicit business invariants, and generates evidence-backed JSON & Markdown bug reports.

> **Status:** Session 01 MVP implemented and verified locally. Not production-ready. All findings originate from real Playwright experiments executed against the local loopback sandbox.

---

## Architecture

- **`sandbox/`**: Controlled dual-mode ordering target (`vulnerable` vs `protected`) backed by persistent SQLite (`sandbox/db.py`) and read-only oracle endpoints (`/api/oracle/...`).
  - **Mode A (`vulnerable`):** No transaction idempotency. Retrying after a lost response commits a duplicate order.
  - **Mode B (`protected`):** Atomic SQLite `UNIQUE(run_id, logical_operation_id)` constraint. Retrying or racing returns the original committed order (`idempotent_replay: true`).
- **`backend/app/engine/`**: Isolated Playwright Chromium automation (`browser/runner.py`) with strict loopback guard, 6 reusable fault strategies (`faults/strategies.py`), independent oracle verifier (`verification/verifier.py`), and SQLite run persistence (`database/store.py`).
- **`backend/app/agent/`**: Bounded investigation agent with 10 allowlisted Pydantic-validated tools (`registry.py`), `DeterministicExperimentPlanner` (default when `GEMINI_API_KEY` is unset), and `GeminiPlannerProvider` (used when `GEMINI_API_KEY` is configured).
- **`backend/app/reporting/`**: Sanitized JSON & Markdown report generator separating independently verified facts from AI interpretations and advisory remediation.
- **`frontend/`**: React + TypeScript + Vite + Tailwind CSS developer console for launching runs, inspecting chronological events, viewing real screenshots & oracle snapshots, and downloading reports.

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

## Running the Automated Test Suite

```powershell
# Windows PowerShell
$env:PYTHONPATH = "."
.\.venv\Scripts\pytest.exe backend/tests -v
```

```bash
# macOS / Linux
PYTHONPATH=. .venv/bin/pytest backend/tests -v
```

---

## Reproducing the Signature `post_commit_response_loss` Outcome (CLI)

Run the standalone reproduction script against both `vulnerable` and `protected` sandbox modes:

```powershell
$env:PYTHONPATH = "."
.\.venv\Scripts\python.exe scripts/reproduce_signature.py
```

Expected verified output:
- **`vulnerable` mode:** `status = "failed"`, `actual_count = 2`, `expected_max_count = 1` (duplicate order bug reproduced).
- **`protected` mode:** `status = "passed"`, `actual_count = 1`, `expected_max_count = 1` (idempotency invariant preserved).

---

## Starting the Full Stack Locally

**Windows (PowerShell):**
```powershell
.\scripts\start_local.ps1
```
**macOS / Linux:**
```bash
bash scripts/start_local.sh
```

Or in 3 separate terminals:
1. Sandbox: `uvicorn sandbox.app:app --host 127.0.0.1 --port 8001`
2. Backend API: `uvicorn backend.app.main:app --host 127.0.0.1 --port 8000` (Swagger UI: `http://127.0.0.1:8000/docs`)
3. Frontend Console: `cd frontend && npm run dev` (`http://127.0.0.1:5173`)

## Enabling Gemini AI Mode (Optional)

By default (with `GEMINI_API_KEY` unset), FAULTLINE runs in `deterministic_planner` mode and labels it honestly. To enable live Gemini structured-output tool planning:
1. Set `GEMINI_API_KEY=<your-key>` in `backend/.env` (never commit `.env`).
2. Optionally set `GEMINI_MODEL=gemini-2.5-flash`.
3. Restart the backend; `GET /api/health` will report `"ai_mode": "gemini"` and `"ai_enabled": true`.

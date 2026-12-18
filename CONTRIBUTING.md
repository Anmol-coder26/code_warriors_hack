# Contributing to FAULTLINE

## Repository & Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/Anmol-coder26/code_warriors_hack.git
   cd code_warriors_hack
   ```

2. Create a Python virtual environment and install backend dependencies:
   **Windows (PowerShell):**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r backend/requirements.txt
   playwright install chromium
   ```
   **macOS / Linux:**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r backend/requirements.txt
   playwright install chromium
   ```

3. Copy environment template (never commit `.env`):
   ```bash
   cp backend/.env.example backend/.env
   ```

## Branch Naming Conventions

- `main`: Stable, verified baseline.
- `feat/<short-topic>`: New engine capabilities, fault strategies, or UI features (e.g., `feat/faultline-engine`, `feat/frontend-workspace`).
- `fix/<short-topic>`: Bug fixes and reliability improvements.
- `docs/<short-topic>`: Documentation and API contract updates.

## Local Development & Coordination with Harsh

- **Backend & Engine:** Owned in `backend/`, `sandbox/`, and `docs/API_CONTRACT.md`.
- **Frontend:** Owned in `frontend/`, consuming the FastAPI endpoints documented in `docs/API_CONTRACT.md`.
- Keep backend and frontend cleanly separated. Update `docs/API_CONTRACT.md` whenever any request/response schema or route changes.
- Never commit `.env`, API keys, SQLite `.db` files, `node_modules/`, `.venv/`, or un-sanitized runtime artifacts.

## Running Tests

```powershell
.\.venv\Scripts\pytest backend/tests -v
```

# FAULTLINE — Live Demonstration Recovery Playbook

This playbook covers failure modes that can occur during a live hackathon demonstration and documents the exact recovery mechanisms implemented in FAULTLINE.

---

## 1. Gemini API Key Missing, Rate-Limited, or Disconnected
- **Expected UI behavior:** Health status and **Investigations** banner automatically display `RULE-BASED PLANNER` (`execution_mode = "rule_based"`) or `FALLBACK MODE` with `provider_fallback_reason`.
- **Action for presenter:** No intervention needed. Note transparently to judges that bounded autonomous exploration continues deterministically without hallucinating LLM reasoning, and Gemini acts purely as a structured planner when configured.

## 2. Backend (`127.0.0.1:8000`) Stops or Disconnects Mid-Demo
- **Expected UI behavior:**
  - TopBar flips to `API Disconnected`.
  - Global red alert banner renders with two actions: **Open Demo Recovery** and **Retry Connection**.
- **Action for presenter:**
  1. Click **Open Demo Recovery** → jumps directly to **3-Min Demo Guide**.
  2. Click **Load Recorded Real-Run Snapshot** → loads previously executed real SQLite runs preserved in `localStorage` (`faultline_recorded_demo_v1`).
  3. **Rule of honesty:** Explain explicitly to judges (and point to the amber banner) that FAULTLINE is showing *previously recorded real SQLite executions*, not live runs, while restarting the backend:
     ```powershell
     $env:PYTHONPATH = "."
     .\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
     ```
  4. Once restarted, click **Return to Live Mode** or **Retry Connection** — workspace restores live polling cleanly.

## 3. Sandbox Fixture (`127.0.0.1:8001`) Down or Timed Out
- **Expected UI behavior:** `/api/health` reports sandbox unreachable; live runs fail cleanly or enter `blocked` / `inconclusive` state with captured `runtime_error` (never left stuck as `running`).
- **Recovery command:**
  ```powershell
  $env:PYTHONPATH = "."
  .\.venv\Scripts\python.exe -m uvicorn sandbox.app:app --host 127.0.0.1 --port 8001
  ```
- Click **Refresh** in TopBar, then re-run the experiment.

## 4. SSE Live Stream Interrupted During Run
- **Expected UI behavior:** `ExperimentsPage` receives `EventSource` `onError`, switches `streamMode` badge automatically from `LIVE (SSE)` to `LIVE (POLLING)` every `650ms`, and fetches terminal state cleanly on completion.

## 5. Pre-Commit Condition Fails During Live Response-Loss Attempt (`inconclusive`)
- **Expected UI behavior:** If the server request never committed before interception, `StateVerifier` marks the run `inconclusive` (`preconditions_met: false`), **InvariantInspector** highlights `INCONCLUSIVE`, and **FaultCausalityGraph** marks unconfirmed stages as `unavailable`.
- **Action for presenter:** Do not interpret `inconclusive` as `passed` or `failed`. Verify sandbox `:8001` health, inspect causal node logs, and re-run cleanly.

## 6. Clean Restart Check (Cold Start Verification)
1. Terminal 1 (Sandbox): `$env:PYTHONPATH="."; .\.venv\Scripts\python.exe -m uvicorn sandbox.app:app --host 127.0.0.1 --port 8001`
2. Terminal 2 (Backend): `$env:PYTHONPATH="."; .\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000`
3. Terminal 3 (Frontend): `cd frontend; npm run dev -- --host 127.0.0.1 --port 5173`
4. Confirm `/api/health` returns `status: "ok"` and `sandbox_reachable: true` before starting demo.

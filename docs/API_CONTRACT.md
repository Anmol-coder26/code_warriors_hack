# FAULTLINE Backend API Contract (For Frontend & Integration)

**Base URL (default local dev):** `http://127.0.0.1:8000`  
**OpenAPI Spec:** `http://127.0.0.1:8000/openapi.json`  
**Swagger UI:** `http://127.0.0.1:8000/docs`

> All experiment targets are strictly restricted to loopback (`127.0.0.1`, `localhost`, `::1`).

---

## Required Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `FAULTLINE_HOST` | `127.0.0.1` | FastAPI listen host |
| `FAULTLINE_PORT` | `8000` | FastAPI listen port |
| `FAULTLINE_DB_PATH` | `backend/data/faultline.db` | SQLite path for runs, events, evidence, reports |
| `FAULTLINE_ARTIFACTS_DIR` | `artifacts/runs` | Root folder for per-run screenshots & logs |
| `SANDBOX_BASE_URL` | `http://127.0.0.1:8001` | Loopback URL of controlled ordering sandbox |
| `SANDBOX_DB_PATH` | `sandbox/data/sandbox.db` | SQLite path for sandbox orders |
| `PLAYWRIGHT_HEADLESS` | `true` | Headless Chromium toggle |
| `PLAYWRIGHT_TIMEOUT_MS` | `15000` | Default Playwright action/navigation timeout |
| `GEMINI_API_KEY` | `""` | Optional Gemini API key; when empty, backend runs in `deterministic_planner` mode |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model ID when `GEMINI_API_KEY` is set |
| `AGENT_MAX_ITERATIONS` | `6` | Hard iteration limit for autonomous investigation |
| `AGENT_MAX_DURATION_SECONDS` | `120` | Hard runtime limit for autonomous investigation |

---

## Execution & Verification States

- **`lifecycle_status`:** `"queued"` | `"running"` | `"completed"` | `"error"`
- **`verification.status`:** `"passed"` | `"failed"` | `"blocked"` | `"inconclusive"` | `"not_executed"`
  - `"failed"` on `post_commit_response_loss` means the invariant was violated (e.g., duplicate order reproduced: `actual_count = 2`, `expected_max_count = 1`).
  - `"passed"` means the invariant held (`actual_count = 1`).
  - `"inconclusive"` means experiment preconditions (e.g., initial commit before response abort) were not satisfied.
  - `"blocked"` means a runtime/browser error prevented experiment completion.

---

## Endpoints

### 1. `GET /api/health`
Check backend readiness, active AI planner mode, and sandbox reachability.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "service": "faultline-backend",
  "ai_mode": "deterministic_planner",
  "ai_enabled": false,
  "sandbox_base_url": "http://127.0.0.1:8001",
  "sandbox_reachable": true
}
```

### 2. `GET /api/experiments`
List all available fault strategies with metadata, injection points, preconditions, and expected invariants.

**Response `200 OK`:** Array of `FaultStrategyMetadata`:
```json
[
  {
    "name": "post_commit_response_loss",
    "title": "Post-Commit Response Loss (Signature Experiment)",
    "description": "...",
    "injection_point": "POST /api/{mode}/orders response delivery to browser",
    "preconditions": ["..."],
    "execution_logic": "...",
    "expected_invariant": "one_order_per_logical_operation (actual_count == 1)"
  }
]
```

### 3. `POST /api/runs`
Trigger a real Playwright fault-injection experiment run.

**Query Parameters:**
- `wait` (`boolean`, default `false`): If `false`, queues background execution and returns `202 Accepted` immediately with `run_id` for polling/SSE. If `true`, waits until completion and returns `201 Created`.

**Request Body (`RunCreateRequest`):**
```json
{
  "sandbox_mode": "vulnerable",
  "experiment": "post_commit_response_loss",
  "item_name": "Mechanical Keyboard",
  "quantity": 1,
  "customer_note": "FAULTLINE test order",
  "delay_ms": 2500
}
```
Allowed `sandbox_mode`: `"vulnerable"` | `"protected"`  
Allowed `experiment`: `"baseline_normal"` | `"post_commit_response_loss"` | `"pre_request_interruption"` | `"delayed_response"` | `"repeated_submission"` | `"refresh_during_operation"`

**Response `202 Accepted` (or `201 Created` when `wait=true`):** `RunRecord`
```json
{
  "run_id": "run-3a8f12c9b001",
  "sandbox_mode": "vulnerable",
  "experiment": "post_commit_response_loss",
  "target_url": "http://127.0.0.1:8001/vulnerable",
  "logical_operation_id": null,
  "lifecycle_status": "queued",
  "verification": null,
  "strategy_metadata": { "..." : "..." },
  "actual_outcome": null,
  "runtime_error": null,
  "created_at": "2026-12-18T02:45:00+00:00",
  "started_at": null,
  "completed_at": null,
  "evidence_ids": []
}
```

### 4. `GET /api/runs`
Retrieve persisted experiment runs (most recent first).
- Query param: `limit` (default `50`, `1..200`).
- Response `200 OK`: `RunRecord[]`

### 5. `GET /api/runs/{run_id}`
Retrieve a single `RunRecord` including `verification` once finished.
- Response `200 OK`: `RunRecord`
- Error `404 Not Found`: `{"detail": "Run '<run_id>' not found"}`

### 6. `GET /api/runs/{run_id}/events`
Retrieve chronological `WorkflowEvent[]` captured during the run (`setup`, `browser`, `fault`, `oracle`, `verification`, `cleanup`, `error`).

**Response `200 OK`:**
```json
[
  {
    "event_id": "evt-9f2a1c443310",
    "run_id": "run-3a8f12c9b001",
    "timestamp": "2026-12-18T02:45:01+00:00",
    "phase": "fault",
    "event_type": "server_committed_before_abort",
    "message": "Server returned HTTP 201; aborting response delivery to browser",
    "data": {"server_status": 201}
  }
]
```

### 7. `GET /api/runs/{run_id}/stream`
Real Server-Sent Events (`text/event-stream`) streaming persisted `workflow_event` entries and terminal `run_status` completion event.

### 8. `GET /api/runs/{run_id}/evidence`
List captured evidence metadata (`screenshot`, `network_log`, `console_log`, `oracle_snapshot`). No raw host paths are exposed.

**Response `200 OK`:** `EvidenceItem[]`
```json
[
  {
    "evidence_id": "ev-0a1b2c3d4e5f",
    "run_id": "run-3a8f12c9b001",
    "kind": "screenshot",
    "label": "02 Browser error state after post-commit response loss",
    "filename": "02_after_fault_error.png",
    "content_type": "image/png",
    "created_at": "2026-12-18T02:45:02+00:00",
    "metadata": {"url": "http://127.0.0.1:8001/vulnerable?run_id=run-3a8f12c9b001"}
  }
]
```

### 9. `GET /api/runs/{run_id}/evidence/{evidence_id}/file`
Download or render an evidence artifact (PNG screenshot or sanitized JSON log).
- Response `200 OK`: Binary `image/png` or `application/json`
- Error `404 Not Found` if `run_id` or `evidence_id` does not exist.

### 10. `GET /api/runs/{run_id}/report`
Retrieve the generated bug report for a completed run.
- Query param: `format` = `"json"` (default) | `"markdown"`
- Response `200 OK`: `BugReport` JSON (or `text/markdown` when `format=markdown`)
- Error `409 Conflict`: Report not yet generated while run is still running or blocked before verification.

### 11. Autonomous Investigation Agent Endpoints
- `GET /api/agent/tools` — Lists allowlisted tool specs (`AgentToolSpec[]`).
- `POST /api/agent/investigate` — Runs a bounded investigation (`{"sandbox_mode": "vulnerable" | "protected", "max_iterations": 6}`) and returns `AgentSessionResponse` including `planner_mode` (`"gemini"` or `"deterministic_planner"`), `steps`, and verified `summary`.
- `GET /api/agent/sessions` — Lists saved investigation sessions.
- `GET /api/agent/sessions/{session_id}` — Retrieves a specific investigation session.

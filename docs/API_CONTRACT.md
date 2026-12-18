# FAULTLINE Backend API Contract (Session 02 — For Frontend & Integration)

**Base URL (default local dev):** `http://127.0.0.1:8000`  
**OpenAPI Spec:** `http://127.0.0.1:8000/openapi.json`  
**Swagger UI:** `http://127.0.0.1:8000/docs`

> All workflow targets are strictly restricted to authorized loopback origins (`127.0.0.1`, `localhost`, `::1`).

---

## Execution & Verification States

- **`lifecycle_status`:** `"queued"` | `"running"` | `"completed"` | `"failed"` | `"blocked"` | `"inconclusive"` | `"error"`
- **`verification.status`:** `"passed"` | `"failed"` | `"blocked"` | `"inconclusive"` | `"not_executed"`
- **`execution_mode` (Agent / Health):** `"llm_agent"` (when `GEMINI_API_KEY` is configured and active) | `"rule_based"` (honest deterministic planner when key is unset or unavailable)

---

## Endpoints

### 1. `GET /api/health`
**Captured Runtime Response (`200 OK`):**
```json
{
  "status": "ok",
  "service": "faultline-backend",
  "execution_mode": "rule_based",
  "ai_mode": "deterministic_planner",
  "ai_enabled": false,
  "sandbox_base_url": "http://127.0.0.1:8001",
  "sandbox_reachable": true,
  "workflow_count": 2
}
```

### 2. `GET /api/workflows`
Returns validated declarative `WorkflowConfig[]` definitions loaded from `workflows/*.json` (e.g., `ordering_sandbox`, `reservation_sandbox`).

### 3. `GET /api/experiments`
Returns `FaultStrategyMetadata[]` for all 6 fault strategies: `baseline_normal`, `post_commit_response_loss`, `pre_request_interruption`, `delayed_response`, `repeated_submission`, `refresh_during_operation`.

### 4. `POST /api/runs`
Triggers a real Playwright experiment run bounded by the engine concurrency semaphore (`max_concurrent_browsers=2`).

**Query Parameters:**
- `wait` (`boolean`, default `false`): `false` returns `202 Accepted` immediately with `run_id` for polling or SSE; `true` waits for completion and returns `201 Created`.

**Request Example:**
```json
{
  "workflow_id": "ordering_sandbox",
  "sandbox_mode": "vulnerable",
  "experiment": "post_commit_response_loss",
  "inputs": {},
  "item_name": "Mechanical Keyboard",
  "quantity": 1,
  "customer_note": "FAULTLINE test order",
  "delay_ms": 2500
}
```
*(For `reservation_sandbox`, omit or pass `"inputs": {"slot_name": "GPU Cluster Node 1", "seats": 2, "requester_name": "QA"}` — defaults from `workflows/reservation_sandbox.json` apply when omitted.)*

**Errors:** `400 Bad Request` (unsupported mode/fault or unauthorized target origin), `404 Not Found` (unknown `workflow_id`).

### 5. `POST /api/runs/{run_id}/repeat`
Repeats an existing run across `repeat_count` (`1..5`) fresh isolated executions and optionally executes a protected-mode regression check.

**Request Body (`RunRepeatRequest`):**
```json
{
  "repeat_count": 3,
  "compare_protected": true
}
```

**Response (`200 OK`, `ReproducibilityResult`):**
Contains `total_attempts`, `fault_confirmed_count`, `reproduced_count`, `passed_count`, `inconclusive_count`, `blocked_count`, `reproduction_label` (e.g. `"Reproduced in 3 of 3 attempts"`), `attempt_runs[]`, and `protected_comparison`.

### 6. `GET /api/runs` & `GET /api/runs/{run_id}`
Retrieves persisted `RunRecord` entries (surviving backend restarts via SQLite).

**Captured Runtime `verification` inside `RunRecord` (`run-e06806d4a68b`):**
```json
{
  "run_id": "run-e06806d4a68b",
  "workflow_id": "ordering_sandbox",
  "experiment": "post_commit_response_loss",
  "invariant": "one_order_per_logical_operation",
  "expected_max_count": 1,
  "expected_min_count": 1,
  "actual_count": 2,
  "status": "failed",
  "preconditions_met": true,
  "failure_stage": "post_commit_response_failure",
  "details": "FAIL (Duplicate Operation Reproduced): Initial request committed (count=1), response was lost before reaching browser, retry re-executed operation, resulting in 2 committed records for 1 logical operation (expected max 1).",
  "evidence_ids": [
    "ev-844f68214204",
    "ev-f54348cd2676",
    "ev-693ff6fefbbc",
    "ev-8a64c0fb22c1",
    "ev-6e8118f4ab60",
    "ev-c709ef77ee7d",
    "ev-bf89d9760345"
  ],
  "duration_ms": 1797
}
```

### 7. `GET /api/runs/{run_id}/events` & `GET /api/runs/{run_id}/stream`
Chronological `WorkflowEvent[]` list and real Server-Sent Events (`text/event-stream`) emitting `workflow_event` and terminal `run_status`.

### 8. `GET /api/runs/{run_id}/evidence` & `GET /api/runs/{run_id}/evidence/{evidence_id}/file`
Sanitized evidence metadata and safe artifact download (PNG screenshots, sanitized `network_log.json`, `console_log.json`, `oracle_*.json`). Path traversal is rejected with `400`/`404`.

### 9. `GET /api/runs/{run_id}/report`
Supports `?format=json` (default) or `?format=markdown`. Returns `BugReport` with `classification` (`categories`, `severity`, `severity_rationale`), `verified_finding`, `potential_explanation`, and `suggested_remediation`.

### 10. Autonomous Investigation Agent Endpoints
- `GET /api/agent/tools` — Lists the 11 allowlisted Pydantic-validated tool specs.
- `POST /api/agent/investigate` — Accepts `{"workflow_id": "ordering_sandbox", "sandbox_mode": "vulnerable", "objective": "...", "max_iterations": 6, "max_experiments": 5}` and returns `AgentSessionResponse` with `execution_mode` (`"llm_agent"` or `"rule_based"`), `phase_trace` (`PLAN -> EXECUTE -> OBSERVE -> VERIFY -> ADAPT`), `observation`, `adaptation`, and grounded `summary`.
- `GET /api/agent/sessions` & `GET /api/agent/sessions/{session_id}` — Persisted agent investigation history.

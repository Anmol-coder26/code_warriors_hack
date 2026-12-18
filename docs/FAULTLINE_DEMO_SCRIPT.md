# FAULTLINE — 3-Minute Competition Demo Script

**Core Positioning:** `OBSERVATION + CONTROLLED FAILURE + INDEPENDENT VERIFICATION + REPRODUCIBILITY`  
**Signature Headline:** *One Logical Operation. One Lost Response. Two Actual Database Outcomes.*

---

## Segment Breakdown (180 Seconds)

### 0:00 – 0:20 | The Business Problem
- **Say:** "Conventional automated tests verify the happy path—can a user click Buy and see Success? Real production outages happen when networks fail mid-transaction: a server commits a database write, the HTTP response drops on the way back, the UI shows an error, and a confused user hits Retry."
- **Show:** **3-Min Demo Guide** header & Overview metrics / Coverage Matrix (all real persisted runs, zero fake stats).

### 0:20 – 0:40 | Authorized Target Workflow
- **Show:** **Workflows** workspace (`ordering_sandbox`, plus `reservation_sandbox` proving multi-workflow adapter reuse).
- **Point out:**
  - Declarative Pydantic workflow contract (loopback-only allowed origins, step sequence, client `logical_operation_id`, mutation endpoint regex, and read-only SQLite verification oracle).
  - Security boundary: only authorized local sandbox fixtures are permitted; arbitrary external domains or shell commands are rejected.

### 0:40 – 1:30 | Controlled Fault Injection on Vulnerable Mode
- **Action:** Click **1. Run Live Vulnerable** in **3-Min Demo Guide** (or launch `ordering_sandbox` / `vulnerable` / `post_commit_response_loss` in **Experiments**).
- **Narrate live stages (`PLAN → EXECUTE → OBSERVE → VERIFY → ADAPT`):**
  1. Chromium loads `/sandbox/vulnerable`, captures a unique client `logical_operation_id`.
  2. Chromium submits the order. Playwright intercepts the `POST`, lets it commit Order #1 in SQLite, confirms via the backend oracle that `actual_count == 1`, then **aborts only response delivery** (`route.abort`) back to the browser.
  3. The browser renders a failure message and **Retry** button, unaware the order succeeded.
  4. Fault interception disables and Chromium clicks **Retry** using the *same* `logical_operation_id`.

### 1:30 – 2:00 | Invariant Violation & Causal Evidence
- **Show:** **Fault Causality Visualization** + **Invariant Inspector** (`Experiments` / `Demo Guide`):
  - Point out the highlighted `RESPONSE FAILURE` -> `RETRY` -> `INVARIANT RESULT` causal chain and `UI vs Business Invariant Divergence` banner ("Browser interaction completed cleanly, yet business invariant failed").
  - Show **Independent Database Verification**: `Expected Max: 1`, `Actual Committed: 2` → **FAILED (Duplicate Operation Reproduced)**.
  - Open screenshot / `oracle_final.json` showing two persisted SQLite rows sharing one `logical_operation_id`.

### 2:00 – 2:30 | Equivalent Experiment on Protected Mode
- **Action:** Click **2. Run Live Protected** (same workflow `ordering_sandbox`, same strategy `post_commit_response_loss`, `sandbox_mode = protected`).
- **Narrate:** Mode B enforces atomic uniqueness in SQLite by `logical_operation_id`. When the response drops and Chromium retries, the database returns the original operation instead of inserting a duplicate row.

### 2:30 – 2:45 | Side-by-Side Verified Outcome & Reproducibility
- **Show:** **Compare Modes**:
  - Verified Condition Parity banner confirming identical workflow & fault strategy.
  - Side-by-side SQLite record cards & compact Fault Causality Graphs: **Vulnerable = 2 orders (FAIL)** vs **Protected = 1 order (PASS)**.
  - Mention `POST /api/runs/{id}/repeat` verifying consistent reproduction (`X of Y completed attempts`), plus honest scope disclaimer (passing one controlled test does not imply universal security).

### 2:45 – 3:00 | Evidence-Backed Bug Report & Extensibility
- **Show:** **Reports** (structured 4-tier epistemic view separating **VERIFIED FACT**, **EVIDENCE-SUPPORTED INTERPRETATION**, **UNVERIFIED HYPOTHESIS**, and **SUGGESTED REMEDIATION**; downloadable JSON & Markdown).
- **Close:** Open **Workflows** / **Coverage Matrix** to show `reservation_sandbox` running the identical generic engine against a separate business invariant (*"one reservation must not drain capacity twice"*), plus bounded autonomous **Agent Investigations** (`rule_based` planner or structured `llm_agent` via Gemini).

# FAULTLINE — Technical Judge Q&A Guide

### 1. What problem does FAULTLINE solve?
FAULTLINE detects state-corrupting defects triggered by partial failures—specifically **ambiguous failure states** where a backend commits a transaction, the client never receives confirmation, and a user retry (or double submission / refresh) violates business invariants such as creating duplicate orders or double-draining reservation capacity.

### 2. How is FAULTLINE different from conventional automated testing?
Conventional UI tests assert client-visible behavior ("did the toast appear?"). Under response loss or network interruption, a browser can show an error and succeed on retry while silently corrupting the backend database. FAULTLINE evaluates **database invariants independently of browser UI state**, explicitly separating *UI completion* from *business correctness*.

### 3. What makes its investigation autonomous?
In the **Investigations** workspace (`POST /api/agent/investigate`), FAULTLINE runs a bounded **PLAN → EXECUTE → OBSERVE → VERIFY → ADAPT** loop over an explicit allowlisted tool registry (`WorkflowAdapter` inspection, baseline, fault strategies, state verification, report generation). Each step inspects structured verification outcomes (`passed`, `failed`, `inconclusive`, `blocked`) before selecting the next fault or terminating cleanly within configured iteration/experiment budgets.

### 4. How are findings independently verified?
The browser engine never trusts UI confirmation banners or an LLM summary. After execution, `StateVerifier` queries the target's read-only verification oracle endpoint scoped by `logical_operation_id` and persists raw `oracle_final.json` snapshots. Deterministic invariant rules set `passed`, `failed`, `inconclusive`, or `blocked` (`EXPECTED MAX: 1` vs `ACTUAL COMMITTED`). If the initial commit before response loss cannot be confirmed, the run is marked `inconclusive` rather than failed or passed.

### 5. How is it different from simply using Playwright?
Playwright is only the browser driver inside `WorkflowAdapter`. FAULTLINE adds:
- A declarative Pydantic workflow contract (`WorkflowConfig`) decoupleable across targets.
- Pre-commit oracle verification *during* live route interception (`post_commit_response_loss`).
- Independent SQLite state verification and causal graph attribution (`FaultCausalityGraph`).
- Multi-attempt reproducibility analysis and protected-mode regression parity checks.
- Bounded autonomous agent orchestration and 4-tier epistemic bug reporting.

### 6. What role does Gemini actually perform?
When `GEMINI_API_KEY` is configured on the backend, Gemini acts strictly as a structured decision planner proposing the next allowlisted tool call from structured observations. It never runs shell commands, never writes/executes arbitrary code, and **cannot override deterministic verification verdicts**. When `GEMINI_API_KEY` is absent or unavailable, FAULTLINE transparently runs and labels `RULE-BASED PLANNER` (`execution_mode = "rule_based"`) and `FALLBACK MODE`—never misrepresenting deterministic logic as an LLM.

### 7. How are false positives minimized?
1. **Precondition gating:** In `post_commit_response_loss`, the engine confirms via oracle that the first request actually committed to SQLite *before* claiming post-commit response loss occurred (`preconditions_met`). Otherwise, status becomes `inconclusive`.
2. **Independent oracle queries:** Verdicts come strictly from persisted database record counts, not heuristics or LLM text.
3. **Completed-attempt denominator:** Reproducibility reports (`X of Y completed attempts`) exclude blocked/inconclusive runs from false pass/fail counts.

### 8. How does FAULTLINE reproduce findings?
`POST /api/runs/{run_id}/repeat` creates isolated fresh runs under fresh `logical_operation_id` tokens, records fault-injection confirmation and committed counts per attempt, computes reproduction ratios across completed attempts, and can run an equivalent `protected` comparison run under identical workflow/fault parameters.

### 9. Can it support different application workflows?
Yes. Both `ordering_sandbox` (one order per logical operation) and `reservation_sandbox` (no double capacity drain per logical reservation) execute through the same generic declarative `WorkflowConfig` schema, `ExperimentRunner`, `FaultStrategy` implementations, `StateVerifier`, `EvidenceCollector`, and frontend `InvariantInspector` / `CoverageMatrix`.

### 10. How does it avoid unauthorized targets and external scanning?
Target origins are enforced against declared `allowed_origins` restricted to loopback (`127.0.0.1`, `localhost`, `::1`). Playwright intercepts and blocks outbound external resource navigation during runs, the frontend prohibits arbitrary target URL entry, and evidence endpoints sanitize file paths and prevent directory traversal.

### 11. How does the frontend separate facts from speculation?
Across **Reports**, **Invariant Inspector**, and **Fault Causality Graph**:
- Causal nodes mark each stage explicitly as `VERIFIED EVENT`, `INFERRED LINK`, or `UNAVAILABLE`.
- Bug reports isolate **VERIFIED FACT**, **EVIDENCE-SUPPORTED INTERPRETATION**, **UNVERIFIED HYPOTHESIS**, and **SUGGESTED REMEDIATION** without invented numeric severity scores, confidence percentages, or estimated dollar losses.

### 12. How does FAULTLINE stay resilient during a live demo?
If Gemini is offline, the agent cleanly uses `rule_based` / `FALLBACK MODE`. If SSE streaming drops, `ExperimentsPage` falls back automatically to polling. If the FastAPI backend disconnects mid-demo, `App.tsx` alerts the operator with a one-click **Open Demo Recovery** button, allowing **3-Min Demo Guide** to display cached real SQLite runs explicitly labeled `RECORDED REAL RUN (OFFLINE / CACHED — NOT A LIVE EXECUTION)` until the backend reconnects.

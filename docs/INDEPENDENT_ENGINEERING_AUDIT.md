# FAULTLINE — Independent Adversarial Engineering Audit (Session 05)

**Auditor Role:** Skeptical Principal Software Engineer (Frontend & Full-Stack Integration)  
**Repository:** `https://github.com/Anmol-coder26/code_warriors_hack`  
**Frontend Branch:** `feat/faultline-frontend` (Baseline audited: `366a7e4`; Hardening commits: `95fcefc`, `83039bc`, plus final audit commit)  
**Backend Baseline (`feat/faultline-engine`):** `e70bc7e` (unmodified)  
**Audit Harness Location:** [audit_adversarial.py](file:///D:/New%20folder/frontend/audit_adversarial.py) & [verify_ui_e2e.py](file:///D:/New%20folder/frontend/verify_ui_e2e.py)

---

## 1. Requirement-to-Evidence Traceability Matrix

Every path below was traced end-to-end across UI handler → HTTP/SSE endpoint → backend engine/SQLite → API response → rendered DOM:

| Capability | Implementation Location | Actual Runtime Evidence | Remaining Weakness |
|---|---|---|---|
| **Experiment Execution** | `ExperimentsPage.tsx`, `api.ts`, `routes.py` (`POST /api/runs`) | Executed live across `ordering_sandbox`, `reservation_sandbox`, and isolated 3rd fixture `voucher_claim_sandbox` via Vite proxy (`127.0.0.1:5173` → `127.0.0.1:8000`) | None blocking; fixed pre-launch stale DOM bug in `83039bc` |
| **Live Investigation Timeline & SSE** | `ExperimentsPage.tsx`, `api.ts` (`subscribeRunStream`), `routes.py` (`/stream`) | Observed real `PLAN/EXECUTE/OBSERVE/VERIFY/ADAPT` phases; verified SSE abort triggers automatic switch to `LIVE (POLLING)` (`failure_sse_fallback_to_polling: true`) | Polling intervals overlap cleanly via `loadSeqRef`, though no exponential backoff on sustained polling errors |
| **Fault Causality Graph** | `FaultCausalityGraph.tsx` | All 8 stages bind deterministically to `workflow_event` + `evidence` items; clicking stage `4. fault_injection` inspects real HTTP abort/commit JSON payloads | Timeline layout uses linear order from `findEvent(...)` rather than displaying partial retry loops if >1 retry occurs |
| **Invariant Inspector** | `InvariantInspector.tsx`, `verifier.py` | Displays SQLite `actual_count`, expected range `1..1`, `logical_operation_id`, `ORD-`/`RES-`/`CLA-` IDs, `BROWSER SUCCESS ≠ BUSINESS CORRECTNESS` divergence, and missing `oracle_final.json` warnings | Fixed cross-workflow contamination (`activeRun.workflow_id` lookup) & atomic snapshot loading (`83039bc`) |
| **Reproducibility Analysis** | `ExperimentsPage.tsx`, `runner.py` (`POST /api/runs/{id}/repeat`) | Reproduced `2 of 2 completed attempts` against fresh isolated run IDs + compared Protected mode (`actual_count=1`, `passed`) | Repeats execute with workflow default inputs rather than original `inputs` override (backend `RunManager.repeat_run` limitation) |
| **Coverage Matrix** | `CoverageMatrix.tsx`, `OverviewPage.tsx` | Dynamically populates rows (`ordering_sandbox`, `reservation_sandbox`, and injected `voucher_claim_sandbox`); synthetic unverified-completed run renders `Inconclusive`, blocked renders `Blocked / Error` | None blocking after `95fcefc` removed false-positive `lifecycle_status === "completed"` pass promotion |
| **Agent Investigation** | `InvestigationsPage.tsx`, `orchestrator.py`, `registry.py` | Fresh clean-state run (`agt-a2509684f668`, `agt-740b3a383f26`) persisted in SQLite `agent_sessions`, displaying `RULE-BASED PLANNER` and decision trace | Backend `AgentSessionResponse` does not return saved `objective`; rule planner ignores custom `supported_faults` on arbitrary workflows |
| **Evidence Inspection** | `EvidenceLibraryPage.tsx`, `store.py` | PNGs decode cleanly (`complete && naturalWidth > 0`); missing PNG (`404`) triggers fallback card; malformed JSON triggers `evidence-json-error` banner | None blocking |
| **Vulnerable vs Protected Comparison** | `ComparisonPage.tsx` | Displays side-by-side parity check, `ORD-` / `RES-` / dynamic IDs, compact causal graphs, and explicit non-universal security boundary notice | Does not compare arbitrary input variations between runs (checks workflow + experiment + mode) |
| **Report Generation & Export** | `ReportsPage.tsx`, `generator.py` (`GET /api/runs/{id}/report`) | Verified 4 epistemic tiers (`VERIFIED FACT`, `EVIDENCE-SUPPORTED INTERPRETATION`, `UNVERIFIED HYPOTHESIS`, `SUGGESTED REMEDIATION`) and valid Markdown download (`faultline-run-47e3a27fe6e9.md`) | None blocking |

---

## 2. Verified Capabilities

- **Clean-State Independence (Objective 3):** Starting from completely empty SQLite databases (`sandbox_audit.db` & `faultline_audit.db`), Overview renders `"No Experiments Executed Yet"`, then real browser runs execute end-to-end without any seeded historical state.
- **Extensibility Proof with 3rd Workflow (Objective 6):** Registering `voucher_claim_sandbox` (table `voucher_claims`, primary key `claim_id` `CLA-...`, invariant `one_voucher_claim_per_operation`, custom `default_inputs: { voucher_code, claim_units }`) through `WorkflowRegistry` + an isolated fixture endpoint ran end-to-end through Workflows → Experiments dynamic form (`data-testid="dynamic-workflow-inputs"`) → Fault Injection → Invariant Inspector (`CLA-...`) → Evidence Library filter → Overview Coverage Matrix **with zero workflow-specific frontend edits** after fixing Session 05's dynamic input & ID extraction gaps.
- **Database Integrity Matches UI:** Direct `sqlite3` queries against isolated sandbox & faultline DBs exactly matched rendered IDs, counts, and capacity drains (`reserved_seats = 4` vs `total_capacity = 5` on double reservation).
- **Failure Resilience (Objective 8):** Explicitly tested and observed safe UI handling for missing `oracle_final.json` (HTTP 404), missing screenshots (HTTP 404), malformed JSON payloads, missing reports (HTTP 409), stale async race conditions between Slow Run A and Fast Run B, browser reload persistence mid-investigation, SSE disconnect fallback to polling, and backend disconnect → offline Recorded Snapshot recovery → reconnect.

---

## 3. Claims That Could Not Be Verified

1. **Live Gemini LLM Reasoning (`execution_mode = "llm_agent"`):** **BLOCKED / UNVERIFIED.** `GEMINI_API_KEY` is not set in the audit environment. `GET /api/health` honestly returned `execution_mode="rule_based"`, `ai_mode="deterministic_planner"`, `ai_enabled=false`. Unit tests verified `GeminiPlannerProvider` error handling with mocked exceptions, not live Google Gemini network calls.
2. **External / Non-Reference Production Web Targets:** Out of authorized scope by design (`is_loopback_url` restricts all navigation and requests to `127.0.0.1` / `localhost` / `::1`).
3. **True Arbitrary Invariant Semantics (`expected_min_count == 0` on `post_commit_response_loss` or custom SQL predicates):** `post_commit_response_loss` in `verifier.py` checks `committed_before_fault >= 1`; workflows where valid first commit = 0 or relational cross-table invariants beyond row count are not natively expressed by row-count `WorkflowConfig`.

---

## 4. Test Weaknesses Discovered & Remediated (Objective 2)

| Discovered Weakness | Audit Finding | Fix Applied |
|---|---|---|
| **Conditional Agent Execution in E2E (`verify_ui_e2e.py`)** | Scenario N had `if count == 0: click("Start Bounded Investigation")`. Because pre-existing SQLite runs had `agt-d8788b2a5f56` from earlier testing, **Scenario N silently skipped calling `POST /api/agent/investigate`!** | Replaced conditional check with mandatory click + `expect_response("/api/agent/investigate")` asserting a newly generated `agt-...` session ID. |
| **Shared Dirty Database in UI E2E** | Running `verify_ui_e2e.py` against `backend/data/faultline.db` meant Overview/CoverageMatrix/Comparison could pass using 80 historical runs. | Built `frontend/audit_adversarial.py` booting an isolated `TemporaryDirectory()` for clean SQLite DBs & artifacts (`0` initial runs) + direct `sqlite3` assertions. |
| **Loose Text Match Matching SSE Logs Early** | Waiting for `"FAIL (Duplicate Operation Reproduced)"` unfiltered matched the raw SSE event feed before `activeRun` & `oracle_final.json` finished loading into `InvariantInspector`. | Scoped E2E waits directly inside `[data-testid="invariant-inspector"]` and asserted exact expected/actual bounds & real `ORD-`/`RES-`/`CLA-` record IDs. |
| **Unverified Image Decoding** | Evidence check clicked `<img>` without verifying `complete && naturalWidth > 0` (broken 404 image could still click-zoom). | Added explicit `img.evaluate(el => el.complete && el.naturalWidth > 0)` check. |
| **Zero Mutation / False-Positive UI Tests** | No tests checked unverified-completed runs in `CoverageMatrix`, stale run race overwrites, or missing `oracle_final.json` handling. | Added controlled mutation checks (`evaluate_experiment_invariant` count=2 -> `failed`, count=0 pre-fault -> `inconclusive`) plus Playwright failure injections `6a`–`6f`. |

---

## 5. Reproducible Bugs Discovered & Fixes Implemented (Objective 9)

All discovered **frontend** P0/P1 defects were fixed cleanly on `feat/faultline-frontend`:

1. **[P0] Coverage Matrix False-Positive Pass & Blocked Collapse (`95fcefc`, `CoverageMatrix.tsx`):**
   - *Bug:* `else if (latestRun.lifecycle_status === "completed") state = "passed"` promoted runs with missing/`null`/`not_executed` verification to `"Last Passed"`. Blocked/errored runs collapsed into `"Inconclusive"`.
   - *Fix:* Removed fallback pass promotion (unverified completed runs render `"Inconclusive"`), added explicit `"Blocked / Error"` state, and prevented historical failures from hiding behind inconclusive outcomes.
2. **[P0] Cross-Workflow UI Contamination in InvariantInspector (`83039bc`, `ExperimentsPage.tsx`):**
   - *Bug:* Changing the configurator dropdown from `reservation_sandbox` to `voucher_claim_sandbox` while viewing a previous run passed `activeWorkflow` (new workflow) paired with `activeRun` (old workflow), combining `voucher_claim_sandbox`'s invariant text with `RES-...` DB rows.
   - *Fix:* Bound `InvariantInspector` exclusively to `workflows.find((w) => w.workflow_id === activeRun.workflow_id)` so configurator changes cannot contaminate displayed findings.
3. **[P0] Pre-Launch Stale Run & Asynchronous Snapshot Race (`95fcefc`, `83039bc`, `ExperimentsPage.tsx`):**
   - *Bug:* `loadRunSnapshot` lacked sequence cancellation (`loadSeqRef`), allowing a slow earlier run response to overwrite a newly selected run; furthermore, `setActiveRun` rendered before `oracle_final.json` finished fetching, and `handleLaunch` retained old `activeRun` while `createRun` was in flight.
   - *Fix:* Added monotonic `loadSeqRef`, reset stale run state immediately in `handleLaunch`, and fetched/parsed `oracle_final.json` before committing React state atomically.
4. **[P1] Hardcoded 2-Workflow Input/Filter/ID Assumptions (`95fcefc`, `83039bc`, `ExperimentsPage.tsx`, `InvariantInspector.tsx`, `EvidenceLibraryPage.tsx`, `ComparisonPage.tsx`):**
   - *Bug:* Any 3rd declarative workflow failed to render form inputs in `ExperimentsPage`, disappeared from `EvidenceLibrary` workflow filter & `ComparisonPage` strategy list, and had primary record IDs masked as `#1: record` in `InvariantInspector` when not named `order_id` or `reservation_id`.
   - *Fix:* Added dynamic form input rendering from `WorkflowConfig.default_inputs` (with separate `useEffect` on `activeWorkflow` so mode toggles don't wipe user inputs), dynamic `supported_modes` / `supported_faults` options, dynamic `workflows` filter options in `EvidenceLibraryPage`, and dynamic `*_id` primary key extraction (`extractRecordId`).
5. **[P1] Silent Missing Artifact & Reload Loss (`95fcefc`, `App.tsx`, `EvidenceLibraryPage.tsx`, `InvariantInspector.tsx`, `ComparisonPage.tsx`):**
   - *Bug:* Missing/404 `oracle_final.json`, broken PNGs, or failed JSON fetches were swallowed (`catch { oracleRecords = []; }`); page reloads during an active run returned to Overview.
   - *Fix:* Added explicit warnings (`missing-oracle-evidence-warning`, `infra-blocked-banner`, `missing-screenshot-fallback`, `evidence-json-error`) and `sessionStorage` navigation persistence (`faultline_nav_state_v1`) to resume live run monitoring across reloads.

---

## 6. Innovation Challenge & Three Weakest Technical Answers (Objective 5)

| Audit Question | Honest Evidence-Based Assessment |
|---|---|
| 1. What can FAULTLINE do that conventional Playwright cannot conveniently do? | Executes mid-flight `route.fetch()` + pre-response oracle SQLite verification *between* server commit and client abort (`post_commit_response_loss`), separating UI completion from DB invariant evaluation automatically via reusable workflows. |
| 2. Is the agent selecting experiments intelligently or executing a fixed sequence? | **Partially fixed + adaptive (`rule_based`):** Follows a fixed canonical order (`inspect_workflow` → `run_baseline` → `inject_post_commit_response_loss` → `inject_pre_request_failure` → `test_duplicate_submission`), but genuinely branches/adapts on `baseline` failure (collects evidence + stops early), `post_commit` failure (`repeat_experiment`), or `inconclusive` (collects evidence rather than retrying). |
| 3. Does it adapt when observations differ from expectations? | Yes for baseline fail, post-commit fail, and post-commit inconclusive; not dynamically parameterized when `GEMINI_API_KEY` is absent for arbitrary failure patterns across `delayed_response` / `refresh_during_operation`. |
| 4. Are business invariants independently verified? | **Yes.** Deterministically evaluated by `StateVerifier` reading dedicated read-only oracle endpoints backed by SQLite rows (`orders_*`, `reservations_*`, `voucher_claims`), never UI strings or LLM text. |
| 5. Can it distinguish an app defect from infra failure? | **Yes.** Uncaught runtime/sandbox/timeout exceptions persist `lifecycle_status="blocked"` (`preconditions_met=false`), missing pre-fault commits yield `"inconclusive"`, and `InvariantInspector` explicitly flags `blocked` runs as infra failures. |
| 6. Can it investigate a new workflow without rewriting core engine? | **Yes for row-count invariants (`voucher_claim_sandbox` proved end-to-end)**, provided the fixture exposes a `/health`-reachable server, deterministic `data-status` transitions (`pending` -> `success`/`error`), and matching REST oracle JSON. |
| 7. Does AI contribute meaningful decisions right now? | **Unverified / Currently No live AI:** Without `GEMINI_API_KEY`, AI contribution is `0%` (`rule_based` planner runs); Gemini path is implemented with Pydantic schema validation and tested only via mocked failures. |
| 8. Are explanations grounded in observable evidence? | **Yes.** Reports strictly separate `VERIFIED FACT` (DB counts/IDs/events), `EVIDENCE-SUPPORTED INTERPRETATION`, `UNVERIFIED HYPOTHESIS`, and `SUGGESTED REMEDIATION`. |

### Three Weakest Technical Answers (and Backend Notes for Anmol)
1. **Live Gemini Decision Intelligence Is Unverified in Runtime Execution:** With no `GEMINI_API_KEY`, all agent runs execute deterministic `RuleBasedInvestigationPlanner`. *Priority recommendation:* Run a real `GEMINI_API_KEY` integration verification before judging if claiming live LLM reasoning; otherwise highlight `rule_based` honestly as structured deterministic orchestration + ready Gemini adapter.
2. **Backend Agent Script Doesn't Filter by `WorkflowConfig.supported_faults` or Expose Generic Delay/Refresh Selection:** In `backend/app/agent/orchestrator.py`, `RuleBasedInvestigationPlanner` hardcodes calling `inject_post_commit_response_loss`, `inject_pre_request_failure`, and `test_duplicate_submission` without filtering against `inspect_workflow.supported_faults` (which would raise ValueError on a custom workflow supporting only `delayed_response`). Also `AgentSessionResponse` omits `objective`, and `RunManager.repeat_run` drops original request `inputs`. *Documented for Anmol.*
3. **Minor Backend Hardcodings & UI Status Assumption (`verifier.py`, `runner.py`):**
   - `evaluate_experiment_invariant` (`backend/app/engine/verification/verifier.py:240, 294`) hardcodes invariant names `"aborted_before_delivery_no_commit"` and `"delayed_response_single_commit"` instead of honoring `invariant_id`, and `RunManager.execute_run` error recovery (`runner.py:215`) hardcodes `expected_max_count=1` instead of reading `adapter.config.business_invariants[0]`.
   - `BrowserSession.wait_for_terminal_status` (`browser/runner.py:378`) accepts `'success' | 'error'` immediately; target UIs *must* reset `data-status` to `'pending'` on Retry (`voucher_claim_sandbox` exposed this race when retry hadn't yet cleared `'error'`).
   - Pre-abort HTTP 4xx validation errors log `event_type="server_committed_before_abort"` message `"Server returned HTTP 422; aborting..."` (`strategies.py:298`) even though HTTP 422 did not commit (`verifier` properly marked it `inconclusive`).

---

## 7. Clean-State Fresh Execution IDs, Database Observations & Timings (Objectives 3 & 10)

Executed via isolated [audit_adversarial.py](file:///D:/New%20folder/frontend/audit_adversarial.py) (`task-956`, exit code `0`):

| Workflow / Mode | Fresh Run / Session ID | Direct SQLite Observation | Wall-Clock Timing | Verified UI Outcome |
|---|---|---|---|---|
| `ordering_sandbox` / `vulnerable` | `run-a81ac5f608ae` | `orders_vulnerable`: **2 rows** (`ORD-E2AAEF04E2`, `ORD-D5EFD7D992`) sharing `op-f643322f-0c94-4b55-af30-5dfff0c1db5c` | `8,391 ms` (~8.4 s) | `FAILED` (expected `1..1`, observed `2`) |
| `ordering_sandbox` / `protected` | `run-d1681ab772d2` | `orders_protected`: **1 row** (`ORD-3D3B0A6422`) on `op-eed4cb23-66fa-43ca-bc64-da6028acc93d` | `8,015 ms` (~8.0 s) | `PASSED` (`actual_count = 1`) |
| `reservation_sandbox` / `vulnerable` | `run-e4cb10f82e22` | `reservations_vulnerable`: **2 rows** (`RES-9BD6C83491`, `RES-F4AB080572`); `reservation_capacity`: `reserved_seats = 4 / total_capacity = 5` | `6,858 ms` (~6.9 s) | `FAILED` (double capacity drain verified) |
| `voucher_claim_sandbox` / `vulnerable` *(3rd extensible fixture)* | `run-14351c4910a1` | `voucher_claims`: **2 rows** (`CLA-...`), `one_voucher_claim_per_operation` | < 10 s | `FAILED` (`CLA-` shown dynamically in `InvariantInspector`) |
| Bounded Agent Investigation | `agt-a2509684f668` | `agent_sessions`: `planner_mode = 'deterministic_planner'` | < 15 s | `COMPLETED` (`RULE-BASED PLANNER`) |

---

## 8. Final Verification Commands & Exact Observed Outcomes (Objective 11)

All commands below were executed against HEAD `83039bc`:

1. **Strict TypeScript Check:**
   - Command: `npx tsc --noEmit` (inside `frontend/`)
   - Exit Code: `0` (0 errors)
2. **Production Bundle Build:**
   - Command: `npm run build` (inside `frontend/`)
   - Exit Code: `0` (`50 modules transformed`, `dist/assets/index-75CmT5Oy.js`: `274.23 kB | gzip: 83.09 kB`, built in `7.88s`)
3. **Backend Master Regression Suite:**
   - Command: `$env:PYTHONPATH = "."; .\.venv\Scripts\pytest.exe backend/tests -v --tb=short`
   - Exit Code: `0` (`25 passed, 1 warning in 135.79s`)
4. **Strengthened UI E2E Suite (Live Full + Offline Recovery/Reconnect):**
   - Command: `.\.venv\Scripts\python.exe frontend/verify_ui_e2e.py full` & `reconnect` (against live `:8001`, `:8000`, `vite preview :5173`)
   - Exit Code: `0`
   - Observed: Scenarios `A`–`T` all passed; fresh agent session `agt-740b3a383f26` (`RULE-BASED PLANNER`); report `faultline-run-47e3a27fe6e9.md`; 5 viewports (`1920x1080`, `1440x900`, `1366x768`, `1024x768`, `768x1024`) 0 overflow; `T_page_errors=[]`, `T_console_errors=[]`, `T_failed_requests=[]`; `O_disconnected_verified=true`, `Q_recorded_demo_recovery_verified=true`, `P_reconnected_verified=true`.
5. **Isolated Adversarial Clean-State & Failure Harness:**
   - Command: `$env:PYTHONPATH = "."; .\.venv\Scripts\python.exe frontend/audit_adversarial.py`
   - Exit Code: `0` (clean-state empty start, direct `sqlite3` checks, 3rd declarative workflow E2E, controlled mutations, 6 failure-injection scenarios, `page_errors=[]`).

---

## 9. Commit History (Session 05 & Deliverable Bundle)

- `95fcefc`: Fixed false-positive `CoverageMatrix` state, added `loadSeqRef` race guard, missing oracle/screenshot/JSON alerts, `sessionStorage` reload persistence, dynamic workflow inputs, and dynamic Evidence filters.
- `83039bc`: Atomic `loadRunSnapshot` batching, cross-workflow `InvariantInspector` isolation, dynamic `*_id` primary record extraction, tightened `verify_ui_e2e.py`, and isolated `audit_adversarial.py` harness.
- Final commit on `feat/faultline-frontend`: Added `docs/INDEPENDENT_ENGINEERING_AUDIT.md`, verified clean credential grep, and exported `faultline-audit.bundle`.

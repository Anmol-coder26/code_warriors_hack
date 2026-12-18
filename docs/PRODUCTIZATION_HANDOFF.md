# FAULTLINE — Productization & Investigation Workbench Handoff

**Branch:** `feat/faultline-frontend`  
**Starting Commit:** `216e531`  
**Productization Commits:** `d0b091e`, `060136b` (+ this handoff & final test selector alignment)  
**Scope Ownership:** `frontend/`, frontend verification harnesses, `docs/PRODUCTIZATION_HANDOFF.md` (no files under `backend/`, `sandbox/`, or `workflows/` modified).

---

## 1. Architecture & UX Transformation

Consolidated 10 fragmented dashboard views (`OverviewPage`, `ExperimentsPage`, `InvestigationsPage`, `EvidenceLibraryPage`, `ReportsPage`, `ComparisonPage`, `RunHistoryPage`, `DemoGuidePage` — removed) into **5 workspaces** anchored around a **3-pane Central Investigation Workbench**:

1. **`Investigate`** ([`WorkbenchPage.tsx`](file:///d:/New%20folder/frontend/src/pages/WorkbenchPage.tsx)):
   - **Left Panel** ([`WorkbenchConfigRail.tsx`](file:///d:/New%20folder/frontend/src/components/workbench/WorkbenchConfigRail.tsx)): Unified Single Fault & Autonomous Agent launcher backed dynamically by `GET /api/workflows`, parameter schemas, mode selector (`Vulnerable` / `Protected`), double-submit guard, and an explicit offline Recorded Historical Snapshot recovery banner when the backend disconnects.
   - **Center Workspace** ([`WorkbenchPage.tsx`](file:///d:/New%20folder/frontend/src/pages/WorkbenchPage.tsx), [`FaultCausalityGraph.tsx`](file:///d:/New%20folder/frontend/src/components/FaultCausalityGraph.tsx), [`eventTranslator.ts`](file:///d:/New%20folder/frontend/src/lib/eventTranslator.ts)): Progressive state adaptation across idle first-run onboarding (`No recorded investigations in this workspace yet`), active SSE/polling timeline (`translateWorkflowEvent` translating raw workflow events into engineering steps with expandable JSON payloads), and post-execution **`WHAT WENT WRONG?`** finding hero card + dynamic strategy-aware Causal Investigation Sequence (clickable `← Prev / Stage / Next →` breadcrumb inspector, epistemic badges `OBSERVED` / `INFERRED` / `UNAVAILABLE`, `Contributed to invariant violation: YES/NO`, never rendering `Retry` or `Server Committed` stages when unobserved).
   - **Right Context Panel** ([`WorkbenchContextPanel.tsx`](file:///d:/New%20folder/frontend/src/components/workbench/WorkbenchContextPanel.tsx), [`InvariantInspector.tsx`](file:///d:/New%20folder/frontend/src/components/InvariantInspector.tsx)): Tabbed `Inspector` (event details + Invariant Inspector distinguishing `BROWSER SUCCESS != BUSINESS CORRECTNESS`), `Evidence` (dynamic SQLite oracle tables, decoded PNG screenshots with zoom modal, lazy-loaded network/console/oracle artifacts), `Reproduce & Compare` (Completed / Reproduced / Non-Reproduced / Blocked / Incomplete attempt counts + Condition Parity vulnerable-vs-protected record comparison), and `Report` (`VERIFIED FACT`, `EVIDENCE-SUPPORTED INTERPRETATION`, `UNVERIFIED HYPOTHESIS`, `SUGGESTED REMEDIATION` + JSON/Markdown exports).
2. **`Findings`** ([`FindingsPage.tsx`](file:///d:/New%20folder/frontend/src/pages/FindingsPage.tsx)): Persisted runs strip, dynamic Workflows × Strategies Coverage Matrix with `All / Vulnerable / Protected` filter, and drill-down Finding cards that open directly into `Investigate`.
3. **`Workflows`** ([`WorkflowsPage.tsx`](file:///d:/New%20folder/frontend/src/pages/WorkflowsPage.tsx)): Read-only contract inspection for any backend-registered loopback workflow, launchable straight into the Workbench.
4. **`History`** ([`HistoryPage.tsx`](file:///d:/New%20folder/frontend/src/pages/HistoryPage.tsx)): Switchable `Runs` and `Agent Sessions` tables with status/mode/search filtering.
5. **`Settings`** ([`SettingsPage.tsx`](file:///d:/New%20folder/frontend/src/pages/SettingsPage.tsx)): Connection health indicator, theme selector (`Dark Graphite` `#0c0d10` / `#14171d` + `#5b8def` cobalt accent or `Warm Alabaster` light mode in [`index.css`](file:///d:/New%20folder/frontend/src/index.css)), and client preferences.

**Diff Footnote (`216e531..060136b`):** `27 files changed, 3961 insertions(+), 5077 deletions(-)` (net reduction of `1,116` lines).

---

## 2. Verification Results (Executed Post-Edit)

| Suite | Command | Outcome | Observed Measurements |
|---|---|---|---|
| TypeScript & Production Build | `cd frontend; npx tsc --noEmit && npm run build` | **Passed** | Exit 0 (`48` modules; main bundle `327.57 kB` / gzip `96.03 kB`; route chunks `5.98 kB`–`12.31 kB`; built in `4.54s`) |
| Backend Suite | `.\.venv\Scripts\pytest.exe backend/tests -v --tb=short` | **Passed** | `25 passed, 1 warning in 60.21s` |
| Clean-State Adversarial Audit | `$env:PYTHONPATH = "."; .\.venv\Scripts\python.exe frontend/audit_adversarial.py` | **Passed** | Fresh DB run `run-298fa250adc4` (`3,719 ms`), SQLite records `ORD-E1C8927AD6` & `ORD-352B71CE98` for `op-85d951ef-43a0-4eeb-9669-3346f3c9e03a`, exported `faultline-run-298fa250adc4.md`, dynamic 3rd workflow (`voucher_claim_sandbox`) verified end-to-end without frontend code edits, verifier mutation test caught, missing-oracle & SSE fallback handled, `0` page errors, `145` total API requests |
| Unified UI E2E (`full`) | `.\.venv\Scripts\python.exe frontend/verify_ui_e2e.py full` | **Passed** | Initial load `3,953 ms`; discovered `ordering_sandbox` & `reservation_sandbox`; causal/invariant/evidence/repro/protected-compare/report (`faultline-run-084649c16e0a.md`)/baseline-no-retry/reservation-workflow/agent (`agt-ca3308b9543d`, `RULE-BASED PLANNER`)/Findings matrix/History+Settings verified; all 5 viewports (`1920x1080`, `1440x900`, `1366x768`, `1024x768`, `768x1024`) `0` horizontal overflow; `118` API requests; `0` page/console/request errors |
| Disconnect & Reconnect E2E | `.\.venv\Scripts\python.exe frontend/verify_ui_e2e.py reconnect` | **Passed** | `offline_detected: true`, `recorded_snapshot_recovery: true` (`RECORDED HISTORICAL SNAPSHOT` banner), `reconnected: true` |

### Captured & Visually Inspected Product Screenshots (`artifacts/product_screenshots/`)

- `01_empty_first_run.png` — Clean zero-run onboarding inside the Workbench (`119,638` bytes)
- `02_active_investigation.png` — Live Workbench execution trace (`134,813` bytes)
- `03_completed_finding_causal.png` — Completed `run-298fa250adc4` finding hero, 2-column non-truncated causal sequence, and wrapped Invariant Inspector (`198,692` bytes)
- `04_evidence_inspection.png` — Evidence panel with decoded browser screenshot, dynamic SQLite rows, and sanitized network traces (`201,274` bytes)
- `05_reproduce_and_protected_compare.png` — Repeat outcomes + Vulnerable-vs-Protected Condition Parity card (`201,449` bytes)
- `06_findings_and_coverage.png` — Findings workspace + Coverage Matrix showing `ordering_sandbox`, `reservation_sandbox`, and `voucher_claim_sandbox` (`104,830` bytes)

---

## 3. Known Limitations & Backend Follow-Ups (Unmodified Owned Paths)

1. **Gemini LLM Integration Blocked by Environment:** `GEMINI_API_KEY` is unset locally; agent investigations executed deterministically and are labeled explicitly as `RULE-BASED PLANNER`.
2. **Backend Agent Session Field (`Anmol`):** `AgentSessionResponse` omits the submitted `objective` string across page reloads, so reloaded agent sessions in `History` cannot display the original user objective prompt.
3. **Rule-Based Planner Scope (`Anmol`):** `RuleBasedInvestigationPlanner` evaluates `post_commit_response_loss` and `baseline_normal` without adapting selection based on `workflow.supported_faults`.

---

## 4. Credential Check & Audit Bundle

- `git ls-files "*env*"` returned only `backend/.env.example` and `frontend/src/vite-env.d.ts`.
- `git grep -n -E "AIza[0-9A-Za-z_-]{20,}|BEGIN PRIVATE KEY|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}" -- . ":!*.bundle"` returned exit code `1` (no matches).
- No remote push or merge was executed. Safe publish command when authorized:
  ```powershell
  git push origin feat/faultline-frontend
  ```

"""Isolated Adversarial Engineering Audit for FAULTLINE (Session 05).

Executes cleanly inside a temporary database & artifacts workspace without touching
existing developer SQLite databases:
1. Objective 3 + 10: Fresh clean-state E2E proof + SQLite row inspection + timing
2. Objective 6: True extensibility test with a 3rd declarative workflow (voucher_claim_sandbox)
3. Objective 4 + 8: False-positive guards, stale-response races, missing evidence, malformed API, reload recovery, SSE fallback
4. Objective 2: Controlled mutation test proving verification fails when idempotency breaks
"""

from __future__ import annotations

import asyncio
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

import httpx
import uvicorn
from fastapi import FastAPI
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.app.core.config import Settings
from backend.app.engine.verification.verifier import OracleSnapshot, evaluate_experiment_invariant
from backend.app.main import create_app
from backend.app.workflows.registry import WorkflowRegistry
from sandbox.app import create_sandbox_app

SANDBOX_PORT = 8001
BACKEND_PORT = 8000
FRONTEND_PORT = 5173
FRONTEND_URL = f"http://127.0.0.1:{FRONTEND_PORT}"


class ClaimPayload(BaseModel):
    run_id: str
    logical_operation_id: str
    voucher_code: str
    claim_units: int


def build_third_workflow_sandbox(base_sandbox: FastAPI, sandbox_db: Path) -> FastAPI:
    """Attach a 3rd controlled local fixture (voucher_claim_sandbox) to an isolated sandbox app."""
    conn = sqlite3.connect(str(sandbox_db))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS voucher_claims (
            claim_id TEXT PRIMARY KEY,
            run_id TEXT NOT NULL,
            mode TEXT NOT NULL,
            logical_operation_id TEXT NOT NULL,
            voucher_code TEXT NOT NULL,
            claim_units INTEGER NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS voucher_claims_protected_guard (
            run_id TEXT NOT NULL,
            logical_operation_id TEXT NOT NULL,
            claim_id TEXT NOT NULL,
            PRIMARY KEY (run_id, logical_operation_id)
        )
        """
    )
    conn.commit()
    conn.close()

    @base_sandbox.get("/vouchers/{mode}", response_class=HTMLResponse)
    def voucher_page(mode: str, run_id: str = "run-local") -> str:
        op_id = f"vop-{uuid.uuid4().hex[:12]}"
        return f"""<!DOCTYPE html><html><body style="font-family:sans-serif;background:#111;color:#eee">
<h1>Voucher Claim ({mode})</h1>
<div>Op ID: <span data-testid="logical-op-id">{op_id}</span></div>
<input data-testid="voucher-code-input" value="HACK-2026" />
<input data-testid="claim-units-input" type="number" value="1" />
<button data-testid="submit-claim-btn" onclick="submitClaim()">Claim Voucher</button>
<button data-testid="retry-claim-btn" style="display:none" onclick="submitClaim()">Retry Claim</button>
<div data-testid="claim-status" style="display:none">
  <div data-testid="status-headline"></div>
  <div data-testid="claim-details"></div>
</div>
<script>
const runId = {json.dumps(run_id)};
const mode = {json.dumps(mode)};
const opId = sessionStorage.getItem('vop_' + runId) || {json.dumps(op_id)};
sessionStorage.setItem('vop_' + runId, opId);
document.querySelector('[data-testid="logical-op-id"]').textContent = opId;
async function submitClaim() {{
  const box = document.querySelector('[data-testid="claim-status"]');
  const head = document.querySelector('[data-testid="status-headline"]');
  const det = document.querySelector('[data-testid="claim-details"]');
  const retry = document.querySelector('[data-testid="retry-claim-btn"]');
  box.setAttribute('data-status', 'pending');
  try {{
    const r = await fetch('/api/vouchers/' + mode + '/claim', {{
      method: 'POST',
      headers: {{'Content-Type': 'application/json'}},
      body: JSON.stringify({{
        run_id: runId,
        logical_operation_id: opId,
        voucher_code: document.querySelector('[data-testid="voucher-code-input"]').value,
        claim_units: Number(document.querySelector('[data-testid="claim-units-input"]').value || 1)
      }})
    }});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    box.style.display = 'block';
    box.setAttribute('data-status', 'success');
    head.textContent = 'Voucher Claimed: ' + data.claim_id;
    det.textContent = 'Units=' + data.claim_units;
  }} catch (err) {{
    box.style.display = 'block';
    box.setAttribute('data-status', 'error');
    head.textContent = 'Network Ambiguity - Claim Status Unknown';
    det.textContent = String(err);
    retry.style.display = 'inline-block';
  }}
}}
</script></body></html>"""

    @base_sandbox.post("/api/vouchers/{mode}/claim")
    def submit_claim(mode: str, payload: ClaimPayload) -> JSONResponse:
        db = sqlite3.connect(str(sandbox_db))
        db.row_factory = sqlite3.Row
        try:
            claim_id = f"CLA-{uuid.uuid4().hex[:8].upper()}"
            now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            if mode == "protected":
                cur = db.execute(
                    "SELECT claim_id FROM voucher_claims_protected_guard WHERE run_id=? AND logical_operation_id=?",
                    (payload.run_id, payload.logical_operation_id),
                ).fetchone()
                if cur:
                    existing = db.execute(
                        "SELECT * FROM voucher_claims WHERE claim_id=?", (cur["claim_id"],)
                    ).fetchone()
                    return JSONResponse(dict(existing), status_code=200)
                db.execute(
                    "INSERT INTO voucher_claims_protected_guard(run_id, logical_operation_id, claim_id) VALUES (?,?,?)",
                    (payload.run_id, payload.logical_operation_id, claim_id),
                )
            db.execute(
                "INSERT INTO voucher_claims(claim_id, run_id, mode, logical_operation_id, voucher_code, claim_units, created_at) VALUES (?,?,?,?,?,?,?)",
                (
                    claim_id,
                    payload.run_id,
                    mode,
                    payload.logical_operation_id,
                    payload.voucher_code,
                    payload.claim_units,
                    now,
                ),
            )
            db.commit()
            return JSONResponse(
                {
                    "claim_id": claim_id,
                    "run_id": payload.run_id,
                    "mode": mode,
                    "logical_operation_id": payload.logical_operation_id,
                    "voucher_code": payload.voucher_code,
                    "claim_units": payload.claim_units,
                    "created_at": now,
                },
                status_code=201,
            )
        finally:
            db.close()

    @base_sandbox.get("/api/vouchers/oracle/runs/{run_id}/operations/{logical_operation_id}")
    def voucher_oracle(run_id: str, logical_operation_id: str, mode: str = "vulnerable") -> JSONResponse:
        db = sqlite3.connect(str(sandbox_db))
        db.row_factory = sqlite3.Row
        try:
            rows = [
                dict(r)
                for r in db.execute(
                    "SELECT * FROM voucher_claims WHERE run_id=? AND mode=? AND logical_operation_id=? ORDER BY created_at ASC",
                    (run_id, mode, logical_operation_id),
                ).fetchall()
            ]
            return JSONResponse(
                {
                    "run_id": run_id,
                    "mode": mode,
                    "logical_operation_id": logical_operation_id,
                    "committed_count": len(rows),
                    "claims": rows,
                }
            )
        finally:
            db.close()

    return base_sandbox


VOUCHER_WORKFLOW_JSON = {
    "workflow_id": "voucher_claim_sandbox",
    "name": "Voucher Claim Audit Fixture",
    "description": "3rd temporary declarative workflow verifying zero hardcoded frontend workflow assumptions.",
    "is_reference_fixture": True,
    "target_url_template": "{base_url}/vouchers/{mode}?run_id={run_id}",
    "allowed_origins": ["http://127.0.0.1:8001", "http://localhost:8001"],
    "supported_modes": ["vulnerable", "protected"],
    "default_inputs": {"voucher_code": "AUDIT-999", "claim_units": 1},
    "logical_operation_id_selector": "[data-testid='logical-op-id']",
    "logical_operation_id_prefix": "vop-",
    "status_container_selector": "[data-testid='claim-status']",
    "status_headline_selector": "[data-testid='status-headline']",
    "status_details_selector": "[data-testid='claim-details']",
    "submit_button_selector": "[data-testid='submit-claim-btn']",
    "retry_button_selector": "[data-testid='retry-claim-btn']",
    "prepare_steps": [
        {"action": "fill", "selector": "[data-testid='voucher-code-input']", "input_key": "voucher_code", "label": "Fill voucher code"},
        {"action": "fill", "selector": "[data-testid='claim-units-input']", "input_key": "claim_units", "label": "Fill claim units"},
    ],
    "mutation_request": {"method": "POST", "url_pattern_template": "**/api/vouchers/{mode}/claim"},
    "supported_faults": ["baseline_normal", "post_commit_response_loss", "pre_request_interruption"],
    "oracle_endpoint_template": "/api/vouchers/oracle/runs/{run_id}/operations/{logical_operation_id}?mode={mode}",
    "oracle_count_field": "committed_count",
    "oracle_records_field": "claims",
    "business_invariants": [
        {
            "invariant_id": "one_voucher_claim_per_operation",
            "description": "One logical voucher claim must commit at most 1 claim record.",
            "expected_min_count": 1,
            "expected_max_count": 1,
            "subject_label": "voucher_claim",
        }
    ],
    "timeout_ms": 15000,
    "max_permitted_retries": 2,
    "cleanup_notes": "Isolated audit fixture DB.",
}


async def run_audit_browser_suite(sandbox_db: Path, faultline_db: Path) -> dict:
    report: dict[str, object] = {}
    fresh_ids: dict[str, str] = {}
    timings_ms: dict[str, int] = {}
    db_observations: dict[str, object] = {}

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1440, "height": 900})
        page = await context.new_page()
        page_errors: list[str] = []
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        sidebar = page.locator("aside")

        # 1. Clean-state Empty UI Verification (Objective 3)
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.get_by_text("No Experiments Executed Yet").wait_for(timeout=5000)
        await page.get_by_text("3 workflows", exact=False).wait_for(timeout=5000)
        report["clean_state_empty_overview"] = True

        # 2. Fresh Ordering Vulnerable + Protected + SQLite Row Proof + Timing (Objective 3 & 10)
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator("#exp-strategy-select").select_option("post_commit_response_loss")

        t0 = time.monotonic()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("FAIL (Duplicate Operation Reproduced)").wait_for(timeout=35000)
        timings_ms["ordering_vulnerable_post_commit"] = int((time.monotonic() - t0) * 1000)

        run_vuln_id = (await page.locator("span.font-mono.font-semibold.text-slate-100").first.inner_text()).strip()
        fresh_ids["ordering_vulnerable"] = run_vuln_id

        # Query actual SQLite sandbox & faultline DBs
        with sqlite3.connect(str(sandbox_db)) as sdb:
            ord_rows = sdb.execute(
                "SELECT order_id, logical_operation_id FROM orders_vulnerable WHERE run_id=?",
                (run_vuln_id,),
            ).fetchall()
        assert len(ord_rows) == 2, f"Expected 2 DB orders for {run_vuln_id}, found {len(ord_rows)}"
        db_observations["ordering_vulnerable_rows"] = [{"order_id": r[0], "op_id": r[1]} for r in ord_rows]
        inv_text = await page.locator('[data-testid="invariant-inspector"]').inner_text()
        for oid, _ in ord_rows:
            assert oid in inv_text, f"DB order {oid} missing from UI InvariantInspector"

        # Test reload mid-navigation persistence (Objective 8)
        await page.reload(wait_until="networkidle")
        await page.get_by_text(run_vuln_id).first.wait_for(timeout=10000)
        report["reload_resumes_selected_run"] = True

        # Fresh Ordering Protected
        await page.get_by_role("button", name="Protected", exact=True).click()
        t0 = time.monotonic()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("PASS: Initial request committed").wait_for(timeout=35000)
        timings_ms["ordering_protected_post_commit"] = int((time.monotonic() - t0) * 1000)
        run_prot_id = (await page.locator("span.font-mono.font-semibold.text-slate-100").first.inner_text()).strip()
        fresh_ids["ordering_protected"] = run_prot_id
        with sqlite3.connect(str(sandbox_db)) as sdb:
            prot_rows = sdb.execute(
                "SELECT order_id, logical_operation_id FROM orders_protected WHERE run_id=?",
                (run_prot_id,),
            ).fetchall()
        assert len(prot_rows) == 1
        db_observations["ordering_protected_rows"] = [{"order_id": r[0], "op_id": r[1]} for r in prot_rows]

        # 3. Reservation Workflow Clean-State Proof (Vulnerable drains twice vs Protected once)
        await page.locator("#exp-workflow-select").select_option("reservation_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        t0 = time.monotonic()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("FAIL (Duplicate Operation Reproduced)").wait_for(timeout=35000)
        timings_ms["reservation_vulnerable_post_commit"] = int((time.monotonic() - t0) * 1000)
        res_vuln_id = (await page.locator("span.font-mono.font-semibold.text-slate-100").first.inner_text()).strip()
        fresh_ids["reservation_vulnerable"] = res_vuln_id
        with sqlite3.connect(str(sandbox_db)) as sdb:
            res_rows = sdb.execute(
                "SELECT reservation_id, seats FROM reservations_vulnerable WHERE run_id=?",
                (res_vuln_id,),
            ).fetchall()
            cap_row = sdb.execute(
                "SELECT total_capacity, reserved_seats FROM reservation_capacity WHERE mode='vulnerable' AND run_id=?",
                (res_vuln_id,),
            ).fetchone()
        assert len(res_rows) == 2
        assert cap_row is not None and cap_row[1] == 4, f"Expected double-drained reserved_seats=4, got {cap_row}"
        db_observations["reservation_vulnerable"] = {
            "rows": [{"reservation_id": r[0], "seats": r[1]} for r in res_rows],
            "total_capacity": cap_row[0],
            "reserved_seats": cap_row[1],
        }

        # 4. Objective 6 Extensibility Proof: 3rd Declarative Workflow (`voucher_claim_sandbox`) WITHOUT frontend code edits
        await sidebar.get_by_role("button", name="Workflows", exact=True).click()
        await page.get_by_text("Voucher Claim Audit Fixture").first.wait_for(timeout=5000)
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("voucher_claim_sandbox")
        await page.locator('[data-testid="dynamic-workflow-inputs"]').wait_for(timeout=5000)
        await page.locator("#dyn-input-voucher_code").fill("HACK-AUDIT-01")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        try:
            await page.locator('[data-testid="invariant-inspector"]').get_by_text("FAIL (Duplicate Operation Reproduced)").wait_for(timeout=15000)
        except Exception:
            runs_dbg = httpx.get(f"http://127.0.0.1:{BACKEND_PORT}/api/runs").json()
            ev_dbg = httpx.get(f"http://127.0.0.1:{BACKEND_PORT}/api/runs/{runs_dbg[0]['run_id']}/events").json() if runs_dbg else []
            inv_dbg = await page.locator('[data-testid="invariant-inspector"]').inner_text() if await page.locator('[data-testid="invariant-inspector"]').count() else "NONE"
            raise AssertionError(f"Latest run: {json.dumps(runs_dbg[:1], indent=2)}\nEvents: {json.dumps(ev_dbg, indent=2)}\nUI Inspector:\n{inv_dbg}")
        voucher_vuln_id = (await page.locator("span.font-mono.font-semibold.text-slate-100").first.inner_text()).strip()
        fresh_ids["voucher_vulnerable"] = voucher_vuln_id
        v_inv_text = await page.locator('[data-testid="invariant-inspector"]').inner_text()
        assert "CLA-" in v_inv_text, f"Expected CLA- in InvariantInspector, saw:\n{v_inv_text}"
        report["extensibility_3rd_workflow_e2e"] = True

        # Check Evidence Library dynamic workflow dropdown includes voucher_claim_sandbox
        await sidebar.get_by_role("button", name="Evidence Library", exact=True).click()
        wf_opts = await page.get_by_label("Filter by workflow").inner_text()
        assert "voucher_claim_sandbox" in wf_opts
        report["extensibility_evidence_filter_dynamic"] = True

        # Check CoverageMatrix includes voucher_claim_sandbox dynamically
        await sidebar.get_by_role("button", name="Overview", exact=True).click()
        await page.locator('[data-testid="coverage-matrix"]').get_by_text("voucher_claim_sandbox").wait_for(timeout=5000)
        report["extensibility_coverage_matrix_dynamic"] = True

        # 5. Clean-State Agent Investigation Proof (Objective 7)
        await sidebar.get_by_role("button", name="Investigations", exact=True).click()
        await page.locator("input[type='number']").nth(1).fill("1")
        async with page.expect_response(
            lambda r: "/api/agent/investigate" in r.url and r.status == 200, timeout=45000
        ) as inv_resp:
            await page.get_by_role("button", name="Start Bounded Investigation").click()
        inv_json = await (await inv_resp.value).json()
        fresh_ids["agent_session"] = inv_json["session_id"]
        with sqlite3.connect(str(faultline_db)) as fdb:
            sess_row = fdb.execute("SELECT session_id, planner_mode FROM agent_sessions WHERE session_id=?", (inv_json["session_id"],)).fetchone()
        assert sess_row is not None
        report["clean_state_agent_verified"] = sess_row[0]

        # 6. Objective 4 & 8: Controlled Failure Handling + False-Positive Prevention Tests
        # 6a. Missing Oracle Artifact (`oracle_final.json` returns 404) -> Warning shown cleanly
        async def _abort_oracle(route):
            if "/file" in route.request.url:
                await route.fulfill(status=404, body="Missing oracle snapshot")
            else:
                await route.continue_()

        await page.route("**/api/runs/*/evidence/*/file", _abort_oracle)
        await sidebar.get_by_role("button", name="Run History").click()
        await page.get_by_role("button", name="Monitor").first.click()
        await page.locator('[data-testid="missing-oracle-evidence-warning"]').wait_for(timeout=5000)
        await page.unroute("**/api/runs/*/evidence/*/file")
        report["failure_missing_oracle_flagged"] = True

        # 6b. Missing Screenshot (404) & Malformed JSON in EvidenceLibrary
        await page.route("**/api/runs/*/evidence/*/file", lambda r: r.fulfill(status=404, body="not-json-or-png"))
        await sidebar.get_by_role("button", name="Evidence Library", exact=True).click()
        await page.locator('[data-testid="missing-screenshot-fallback"]').first.wait_for(timeout=5000)
        await page.get_by_role("button", name="Inspect Sanitized JSON").first.click()
        await page.locator('[data-testid="evidence-json-error"]').wait_for(timeout=5000)
        await page.unroute("**/api/runs/*/evidence/*/file")
        report["failure_missing_screenshot_and_bad_json"] = True

        # 6c. CoverageMatrix False Positive Guard (completed+null verification MUST NOT be Last Passed)
        fake_runs = [
            {
                "run_id": "run-synthetic-unverified",
                "workflow_id": "ordering_sandbox",
                "sandbox_mode": "protected",
                "experiment": "delayed_response",
                "target_url": "http://127.0.0.1:8001/protected",
                "logical_operation_id": None,
                "lifecycle_status": "completed",
                "verification": None,
                "strategy_metadata": None,
                "actual_outcome": None,
                "runtime_error": None,
                "created_at": "2026-12-18T19:00:00Z",
                "started_at": None,
                "completed_at": "2026-12-18T19:00:05Z",
                "evidence_ids": [],
            },
            {
                "run_id": "run-synthetic-blocked",
                "workflow_id": "ordering_sandbox",
                "sandbox_mode": "vulnerable",
                "experiment": "refresh_during_operation",
                "target_url": "http://127.0.0.1:8001/vulnerable",
                "logical_operation_id": None,
                "lifecycle_status": "blocked",
                "verification": None,
                "strategy_metadata": None,
                "actual_outcome": "Sandbox timeout",
                "runtime_error": "Sandbox timeout",
                "created_at": "2026-12-18T19:00:00Z",
                "started_at": None,
                "completed_at": "2026-12-18T19:00:05Z",
                "evidence_ids": [],
            },
        ]
        await page.route("**/api/runs?limit=*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(fake_runs)))
        async with page.expect_response(lambda r: "/api/runs?limit=" in r.url):
            await page.get_by_role("button", name="Refresh", exact=True).click()
        await sidebar.get_by_role("button", name="Overview", exact=True).click()
        await page.locator('[data-testid="matrix-cell-ordering_sandbox-delayed_response"]').get_by_text("Inconclusive").wait_for(timeout=5000)
        delayed_cell = await page.locator('[data-testid="matrix-cell-ordering_sandbox-delayed_response"]').inner_text()
        refresh_cell = await page.locator('[data-testid="matrix-cell-ordering_sandbox-refresh_during_operation"]').inner_text()
        assert "Inconclusive" in delayed_cell and "Passed" not in delayed_cell, f"False positive in delayed_cell: {delayed_cell}"
        assert "Blocked" in refresh_cell, f"Blocked collapsed in refresh_cell: {refresh_cell}"
        await page.unroute("**/api/runs?limit=*")
        report["coverage_matrix_false_positive_prevented"] = True

        # 6d. Stale Async Run Race Guard (Run A delayed > Run B -> Run B stays selected)
        async with page.expect_response(lambda r: "/api/runs?limit=" in r.url):
            await page.get_by_role("button", name="Refresh", exact=True).click()
        await sidebar.get_by_role("button", name="Run History").click()
        await page.get_by_role("button", name="all", exact=True).click()
        run_buttons = page.locator("tbody tr")
        assert await run_buttons.count() >= 2
        id_a = (await run_buttons.nth(1).locator("td").first.inner_text()).strip()
        id_b = (await run_buttons.nth(0).locator("td").first.inner_text()).strip()

        async def _delay_run_a(route):
            if id_a in route.request.url:
                await asyncio.sleep(1.2)
            await route.continue_()

        await page.route("**/api/runs/*", _delay_run_a)
        await run_buttons.nth(1).get_by_role("button", name="Monitor").click()
        await sidebar.get_by_role("button", name="Run History").click()
        await run_buttons.nth(0).get_by_role("button", name="Monitor").click()
        await asyncio.sleep(1.6)
        shown_run = (await page.locator("span.font-mono.font-semibold.text-slate-100").first.inner_text()).strip()
        assert shown_run == id_b, f"Stale run overwrite detected! Expected {id_b}, saw {shown_run}"
        await page.unroute("**/api/runs/*")
        report["race_guard_prevents_stale_run_overwrite"] = True

        # 6e. Missing report error handling (409)
        await page.route("**/api/runs/*/report*", lambda r: r.fulfill(status=409, content_type="application/json", body='{"detail":"Report not yet available"}'))
        await sidebar.get_by_role("button", name="Reports", exact=True).click()
        await page.get_by_text("HTTP 409:", exact=False).wait_for(timeout=5000)
        await page.unroute("**/api/runs/*/report*")
        report["failure_missing_report_handled"] = True

        # 6f. SSE interruption falls back cleanly to polling and finishes baseline_normal
        await page.route("**/api/runs/*/stream", lambda r: r.abort("failed"))
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Protected", exact=True).click()
        await page.locator("#exp-strategy-select").select_option("baseline_normal")
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("LIVE (POLLING)").wait_for(timeout=10000)
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("Baseline normal submission committed exactly 1 record").wait_for(timeout=20000)
        await page.unroute("**/api/runs/*/stream")
        report["failure_sse_fallback_to_polling"] = True

        assert len(page_errors) == 0, f"Uncaught page errors during adversarial audit: {page_errors}"
        report["page_errors"] = page_errors
        await browser.close()

    # 7. Controlled Mutation Test on Verifier (`Objective 2`)
    # Mutate protected input: simulate idempotency failure returning 2 committed records
    snap_mid = OracleSnapshot(mode="protected", run_id="mut-1", logical_operation_id="op-mut", committed_count=1, orders=[{"id": "1"}])
    snap_final_broken = OracleSnapshot(mode="protected", run_id="mut-1", logical_operation_id="op-mut", committed_count=2, orders=[{"id": "1"}, {"id": "2"}])
    mutated_res = evaluate_experiment_invariant(
        run_id="mut-1",
        experiment="post_commit_response_loss",
        final_snapshot=snap_final_broken,
        mid_fault_snapshot=snap_mid,
        fault_injected=True,
        browser_observed_error=True,
        retry_attempted=True,
        evidence_ids=["ev-mut"],
        duration_ms=100,
    )
    assert mutated_res.status == "failed" and mutated_res.actual_count == 2
    # And verify missing initial commit -> inconclusive, NEVER passed/failed
    snap_zero = OracleSnapshot(mode="vulnerable", run_id="mut-2", logical_operation_id="op-mut2", committed_count=0, orders=[])
    inc_res = evaluate_experiment_invariant(
        run_id="mut-2",
        experiment="post_commit_response_loss",
        final_snapshot=snap_zero,
        mid_fault_snapshot=snap_zero,
        fault_injected=True,
        browser_observed_error=False,
        retry_attempted=False,
        evidence_ids=[],
        duration_ms=50,
    )
    assert inc_res.status == "inconclusive"
    report["mutation_tests_caught_defects"] = True

    report["fresh_ids"] = fresh_ids
    report["timings_ms"] = timings_ms
    report["db_observations"] = db_observations
    return report


def run_server_thread(app: FastAPI, port: int) -> tuple[uvicorn.Server, threading.Thread]:
    cfg = uvicorn.Config(app=app, host="127.0.0.1", port=port, log_level="warning")
    srv = uvicorn.Server(cfg)
    t = threading.Thread(target=srv.run, daemon=True)
    t.start()
    return srv, t


def main() -> int:
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tdir = Path(tmp)
        sandbox_db = tdir / "sandbox_audit.db"
        faultline_db = tdir / "faultline_audit.db"
        artifacts_dir = tdir / "artifacts"
        wf_dir = tdir / "workflows"
        wf_dir.mkdir(parents=True, exist_ok=True)
        for src in (ROOT / "workflows").glob("*.json"):
            shutil.copy2(src, wf_dir / src.name)
        (wf_dir / "voucher_claim_sandbox.json").write_text(json.dumps(VOUCHER_WORKFLOW_JSON, indent=2), encoding="utf-8")

        base_sandbox = create_sandbox_app(db_path=sandbox_db)
        extended_sandbox = build_third_workflow_sandbox(base_sandbox, sandbox_db)
        s_srv, s_thr = run_server_thread(extended_sandbox, SANDBOX_PORT)

        settings = Settings(
            faultline_db_path=faultline_db,
            faultline_artifacts_dir=artifacts_dir,
            sandbox_base_url=f"http://127.0.0.1:{SANDBOX_PORT}",
            sandbox_db_path=sandbox_db,
            playwright_headless=True,
            playwright_timeout_ms=15000,
            gemini_api_key="",
        )
        backend_app = create_app(settings=settings, workflow_registry=WorkflowRegistry(workflows_dir=wf_dir))
        b_srv, b_thr = run_server_thread(backend_app, BACKEND_PORT)

        frontend_proc = subprocess.Popen(
            ["npm.cmd", "run", "preview", "--", "--host", "127.0.0.1", "--port", str(FRONTEND_PORT)],
            cwd=str(ROOT / "frontend"),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        try:
            for url in (f"http://127.0.0.1:{SANDBOX_PORT}/api/health", f"http://127.0.0.1:{BACKEND_PORT}/api/health", FRONTEND_URL):
                for _ in range(40):
                    try:
                        if httpx.get(url, timeout=1.0).status_code == 200:
                            break
                    except Exception:
                        time.sleep(0.25)

            audit_result = asyncio.run(run_audit_browser_suite(sandbox_db, faultline_db))
            print(json.dumps(audit_result, indent=2))
            return 0
        finally:
            frontend_proc.terminate()
            try:
                frontend_proc.wait(timeout=5)
            except Exception:
                frontend_proc.kill()
            b_srv.should_exit = True
            s_srv.should_exit = True
            b_thr.join(timeout=5)
            s_thr.join(timeout=5)


if __name__ == "__main__":
    raise SystemExit(main())

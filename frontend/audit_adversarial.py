"""Isolated Clean-State Product Walkthrough, Extensibility & Failure Harness (Session 06)."""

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
SCREENSHOT_DIR = ROOT / "artifacts" / "product_screenshots"


class ClaimPayload(BaseModel):
    run_id: str
    logical_operation_id: str
    voucher_code: str
    claim_units: int


def build_third_workflow_sandbox(base_sandbox: FastAPI, sandbox_db: Path) -> FastAPI:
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
    "description": "3rd declarative workflow verifying generic workbench input, causal & evidence rendering.",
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
    "cleanup_notes": "Isolated fixture DB.",
}


async def run_clean_product_walkthrough(sandbox_db: Path, faultline_db: Path) -> dict:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    report: dict[str, object] = {}
    fresh_ids: dict[str, str] = {}
    timings_ms: dict[str, int] = {}
    db_observations: dict[str, object] = {}
    api_requests = 0

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        page = await context.new_page()
        page_errors: list[str] = []
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("request", lambda req: _inc() if "/api/" in req.url else None)

        def _inc():
            nonlocal api_requests
            api_requests += 1

        # 1. Empty First-Run Experience
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.locator('[data-testid="first-run-briefing"]').wait_for(timeout=5000)
        await page.get_by_text("0 prior runs in database (clean workspace)").wait_for(timeout=5000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "01_empty_first_run.png"))
        report["clean_first_run_verified"] = True

        # 2. Configure & Launch Fresh Ordering Investigation + Capture Active Investigation
        await page.locator("#wb-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator("#wb-strategy-select").select_option("post_commit_response_loss")
        t0 = time.monotonic()
        await page.locator('[data-testid="launch-investigation-btn"]').click()
        await page.get_by_text("Execution Timeline").wait_for(timeout=10000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "02_active_investigation.png"))

        await page.locator('[data-testid="finding-hero-card"]').wait_for(timeout=40000)
        timings_ms["ordering_vulnerable_ms"] = int((time.monotonic() - t0) * 1000)
        await page.locator('[data-testid="fault-causality-graph"]').locator('[data-testid="causal-node-fault_injection"]').click()
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "03_completed_finding_causal.png"))

        # Read fresh run_id & query SQLite directly
        hero_text = await page.locator('[data-testid="finding-hero-card"]').inner_text()
        run_vuln_id = hero_text.split("·")[0].splitlines()[-1].strip()
        fresh_ids["ordering_vulnerable"] = run_vuln_id
        with sqlite3.connect(str(sandbox_db)) as sdb:
            ord_rows = sdb.execute("SELECT order_id, logical_operation_id FROM orders_vulnerable WHERE run_id=?", (run_vuln_id,)).fetchall()
        assert len(ord_rows) == 2
        db_observations["ordering_vulnerable"] = [{"order_id": r[0], "op_id": r[1]} for r in ord_rows]

        # Test reload mid-session preservation
        await page.reload(wait_until="networkidle")
        await page.locator('[data-testid="finding-hero-card"]').get_by_text(run_vuln_id).wait_for(timeout=10000)
        report["reload_resumes_finding"] = True

        # 3. Inspect Linked Evidence Tab
        await page.locator('[data-testid="context-tab-evidence"]').click()
        await page.get_by_text("Database Observations (2)").wait_for(timeout=5000)
        await page.get_by_text("Captured Network Requests").wait_for(timeout=8000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "04_evidence_inspection.png"))

        # 4. Reproduce Finding (2x) + Execute Equivalent Protected Comparison
        await page.locator('[data-testid="context-tab-repro"]').click()
        await page.locator("#wb-repeat-count").fill("2")
        await page.locator('[data-testid="repeat-submit-btn"]').click()
        await page.get_by_text("2 of 2 completed attempts reproduced invariant violation").wait_for(timeout=50000)
        await page.locator('[data-testid="run-equivalent-protected-btn"]').click()
        await page.get_by_text("Condition Parity: Same workflow (ordering_sandbox)").wait_for(timeout=40000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "05_reproduce_and_protected_compare.png"))

        # 5. Export Report from Workbench
        await page.locator('[data-testid="context-tab-report"]').click()
        await page.get_by_text("VERIFIED FACT", exact=True).wait_for(timeout=5000)
        async with page.expect_download() as dl_info:
            await page.locator('[data-testid="workbench-context-panel"]').get_by_role("link", name="Markdown").click()
        dl = await dl_info.value
        assert Path(await dl.path()).stat().st_size > 100
        report["exported_report_filename"] = dl.suggested_filename

        # 6. Switch to 3rd Declarative Workflow (`voucher_claim_sandbox`) & Verify Dynamic Rendering
        await page.get_by_role("button", name="New Investigation").click()
        await page.locator("#wb-workflow-select").select_option("voucher_claim_sandbox")
        await page.locator('[data-testid="dynamic-workflow-inputs"]').wait_for(timeout=5000)
        await page.locator("#dyn-input-voucher_code").fill("CLEAN-PROOF-2026")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator('[data-testid="launch-investigation-btn"]').click()
        await page.locator('[data-testid="finding-hero-card"]').get_by_text("CLA-").first.wait_for(timeout=40000)
        report["extensible_3rd_workflow_verified"] = True

        # 7. Switch to `reservation_sandbox` and capture Findings view
        await page.locator("#wb-workflow-select").select_option("reservation_sandbox")
        await page.locator('[data-testid="launch-investigation-btn"]').click()
        await page.locator('[data-testid="finding-hero-card"]').get_by_text("RES-").first.wait_for(timeout=40000)

        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="Findings").click()
        await page.locator('[data-testid="coverage-matrix"]').get_by_text("voucher_claim_sandbox").wait_for(timeout=5000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "06_findings_and_coverage.png"))

        # 8. Failure-handling & False-Positive Checks
        # Missing Oracle JSON (404)
        async def _abort_oracle(route):
            if "/file" in route.request.url:
                await route.fulfill(status=404, body="missing")
            else:
                await route.continue_()

        await page.route("**/api/runs/*/evidence/*/file", _abort_oracle)
        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="History").click()
        await page.get_by_role("button", name="Inspect").first.click()
        await page.locator('[data-testid="missing-oracle-evidence-warning"]').wait_for(timeout=5000)
        await page.unroute("**/api/runs/*/evidence/*/file")
        report["failure_missing_oracle_handled"] = True

        # SSE abort falls back cleanly to polling
        await page.route("**/api/runs/*/stream", lambda r: r.abort("failed"))
        await page.get_by_role("button", name="New Investigation").click()
        await page.locator("#wb-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Protected", exact=True).click()
        await page.locator("#wb-strategy-select").select_option("baseline_normal")
        await page.locator('[data-testid="launch-investigation-btn"]').click()
        await page.get_by_text("LIVE (POLLING)").wait_for(timeout=10000)
        await page.locator('[data-testid="finding-hero-card"]').get_by_text("INVARIANT VERIFIED").wait_for(timeout=25000)
        await page.unroute("**/api/runs/*/stream")
        report["failure_sse_fallback_handled"] = True

        assert len(page_errors) == 0, f"Page errors: {page_errors}"
        report["page_errors"] = page_errors
        report["api_requests_total"] = api_requests
        await browser.close()

    # Verifier mutation check
    mid = OracleSnapshot(mode="protected", run_id="mut-p", logical_operation_id="op-m", committed_count=1, orders=[{"id": "1"}])
    broken = OracleSnapshot(mode="protected", run_id="mut-p", logical_operation_id="op-m", committed_count=2, orders=[{"id": "1"}, {"id": "2"}])
    assert evaluate_experiment_invariant(
        run_id="mut-p",
        experiment="post_commit_response_loss",
        final_snapshot=broken,
        mid_fault_snapshot=mid,
        fault_injected=True,
        browser_observed_error=True,
        retry_attempted=True,
        evidence_ids=["ev-1"],
        duration_ms=50,
    ).status == "failed"
    report["verifier_mutation_caught"] = True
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
        sandbox_db = tdir / "sandbox_clean.db"
        faultline_db = tdir / "faultline_clean.db"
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

            audit_result = asyncio.run(run_clean_product_walkthrough(sandbox_db, faultline_db))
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

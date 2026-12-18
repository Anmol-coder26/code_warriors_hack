"""Session 06 Consolidated Product UI E2E Suite covering the 5-workspace Investigation Workbench."""

from __future__ import annotations

import asyncio
import json
import sys
import time
from pathlib import Path

import httpx
from playwright.async_api import async_playwright

FRONTEND_URL = "http://127.0.0.1:5173"
BACKEND_URL = "http://127.0.0.1:8000"
SCREENSHOT_DIR = Path("artifacts/ui_screenshots")


async def run_workbench_product_suite() -> dict:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    page_errors: list[str] = []
    console_errors: list[str] = []
    failed_requests: list[str] = []
    api_request_count = 0
    results: dict[str, object] = {}

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1440, "height": 900},
            accept_downloads=True,
        )
        page = await context.new_page()
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "console",
            lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
        )
        page.on(
            "requestfailed",
            lambda req: failed_requests.append(f"{req.method} {req.url}: {req.failure}"),
        )

        def _count_req(req):
            nonlocal api_request_count
            if "/api/" in req.url:
                api_request_count += 1

        page.on("request", _count_req)

        # A. Startup & Backend Connection on Investigation Workbench
        t0 = time.monotonic()
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        results["A_initial_load_ms"] = int((time.monotonic() - t0) * 1000)

        sidebar = page.locator("aside[aria-label='Primary'], div aside").first

        # B. Workflow Contract Inspection (`Workflows`)
        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="Workflows").click()
        await page.get_by_text("Reference Ordering Sandbox").first.wait_for(timeout=5000)
        await page.get_by_text("Limited-Capacity Reservation Fixture").first.wait_for(timeout=5000)
        await page.get_by_role("button", name="Test This Workflow").click()
        await page.locator("#wb-workflow-select").wait_for(timeout=5000)
        results["B_workflows_discovered"] = ["ordering_sandbox", "reservation_sandbox"]

        # C & D. Ordering Vulnerable Post-Commit Response Loss -> Finding Hero + Causal Graph + InvariantInspector
        await page.locator("#wb-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator("#wb-strategy-select").select_option("post_commit_response_loss")
        await page.locator('[data-testid="launch-investigation-btn"]').click()

        finding = page.locator('[data-testid="finding-hero-card"]')
        await finding.wait_for(timeout=40000)
        finding_text = await finding.inner_text()
        assert "WHAT WENT WRONG?" in finding_text and "2 persisted record(s)" in finding_text

        inv_text = await page.locator('[data-testid="invariant-inspector"]').inner_text()
        assert "Observed: 2" in inv_text and "ORD-" in inv_text
        await page.locator('[data-testid="ui-vs-invariant-divergence"]').wait_for(timeout=5000)

        # Interactive Causal Graph stage selection + preceded/followed verification
        causal = page.locator('[data-testid="fault-causality-graph"]')
        await causal.locator('[data-testid="causal-node-fault_injection"]').click()
        insp_text = await causal.locator('[data-testid="causal-node-inspector"]').inner_text()
        assert "SERVER COMMITTED OPERATION" in insp_text
        assert "RESPONSE INTERRUPTED" in insp_text
        assert "CLIENT OBSERVED AMBIGUOUS FAILURE" in insp_text
        await causal.locator('[data-testid="causal-node-client_observation"]').click()
        insp_client = await causal.locator('[data-testid="causal-node-inspector"]').inner_text()
        assert "RETRY WITH SAME LOGICAL ID" in insp_client
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "wb_03_finding_and_causal.png"))
        results["C_D_G_finding_causal_and_invariant"] = True

        # E. Evidence Context Tab (Dynamic DB table + decoded screenshot + network trace)
        await page.locator('[data-testid="context-tab-evidence"]').click()
        await page.get_by_text("Database Observations (2)").wait_for(timeout=5000)
        await page.get_by_text("Captured Network Requests").wait_for(timeout=8000)
        first_img = page.locator('[data-testid="workbench-context-panel"] img').first
        await first_img.wait_for(timeout=5000)
        assert await first_img.evaluate("el => el.complete && el.naturalWidth > 0")
        await page.screenshot(path=str(SCREENSHOT_DIR / "wb_04_evidence_context.png"))
        results["E_evidence_tab_verified"] = True

        # F. Reproduce & Compare Context Tab (Repeat 2x + Protected Comparison)
        await page.locator('[data-testid="context-tab-repro"]').click()
        await page.locator("#wb-repeat-count").fill("2")
        await page.locator('[data-testid="repeat-submit-btn"]').click()
        await page.get_by_text("2 of 2 completed attempts reproduced invariant violation").wait_for(timeout=50000)
        await page.locator('[data-testid="run-equivalent-protected-btn"]').click()
        await page.get_by_text("Condition Parity: Same workflow (ordering_sandbox)").wait_for(timeout=40000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "wb_05_reproduce_and_compare.png"))
        results["F_reproduce_and_protected_compare"] = True

        # G. Report Context Tab + Markdown Download
        await page.locator('[data-testid="context-tab-report"]').click()
        await page.get_by_text("VERIFIED FACT", exact=True).wait_for(timeout=5000)
        await page.get_by_text("EVIDENCE-SUPPORTED INTERPRETATION", exact=True).wait_for(timeout=5000)
        async with page.expect_download() as dl_info:
            await page.locator('[data-testid="workbench-context-panel"]').get_by_role("link", name="Markdown").click()
        dl = await dl_info.value
        dl_path = Path(await dl.path())
        assert dl_path.exists() and dl_path.stat().st_size > 100
        results["G_report_download"] = dl.suggested_filename

        # H. Baseline Normal (Dynamic Causal Graph omits Fault & Retry nodes!)
        await page.get_by_role("button", name="New Investigation").click()
        await page.locator("#wb-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Protected", exact=True).click()
        await page.locator("#wb-strategy-select").select_option("baseline_normal")
        await page.locator('[data-testid="launch-investigation-btn"]').click()
        await page.locator('[data-testid="finding-hero-card"]').get_by_text("INVARIANT VERIFIED").wait_for(timeout=30000)
        assert await page.locator('[data-testid="causal-node-retry"]').count() == 0, "Baseline normal must NOT render a retry node"
        assert await page.locator('[data-testid="causal-node-fault_injection"]').count() == 0, "Baseline normal must NOT render a fault node"
        results["H_dynamic_causal_omits_unobserved_retry_fault"] = True

        # I. Second Workflow (`reservation_sandbox`) Execution
        await page.locator("#wb-workflow-select").select_option("reservation_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator("#wb-strategy-select").select_option("post_commit_response_loss")
        await page.locator('[data-testid="launch-investigation-btn"]').click()
        await page.locator('[data-testid="finding-hero-card"]').get_by_text("2 persisted record(s)").wait_for(timeout=40000)
        res_inv_text = await page.locator('[data-testid="invariant-inspector"]').inner_text()
        assert "one_reservation_no_double_capacity_drain" in res_inv_text and "RES-" in res_inv_text
        results["I_reservation_workflow_verified"] = True

        # J. Autonomous Agent Mode inside Unified Workbench
        await page.locator('[data-testid="mode-tab-agent"]').click()
        await page.locator("#wb-agent-budget").fill("1")
        async with page.expect_response(
            lambda r: "/api/agent/investigate" in r.url and r.request.method == "POST" and r.status == 200,
            timeout=60000,
        ) as inv_resp:
            await page.locator('[data-testid="launch-agent-btn"]').click()
        inv_payload = await (await inv_resp.value).json()
        assert inv_payload["session_id"].startswith("agt-")
        await page.locator('[data-testid="agent-trace-panel"]').wait_for(timeout=5000)
        results["J_agent_unified_workbench"] = {
            "session_id": inv_payload["session_id"],
            "badge": await page.locator('[data-testid="agent-mode-badge"]').inner_text(),
        }

        # K. Consolidated Findings & Coverage Matrix
        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="Findings").click()
        matrix = page.locator('[data-testid="coverage-matrix"]')
        await matrix.wait_for(timeout=5000)
        await matrix.locator('[data-testid="matrix-cell-ordering_sandbox-post_commit_response_loss"]').click()
        await matrix.locator('[data-testid="matrix-cell-drawer"]').wait_for(timeout=5000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "wb_06_findings_coverage.png"))
        results["K_findings_matrix_verified"] = True

        # L. History & Settings + Theme Toggle + Responsive Viewports
        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="History").click()
        await page.locator("tbody tr").first.wait_for(timeout=5000)
        await page.get_by_role("button", name="Agent Sessions").click()
        await page.get_by_text(inv_payload["session_id"], exact=False).first.wait_for(timeout=5000)
        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="Settings").click()
        await page.get_by_text("Backend API Endpoint", exact=False).first.wait_for(timeout=5000)
        results["L_history_and_settings_verified"] = True

        await page.get_by_role("button", name="Switch to light theme").click()
        assert await page.evaluate("() => document.documentElement.classList.contains('light')")
        await page.get_by_role("button", name="Switch to dark theme").click()
        assert await page.evaluate("() => document.documentElement.classList.contains('dark')")

        for width, height in [(1920, 1080), (1440, 900), (1366, 768), (1024, 768), (768, 1024)]:
            await page.set_viewport_size({"width": width, "height": height})
            await page.wait_for_timeout(120)
            overflow = await page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth")
            assert not overflow, f"Horizontal overflow at {width}x{height}"
            results[f"viewport_{width}x{height}_no_overflow"] = True

        await page.keyboard.press("Tab")
        assert await page.evaluate("() => document.activeElement !== document.body")
        results["api_requests_observed"] = api_request_count
        await browser.close()

    results["page_errors"] = page_errors
    results["console_errors"] = console_errors
    results["failed_requests"] = failed_requests
    return results


async def run_disconnect_recovery_and_reconnect_test() -> dict:
    """Verify backend disconnect -> explicit Recorded Offline Snapshot recovery -> reconnect."""
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1280, "height": 800})
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)

        # Ensure at least one completed run snapshot is cached in localStorage
        await page.locator("nav[aria-label='Primary']").get_by_role("button", name="History").click()
        await page.get_by_role("button", name="Inspect").first.click()
        await page.locator('[data-testid="finding-hero-card"]').wait_for(timeout=10000)

        for _ in range(40):
            try:
                httpx.get(f"{BACKEND_URL}/api/health", timeout=0.5)
                await asyncio.sleep(0.25)
            except Exception:
                break

        await page.get_by_role("button", name="Refresh").click()
        await page.get_by_role("alert").wait_for(timeout=15000)
        await page.get_by_text("API Disconnected").wait_for(timeout=5000)

        await page.locator('[data-testid="load-recorded-snapshot-btn"]').click()
        await page.locator('[data-testid="recorded-offline-banner"]').get_by_text(
            "RECORDED HISTORICAL SNAPSHOT", exact=False
        ).wait_for(timeout=5000)

        for _ in range(60):
            try:
                if httpx.get(f"{BACKEND_URL}/api/health", timeout=0.5).status_code == 200:
                    break
            except Exception:
                await asyncio.sleep(0.25)

        await page.get_by_role("alert").get_by_role("button", name="Retry Connection").click()
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await browser.close()

    return {
        "offline_detected": True,
        "recorded_snapshot_recovery": True,
        "reconnected": True,
    }


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "full"
    for _ in range(40):
        try:
            if httpx.get(f"{FRONTEND_URL}/", timeout=1.0).status_code == 200:
                break
        except Exception:
            time.sleep(0.25)

    if mode == "reconnect":
        res = asyncio.run(run_disconnect_recovery_and_reconnect_test())
        print(json.dumps(res, indent=2))
        return 0

    res = asyncio.run(run_workbench_product_suite())
    print(json.dumps(res, indent=2))
    assert len(res["page_errors"]) == 0, f"Page errors: {res['page_errors']}"
    assert len(res["console_errors"]) == 0, f"Console errors: {res['console_errors']}"
    assert len(res["failed_requests"]) == 0, f"Failed requests: {res['failed_requests']}"
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

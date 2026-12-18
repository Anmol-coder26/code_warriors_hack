"""Session 04 live Playwright E2E regression suite covering Scenarios A-T and 5 viewports."""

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


async def run_scenarios_a_to_n_and_r_to_t() -> dict:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    page_errors: list[str] = []
    console_errors: list[str] = []
    failed_requests: list[str] = []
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

        # Scenario A: Application startup & API connection
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.get_by_text("ONLINE").wait_for(timeout=10000)
        results["A_startup_and_api_connected"] = True

        sidebar = page.locator("aside")

        # Scenario B: Workflow discovery
        await sidebar.get_by_role("button", name="Workflows", exact=True).click()
        await page.get_by_text("Reference Ordering Sandbox").first.wait_for(timeout=5000)
        await page.get_by_text("Limited-Capacity Reservation Fixture").first.wait_for(timeout=5000)
        results["B_workflows_discovered"] = ["ordering_sandbox", "reservation_sandbox"]

        # Scenario C & D: Vulnerable ordering experiment + Independent invariant failure
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator("#exp-strategy-select").select_option("post_commit_response_loss")
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("FAIL (Duplicate Operation Reproduced)").wait_for(timeout=35000)

        # Scenario D (Invariant Inspector + UI vs Business Invariant Divergence + Real DB Numbers)
        inv = page.locator('[data-testid="invariant-inspector"]')
        await inv.wait_for(timeout=5000)
        await page.locator('[data-testid="ui-vs-invariant-divergence"]').wait_for(timeout=5000)
        inv_text = await inv.inner_text()
        assert "1..1" in inv_text and "Observed: 2" in inv_text, f"Unexpected InvariantInspector numbers: {inv_text}"
        assert "ORD-" in inv_text, f"Expected real SQLite ORD- record IDs in InvariantInspector: {inv_text}"
        results["C_D_vulnerable_ordering_and_invariant_inspector"] = True

        # Scenario G: Causal visualization populated from actual events & inspectable node
        causal = page.locator('[data-testid="fault-causality-graph"]')
        await causal.wait_for(timeout=5000)
        await causal.locator('[data-testid="causal-node-fault_injection"]').click()
        inspector_text = await causal.locator('[data-testid="causal-node-inspector"]').inner_text()
        assert "VERIFIED" in inspector_text or "abort" in inspector_text.lower() or "fault" in inspector_text.lower()
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "01_experiments_vulnerable_s4.png"))
        results["G_causal_visualization_verified"] = True

        # Scenario I: Repeat execution via UI (completed vs incomplete denominator check)
        await page.locator("#repeat-count-input").fill("2")
        await page.locator('[data-testid="repeat-submit-btn"]').click()
        await page.get_by_role("main").get_by_text("Reproduced in 2 of 2 attempts").wait_for(timeout=50000)
        await page.get_by_role("main").get_by_text("2 of 2 completed attempts").wait_for(timeout=5000)
        await page.get_by_role("main").get_by_text("Protected Mode Regression Comparison").wait_for(timeout=5000)
        results["I_repeat_execution_verified"] = "Reproduced in 2 of 2 completed attempts"

        # Scenario H: Evidence inspection (zoom + JSON viewer + actual image decode verification)
        await sidebar.get_by_role("button", name="Evidence Library", exact=True).click()
        await page.get_by_role("button", name="Inspect Sanitized JSON").first.click()
        await page.get_by_role("button", name="Copy JSON").wait_for(timeout=5000)
        first_img = page.locator("img").first
        await first_img.wait_for(timeout=5000)
        decoded_ok = await first_img.evaluate("el => el.complete && el.naturalWidth > 0")
        assert decoded_ok, "Screenshot image failed to decode or has naturalWidth == 0"
        await first_img.click()
        await page.get_by_role("button", name="1.5x").click()
        await page.get_by_role("button", name="Close modal").click()
        results["H_evidence_zoom_and_json"] = True

        # Scenario E & F: Protected ordering experiment & invariant success
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Protected", exact=True).click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("PASS: Initial request committed").wait_for(timeout=35000)
        prot_inv_text = await page.locator('[data-testid="invariant-inspector"]').inner_text()
        assert "Observed: 1" in prot_inv_text and "ORD-" in prot_inv_text
        results["E_F_protected_ordering_passed"] = True

        # Scenario J: Reservation workflow execution
        await page.locator("#exp-workflow-select").select_option("reservation_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("one_reservation_no_double_capacity_drain").wait_for(timeout=35000)
        await page.locator('[data-testid="invariant-inspector"]').get_by_text("FAIL (Duplicate Operation Reproduced)").wait_for(timeout=10000)
        res_inv_text = await page.locator('[data-testid="invariant-inspector"]').inner_text()
        assert "RES-" in res_inv_text and "Observed: 2" in res_inv_text
        results["J_reservation_workflow_verified"] = True

        # Scenario L: Comparable Vulnerable/Protected results & causal graph parity banner
        await sidebar.get_by_role("button", name="Compare Modes", exact=True).click()
        await page.get_by_role("heading", name="VULNERABLE IMPLEMENTATION").wait_for(timeout=5000)
        await page.get_by_role("heading", name="PROTECTED IMPLEMENTATION").wait_for(timeout=5000)
        await page.locator('[data-testid="comparison-conditions-banner"]').get_by_text(
            "VERIFIED PARITY"
        ).wait_for(timeout=5000)
        await page.get_by_text("Actual Persisted SQLite Records (2)").first.wait_for(timeout=10000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "02_compare_modes_s4.png"))
        results["L_comparable_results_verified"] = True

        # Cache Demo Guide real-run snapshot while online (for Scenario Q offline fallback later)
        await sidebar.get_by_role("button", name="3-Min Demo Guide", exact=True).click()
        await page.get_by_text("Competition-Ready 3-Minute Hackathon Flow").wait_for(timeout=5000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "03_demo_guide_s4.png"))

        # Scenario N: Agent mode labels & fresh bounded agent execution (never rely on seeded DB rows)
        await sidebar.get_by_role("button", name="Investigations", exact=True).click()
        await page.get_by_text("rule_based deterministic planner", exact=False).wait_for(timeout=5000)
        await page.locator("input[type='number']").nth(1).fill("1")
        async with page.expect_response(
            lambda r: "/api/agent/investigate" in r.url and r.request.method == "POST" and r.status == 200,
            timeout=60000,
        ) as resp_info:
            await page.get_by_role("button", name="Start Bounded Investigation").click()
        inv_payload = await (await resp_info.value).json()
        assert inv_payload["session_id"].startswith("agt-")
        await page.locator("h2", has_text=inv_payload["session_id"]).wait_for(timeout=5000)
        await page.locator('[data-testid="agent-decision-graph"]').wait_for(timeout=5000)
        await page.locator('[data-testid="agent-mode-badge"]').wait_for(timeout=5000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "04_investigations_graph_s4.png"))
        results["N_agent_mode_labels_and_graph"] = {
            "session_id": inv_payload["session_id"],
            "badge": await page.locator('[data-testid="agent-mode-badge"]').inner_text(),
        }

        # Scenario M: History -> Report generation (4-tier epistemic separation) & download
        await sidebar.get_by_role("button", name="Run History").click()
        await page.get_by_role("button", name="failed", exact=True).click()
        await page.get_by_role("button", name="Report").first.click()
        await page.get_by_text("VERIFIED FACT", exact=True).wait_for(timeout=5000)
        await page.get_by_text("EVIDENCE-SUPPORTED INTERPRETATION", exact=True).wait_for(timeout=5000)
        await page.get_by_text("UNVERIFIED HYPOTHESIS", exact=False).first.wait_for(timeout=5000)
        await page.get_by_text("SUGGESTED REMEDIATION", exact=False).first.wait_for(timeout=5000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "05_bug_report_s4.png"))
        async with page.expect_download() as dl_info:
            await page.get_by_role("link", name="Markdown").click()
        dl = await dl_info.value
        dl_path = Path(await dl.path())
        assert dl_path.exists() and dl_path.stat().st_size > 100
        results["M_report_download_verified"] = dl.suggested_filename

        # Scenario K: Coverage Matrix populated from real runs on Overview
        await sidebar.get_by_role("button", name="Overview", exact=True).click()
        await page.get_by_text("Execution Outcome Distribution").wait_for(timeout=5000)
        matrix = page.locator('[data-testid="coverage-matrix"]')
        await matrix.wait_for(timeout=5000)
        await matrix.locator('[data-testid="matrix-filter-protected"]').click()
        await matrix.locator(
            '[data-testid="matrix-cell-ordering_sandbox-post_commit_response_loss"]'
        ).click()
        await matrix.locator('[data-testid="matrix-cell-drawer"]').wait_for(timeout=5000)
        await matrix.locator('[data-testid="matrix-filter-all"]').click()
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "06_overview_coverage_matrix_s4.png"))
        results["K_coverage_matrix_verified"] = True

        # Theme toggle Dark -> Light -> Dark
        await page.get_by_role("button", name="Switch to light theme").click()
        assert await page.evaluate("() => document.documentElement.classList.contains('light')")
        await page.get_by_role("button", name="Switch to dark theme").click()
        assert await page.evaluate("() => document.documentElement.classList.contains('dark')")
        results["theme_toggle_verified"] = True

        # Scenario R: Responsive views across all 5 requested viewports
        for width, height in [(1920, 1080), (1440, 900), (1366, 768), (1024, 768), (768, 1024)]:
            await page.set_viewport_size({"width": width, "height": height})
            await page.wait_for_timeout(120)
            overflow = await page.evaluate(
                "() => document.documentElement.scrollWidth > window.innerWidth"
            )
            assert not overflow, f"Horizontal overflow detected at {width}x{height}"
            results[f"R_viewport_{width}x{height}_no_overflow"] = True

        # Scenario S: Keyboard accessibility (Tab focus)
        await page.keyboard.press("Tab")
        has_focus = await page.evaluate("() => document.activeElement !== document.body")
        assert has_focus
        results["S_keyboard_focus_verified"] = True

        await browser.close()

    # Scenario T: Zero browser errors & failed requests
    results["T_page_errors"] = page_errors
    results["T_console_errors"] = console_errors
    results["T_failed_requests"] = failed_requests
    return results


async def run_disconnect_recovery_and_reconnect_test() -> dict:
    """Scenarios O, Q, P: Backend disconnection -> Recorded real-run recovery -> Reconnection."""
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1280, "height": 800})
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)

        # Prime recorded real-run cache in Demo Guide while connected
        await page.locator("aside").get_by_role("button", name="3-Min Demo Guide", exact=True).click()
        await page.get_by_text("Expected Max: 1 | Actual Committed:", exact=False).first.wait_for(timeout=10000)

        # Wait for backend to be stopped externally
        for _ in range(40):
            try:
                httpx.get(f"{BACKEND_URL}/api/health", timeout=0.5)
                await asyncio.sleep(0.25)
            except Exception:
                break

        # Scenario O: Refresh -> verify disconnected error experience
        await page.get_by_role("button", name="Refresh").click()
        await page.get_by_role("alert").wait_for(timeout=15000)
        await page.get_by_text("API Disconnected").wait_for(timeout=5000)

        # Scenario Q: Load recorded real-run fallback while offline
        await page.get_by_role("button", name="Open Demo Recovery").click()
        await page.locator('[data-testid="load-recorded-snapshot-btn"]').click()
        await page.locator('[data-testid="demo-recovery-banner"]').get_by_text(
            "RECORDED REAL RUN (OFFLINE / CACHED — NOT A LIVE EXECUTION", exact=False
        ).wait_for(timeout=5000)

        # Wait for backend to be restarted externally
        for _ in range(60):
            try:
                r = httpx.get(f"{BACKEND_URL}/api/health", timeout=0.5)
                if r.status_code == 200:
                    break
            except Exception:
                await asyncio.sleep(0.25)

        # Scenario P: Retry Connection -> verify reconnection
        await page.get_by_role("alert").get_by_role("button", name="Retry Connection").click()
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.get_by_text("Reconnected to FAULTLINE backend API").wait_for(timeout=5000)
        await browser.close()

    return {
        "O_disconnected_verified": True,
        "Q_recorded_demo_recovery_verified": True,
        "P_reconnected_verified": True,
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

    res = asyncio.run(run_scenarios_a_to_n_and_r_to_t())
    print(json.dumps(res, indent=2))
    assert len(res["T_page_errors"]) == 0, f"Page errors: {res['T_page_errors']}"
    assert len(res["T_console_errors"]) == 0, f"Console errors: {res['T_console_errors']}"
    assert len(res["T_failed_requests"]) == 0, f"Failed requests: {res['T_failed_requests']}"
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

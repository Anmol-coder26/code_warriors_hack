"""Session 03 live Playwright E2E verification covering Tests 1-15 and 5 viewports."""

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


async def run_tests_1_to_12_and_15() -> dict:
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

        # TEST 1: Open application & verify backend connection
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.get_by_text("ONLINE").wait_for(timeout=10000)
        results["test_01_backend_connected"] = True

        sidebar = page.locator("aside")

        # TEST 2: Load available workflows
        await sidebar.get_by_role("button", name="Workflows", exact=True).click()
        await page.get_by_text("Reference Ordering Sandbox").first.wait_for(timeout=5000)
        await page.get_by_text("Limited-Capacity Reservation Fixture").first.wait_for(timeout=5000)
        results["test_02_workflows_loaded"] = ["ordering_sandbox", "reservation_sandbox"]

        # TEST 3 & 4: Execute ordering_sandbox in vulnerable mode & inspect failed verification
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.locator("#exp-strategy-select").select_option("post_commit_response_loss")
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("Independent Database Verification").wait_for(timeout=30000)
        await page.get_by_text("FAIL (Duplicate Operation Reproduced)").first.wait_for(timeout=10000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "01_experiments_vulnerable_3col.png"))
        results["test_03_04_ordering_vulnerable_failed"] = True

        # TEST 12: Execute repeat functionality via UI
        await page.locator("#repeat-count-input").fill("2")
        await page.locator('[data-testid="repeat-submit-btn"]').click()
        await page.get_by_role("main").get_by_text("Reproduced in 2 of 2 attempts").wait_for(timeout=45000)
        await page.get_by_role("main").get_by_text("Protected Mode Regression Comparison").wait_for(timeout=5000)
        results["test_12_repeat_verified"] = "Reproduced in 2 of 2 attempts"

        # TEST 5: Open Evidence Center & inspect screenshot zoom + JSON viewer
        await sidebar.get_by_role("button", name="Evidence Library", exact=True).click()
        await page.get_by_role("button", name="Inspect Sanitized JSON").first.click()
        await page.get_by_role("button", name="Copy JSON").wait_for(timeout=5000)
        await page.locator("img").first.click()
        await page.get_by_role("button", name="1.5x").click()
        await page.get_by_role("button", name="Close modal").click()
        results["test_05_evidence_zoom_and_json"] = True

        # TEST 6 & 7: Execute ordering_sandbox in protected mode & inspect passing verification
        await sidebar.get_by_role("button", name="Experiments", exact=True).click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Protected", exact=True).click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("PASS: Initial request committed").first.wait_for(timeout=30000)
        results["test_06_07_ordering_protected_passed"] = True

        # TEST 8: Execute reservation_sandbox
        await page.locator("#exp-workflow-select").select_option("reservation_sandbox")
        await page.get_by_role("button", name="Vulnerable", exact=True).click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("one_reservation_no_double_capacity_drain").wait_for(timeout=30000)
        await page.get_by_text("FAIL (Duplicate Operation Reproduced)").first.wait_for(timeout=10000)
        results["test_08_reservation_executed"] = True

        # Compare Modes + 3-Min Demo Guide + Investigations
        await sidebar.get_by_role("button", name="Compare Modes", exact=True).click()
        await page.get_by_role("heading", name="VULNERABLE IMPLEMENTATION").wait_for(timeout=5000)
        await page.get_by_role("heading", name="PROTECTED IMPLEMENTATION").wait_for(timeout=5000)
        await page.get_by_text("Actual Persisted SQLite Records (2)").first.wait_for(timeout=10000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "02_compare_modes.png"))

        await sidebar.get_by_role("button", name="3-Min Demo Guide", exact=True).click()
        await page.get_by_text("3-Minute Hackathon Presentation Flow").wait_for(timeout=5000)
        await page.wait_for_load_state("networkidle")
        await page.screenshot(path=str(SCREENSHOT_DIR / "03_demo_guide.png"))

        await sidebar.get_by_role("button", name="Investigations", exact=True).click()
        await page.get_by_text("rule_based deterministic planner", exact=False).wait_for(timeout=5000)

        # TEST 9: Open historical run from Run History
        await sidebar.get_by_role("button", name="Run History").click()
        await page.get_by_role("button", name="failed", exact=True).click()
        await page.get_by_role("button", name="Report").first.click()

        # TEST 10 & 11: Open generated report & download report
        await page.get_by_text("VERIFIED FACT", exact=True).wait_for(timeout=5000)
        await page.get_by_text("POTENTIAL EXPLANATION", exact=False).first.wait_for(timeout=5000)
        await page.get_by_text("SUGGESTED REMEDIATION", exact=False).first.wait_for(timeout=5000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "04_bug_report.png"))
        async with page.expect_download() as dl_info:
            await page.get_by_role("link", name="Markdown").click()
        dl = await dl_info.value
        dl_path = Path(await dl.path())
        assert dl_path.exists() and dl_path.stat().st_size > 100
        results["test_09_10_11_history_report_download"] = dl.suggested_filename

        # Overview with real populated data & theme toggle check
        await sidebar.get_by_role("button", name="Overview", exact=True).click()
        await page.get_by_text("Execution Outcome Distribution").wait_for(timeout=5000)
        await page.screenshot(path=str(SCREENSHOT_DIR / "05_overview_dashboard.png"))

        # Theme toggle Dark -> Light -> Dark
        await page.get_by_role("button", name="Switch to light theme").click()
        assert await page.evaluate("() => document.documentElement.classList.contains('light')")
        await page.get_by_role("button", name="Switch to dark theme").click()
        assert await page.evaluate("() => document.documentElement.classList.contains('dark')")
        results["theme_toggle_verified"] = True

        # Responsive testing across all 5 requested viewports: 1920, 1440, 1366, 1024, 768
        for width, height in [(1920, 1080), (1440, 900), (1366, 768), (1024, 768), (768, 1024)]:
            await page.set_viewport_size({"width": width, "height": height})
            await page.wait_for_timeout(120)
            overflow = await page.evaluate(
                "() => document.documentElement.scrollWidth > window.innerWidth"
            )
            results[f"viewport_{width}x{height}_no_overflow"] = not overflow

        # Keyboard navigation check (Tab focus works)
        await page.keyboard.press("Tab")
        has_focus = await page.evaluate("() => document.activeElement !== document.body")
        results["keyboard_focus_verified"] = has_focus

        await browser.close()

    results["test_15_page_errors"] = page_errors
    results["test_15_console_errors"] = console_errors
    results["test_15_failed_requests"] = failed_requests
    return results


async def run_disconnect_and_reconnect_test() -> dict:
    """TEST 13 & 14: Verify disconnected error experience and reconnection after backend restart."""
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1280, "height": 800})
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)

        # Wait for backend to be stopped externally (signaled by creating marker or polling health)
        for _ in range(40):
            try:
                httpx.get(f"{BACKEND_URL}/api/health", timeout=0.5)
                await asyncio.sleep(0.25)
            except Exception:
                break

        # TEST 13: Refresh -> verify error experience
        await page.get_by_role("button", name="Refresh").click()
        await page.get_by_role("alert").wait_for(timeout=15000)
        await page.get_by_text("API Disconnected").wait_for(timeout=5000)

        # Wait for backend to be restarted externally
        for _ in range(60):
            try:
                r = httpx.get(f"{BACKEND_URL}/api/health", timeout=0.5)
                if r.status_code == 200:
                    break
            except Exception:
                await asyncio.sleep(0.25)

        # TEST 14: Click Retry Connection -> verify reconnection
        await page.get_by_role("button", name="Retry Connection").click()
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.get_by_text("Reconnected to FAULTLINE backend API").wait_for(timeout=5000)
        await browser.close()
    return {"test_13_disconnected_verified": True, "test_14_reconnected_verified": True}


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "full"
    for _ in range(40):
        try:
            if httpx.get(f"{FRONTEND_URL}/", timeout=1.0).status_code == 200:
                break
        except Exception:
            time.sleep(0.25)

    if mode == "reconnect":
        res = asyncio.run(run_disconnect_and_reconnect_test())
        print(json.dumps(res, indent=2))
        return 0

    res = asyncio.run(run_tests_1_to_12_and_15())
    print(json.dumps(res, indent=2))
    assert len(res["test_15_page_errors"]) == 0, f"Page errors: {res['test_15_page_errors']}"
    assert len(res["test_15_console_errors"]) == 0, f"Console errors: {res['test_15_console_errors']}"
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

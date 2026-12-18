"""Live Playwright E2E verification of FAULTLINE frontend against real Backend + Sandbox."""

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


async def run_verification() -> dict:
    page_errors: list[str] = []
    console_errors: list[str] = []
    results: dict[str, object] = {}

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        page = await context.new_page()
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on(
            "console",
            lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
        )

        # 1. Load Overview & verify API connection
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_text("API Connected").wait_for(timeout=10000)
        await page.get_by_text("Reachable").wait_for(timeout=10000)
        results["api_connected"] = True

        # 2. Workflows Page
        await page.get_by_role("button", name="Workflows").click()
        await page.get_by_text("Reference Ordering Sandbox").first.wait_for(timeout=5000)
        await page.get_by_text("Limited-Capacity Reservation Fixture").first.wait_for(timeout=5000)
        results["workflows_verified"] = ["ordering_sandbox", "reservation_sandbox"]

        # 3. Ordering Sandbox real experiment
        await page.get_by_role("button", name="Experiments").click()
        await page.locator("#exp-workflow-select").select_option("ordering_sandbox")
        await page.get_by_role("button", name="Vulnerable").click()
        await page.locator("#exp-strategy-select").select_option("post_commit_response_loss")
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("Independent Database Verification").wait_for(timeout=30000)
        await page.get_by_text("FAIL (Duplicate Operation Reproduced)").first.wait_for(timeout=10000)
        results["ordering_vulnerable_verified"] = True

        # 4. Repeat execution via UI (repeat 2x for speed + compare protected)
        await page.locator("#repeat-count-input").fill("2")
        await page.locator('[data-testid="repeat-submit-btn"]').click()
        await page.get_by_text("Reproduced in 2 of 2 attempts").wait_for(timeout=45000)
        await page.get_by_text("Protected Mode Regression Comparison").wait_for(timeout=5000)
        results["repeat_verified"] = "Reproduced in 2 of 2 attempts"

        # 5. Reservation Sandbox real experiment (Vulnerable & Protected)
        await page.locator("#exp-workflow-select").select_option("reservation_sandbox")
        await page.get_by_role("button", name="Vulnerable").click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("one_reservation_no_double_capacity_drain").wait_for(timeout=30000)
        await page.get_by_text("FAIL (Duplicate Operation Reproduced)").first.wait_for(timeout=10000)
        results["reservation_vulnerable_verified"] = True

        await page.get_by_role("button", name="Protected").click()
        await page.get_by_role("button", name="Run Real Experiment").click()
        await page.get_by_text("PASS: Initial request committed").first.wait_for(timeout=30000)
        results["reservation_protected_verified"] = True

        # 6. Compare Modes side-by-side
        await page.get_by_role("button", name="Compare Modes").click()
        await page.get_by_text("HOW A SINGLE LOST RESPONSE CAUSES DUPLICATE TRANSACTIONS", exact=False).wait_for(timeout=5000)
        await page.get_by_text("Actual Persisted SQLite Records").first.wait_for(timeout=10000)
        results["compare_verified"] = True

        # 7. Investigations (rule_based honesty check)
        await page.get_by_role("button", name="Investigations").click()
        await page.get_by_text("rule_based deterministic planner", exact=False).wait_for(timeout=5000)
        await page.get_by_role("button", name="Start Bounded Investigation").click()
        await page.get_by_text("Final Grounded Conclusion").wait_for(timeout=90000)
        results["investigations_verified"] = True

        # 8. Run History filter + open run
        await page.get_by_role("button", name="Run History").click()
        await page.get_by_role("button", name="failed", exact=True).click()
        await page.get_by_role("button", name="Evidence").first.click()

        # 9. Evidence Library + screenshot Lightbox + JSON inspector
        await page.get_by_text("Inspect Sanitized JSON").first.wait_for(timeout=5000)
        await page.get_by_role("button", name="Inspect Sanitized JSON").first.click()
        await page.locator("pre").first.wait_for(timeout=5000)
        # Click screenshot thumbnail to open Lightbox
        await page.locator("img").first.click()
        await page.get_by_role("button", name="Close screenshot viewer").wait_for(timeout=5000)
        await page.get_by_role("button", name="Close screenshot viewer").click()
        results["evidence_library_verified"] = True

        # 10. Reports + JSON/Markdown view + actual download
        await page.get_by_role("button", name="Reports").click()
        await page.get_by_text("VERIFIED OBSERVATION").wait_for(timeout=5000)
        await page.get_by_text("POTENTIAL EXPLANATION").wait_for(timeout=5000)
        await page.get_by_text("SUGGESTED REMEDIATION").wait_for(timeout=5000)
        async with page.expect_download() as dl_info:
            await page.get_by_role("link", name="Markdown").click()
        dl = await dl_info.value
        dl_path = Path(await dl.path())
        assert dl_path.exists() and dl_path.stat().st_size > 100
        results["report_download_filename"] = dl.suggested_filename

        # 11. Settings page
        await page.get_by_role("button", name="Settings").click()
        await page.get_by_text("Security & Loopback Target Policy").wait_for(timeout=5000)
        results["settings_verified"] = True

        # 12. Responsive layouts: Laptop (1280x720) and Tablet (768x1024)
        for label, vw, vh in [("laptop", 1280, 720), ("tablet", 768, 1024)]:
            await page.set_viewport_size({"width": vw, "height": vh})
            await page.wait_for_timeout(150)
            overflow = await page.evaluate(
                "() => document.documentElement.scrollWidth > window.innerWidth"
            )
            results[f"responsive_{label}_no_horizontal_overflow"] = not overflow

        # Mobile drawer button check on tablet
        await page.get_by_role("button", name="Open navigation").click()
        await page.get_by_role("button", name="Overview").click()
        await page.get_by_text("Total Saved Runs").wait_for(timeout=5000)
        results["tablet_nav_drawer_verified"] = True

        await browser.close()

    results["page_errors"] = page_errors
    results["console_errors"] = console_errors
    return results


async def verify_disconnected_backend() -> bool:
    """Verify UI renders clean disconnected alert + Retry button when backend is down."""
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(viewport={"width": 1280, "height": 800})
        await page.goto(FRONTEND_URL, wait_until="networkidle")
        await page.get_by_role("alert").wait_for(timeout=15000)
        await page.get_by_role("button", name="Retry Connection").wait_for(timeout=5000)
        await browser.close()
    return True


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "full"
    for _ in range(40):
        try:
            r = httpx.get(f"{FRONTEND_URL}/", timeout=1.0)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.25)

    if mode == "disconnected":
        ok = asyncio.run(verify_disconnected_backend())
        print(json.dumps({"disconnected_backend_verified": ok}))
        return 0

    res = asyncio.run(run_verification())
    print(json.dumps(res, indent=2))
    assert len(res["page_errors"]) == 0, f"Page errors: {res['page_errors']}"
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

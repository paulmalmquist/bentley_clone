"""Exercise the distributed HTML in Chromium with networking disabled."""
import json
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def check(browser, width):
    context = browser.new_context(offline=True, viewport={"width": width, "height": 900})
    try:
        page = context.new_page()
        errors, remote_requests = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: remote_requests.append(request.url)
                if request.url.startswith(("https:", "http:")) else None)
        page.goto((ROOT / "pipework.html").as_uri())
        expect(page.locator("h1")).to_have_text("Cooling water header")
        page.get_by_role("button", name="Hydraulics", exact=True).click()
        with page.expect_download() as downloaded:
            page.locator("#export-epanet").click()
        assert "[RESERVOIRS]" in Path(downloaded.value.path()).read_text()
        page.locator("#example").select_option("support-movement")
        page.locator("button[data-case-id=SETTLED]").click()
        page.get_by_role("button", name="Inspect node B", exact=True).click()
        expect(page.locator("#inspector")).to_contain_text("0.95397")
        page.locator("#example").select_option("cantilever")
        expect(page.locator("h1")).to_have_text("Cantilever benchmark")
        with page.expect_download() as downloaded:
            page.locator("#export-report").click()
        assert "Global equilibrium" in Path(downloaded.value.path()).read_text()
        page.get_by_role("button", name="Edit model", exact=True).click()
        expect(page.get_by_role("dialog")).to_be_visible()
        page.keyboard.press("Escape")
        page.reload()
        expect(page.locator("h1")).to_have_text("Cantilever benchmark")
        with page.expect_download() as downloaded:
            page.locator("#export-model").click()
        assert json.loads(Path(downloaded.value.path()).read_text())["name"] == "Cantilever benchmark"
        page.locator("#example").select_option("flex-intake")
        expect(page.locator("h1")).to_have_text("Flexible assembly intake")
        page.get_by_role("button", name="Use sample measurements").click()
        expect(page.locator("#bench-result")).to_contain_text("3,600")
        with page.expect_download() as downloaded:
            page.locator("#export-report").click()
        assert "unsupported-flexible-assembly" in Path(downloaded.value.path()).read_text()
        page.get_by_role("button", name="Code check", exact=True).click()
        register = page.locator("#cycle-register")
        register.locator("input[type=file]").set_input_files(ROOT / "verification" / "flex-intake-cycles.json")
        expect(register).to_contain_text("12.5")
        expect(register).to_contain_text("No records")
        register.locator("summary").first.click()
        expect(register).to_contain_text("Illustrative shift log 1")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert not remote_requests, remote_requests
        assert not errors, errors
    finally:
        context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        try:
            for width in (1440, 390):
                check(browser, width)
                print(f"Offline browser workflow passed at {width}px.")
        finally:
            browser.close()

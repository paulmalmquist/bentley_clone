"""Optional browser verification. Install Playwright for Python and a Chromium browser.

Run from any directory: python verification/editor_smoke.py
Set CHROMIUM_PATH when using an existing Chromium executable.
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import threading

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


class QuietFiles(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def run(page, base_url):
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(base_url)
    edit = page.get_by_role("button", name="Edit model", exact=True)
    dialog = page.get_by_role("dialog", name="Edit model")
    alert = dialog.get_by_role("alert")

    def click(label):
        dialog.get_by_role("button", name=label, exact=True).click()

    def value(label):
        return dialog.get_by_label(label, exact=True)

    def exported():
        with page.expect_download() as download:
            page.get_by_role("button", name="Export JSON").click()
        return json.loads(Path(download.value.path()).read_text())

    edit.click()
    value("Model name").fill("Cooling header QA")
    value("ID").fill("N02")
    click("Save model")
    expect(alert).to_contain_text("unique")
    expect(dialog).to_be_visible()
    value("ID").fill("N01")
    value("ID").press("Tab")
    click("Load cases")
    click("Add support motion")
    expect(value("Support node")).to_have_value("N01")
    value("Translation Z (m)").fill("-0.001")
    click("Nodes")
    dialog.get_by_role("checkbox", name="Z", exact=True).click()
    expect(alert).to_contain_text("prescribed Z motion")
    expect(dialog.get_by_role("checkbox", name="Z", exact=True)).to_be_checked()
    value("ID").fill("INLET")
    value("ID").press("Tab")
    click("Members")
    expect(value("From node")).to_have_value("INLET")
    click("Hydraulics")
    expect(value("Source node")).to_have_value("INLET")
    value("Source gauge pressure (kPa)").fill("360")
    click("Nodes")
    click("Remove node")
    expect(alert).to_contain_text("used by")

    click("Sections")
    click("Add section")
    value("ID").fill("BRANCH-2")
    value("Outside diameter (mm)").fill("120")
    click("Nodes")
    click("Add node")
    value("ID").fill("N08")
    value("X (m)").fill("11")
    dialog.get_by_text("Ground springs", exact=True).click()
    value("Spring Z (N/m)").fill("250000")
    dialog.get_by_role("checkbox", name="Z", exact=True).click()
    expect(alert).to_contain_text("spring Z")
    expect(dialog.get_by_role("checkbox", name="Z", exact=True)).not_to_be_checked()
    click("Members")
    click("Add member")
    value("ID").fill("P07")
    value("From node").select_option("N07")
    value("To node").select_option("N08")
    value("Section").select_option("BRANCH-2")

    click("Load cases")
    click("Add load case")
    value("Case name").fill("New tip load")
    click("Add nodal load")
    value("Node").select_option("N08")
    value("Force Y (N)").fill("5")
    click("JSON")
    raw = value("Model JSON in SI units")
    text = raw.input_value()
    raw.fill("{")
    click("Nodes")
    expect(alert).to_be_visible()
    expect(raw).to_be_focused()
    raw.fill(text)
    click("Save model")
    expect(dialog).to_have_count(0)
    page.get_by_role("button", name="New tip load").click()
    expect(page.locator("#analysis-status")).to_be_hidden()
    saved = exported()
    assert saved["name"] == "Cooling header QA"
    assert saved["nodes"][-1]["springs"] == [0, 0, 250000, 0, 0, 0]
    assert saved["cases"][0]["supportMotions"] == [
        {"node": "INLET", "translation": [0, 0, -0.001], "rotation": [0, 0, 0]}
    ]
    assert "springs" not in saved["nodes"][0] and "supportMotions" not in saved["cases"][1]
    assert saved["hydraulics"]["sourcePressure"] == 360000
    assert saved["sections"][-1]["outerDiameter"] == 0.12
    assert saved["members"][-1] == {"id": "P07", "from": "N07", "to": "N08", "section": "BRANCH-2"}
    assert saved["cases"][-1]["nodalLoads"][0]["force"] == [0, 5, 0]

    page.reload()
    expect(page.get_by_role("heading", name="Cooling header QA")).to_be_visible()
    edit.click()
    dialog.get_by_role("button", name="N08 11, 0, 0 m").click()
    expect(value("Spring Z (N/m)")).to_have_value("250000")
    click("Load cases")
    expect(value("Support node")).to_have_value("INLET")
    expect(value("Translation Z (m)")).to_have_value("-0.001")
    click("Nodes")
    click("Add node")
    click("Save model")
    expect(alert).to_contain_text("no attached member")
    click("Cancel")
    assert exported() == saved

    page.set_viewport_size({"width": 390, "height": 844})
    edit.click()
    click("Hydraulics")
    assert dialog.evaluate("d => d.scrollWidth <= d.clientWidth + 1")
    click("Remove hydraulic inputs")
    click("Load cases")
    dialog.get_by_role("button", name="LC4 New tip load").click()
    click("Remove load case")
    click("Members")
    dialog.get_by_role("button", name="P07 N07 → N08").click()
    click("Remove member")
    click("Nodes")
    dialog.get_by_role("button", name="N08 11, 0, 0 m").click()
    click("Remove node")
    click("Sections")
    dialog.get_by_role("button", name="BRANCH-2 120 mm OD").click()
    click("Remove section")
    click("Save model")
    final = exported()
    assert [len(final[k]) for k in ("nodes", "members", "sections", "cases")] == [7, 6, 2, 3]
    assert "hydraulics" not in final
    page.get_by_role("button", name="Hydraulics", exact=True).click()
    expect(page.locator("#analysis-status")).to_contain_text("no hydraulic boundary conditions")
    assert not errors, errors


def main():
    handler = partial(QuietFiles, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
                try:
                    page = browser.new_page(viewport={"width": 1280, "height": 900})
                    page.set_default_timeout(5000)
                    run(page, f"http://127.0.0.1:{server.server_port}")
                finally:
                    browser.close()
        finally:
            server.shutdown()
    print("Editor browser verification passed.")


if __name__ == "__main__":
    main()

"""Real installed MV3 smoke in a disposable Playwright Chromium profile.

No Chrome API mocks, no user profile, no real model, no privileged toolbar
simulation. The controlled fixture is handed to the real panel by the test.
"""
from __future__ import annotations

import argparse
import json
import re
import tempfile
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from build import build

TOKEN = "synthetic-test-token-not-a-real-credential"
REQUIRED = {"activeTab", "scripting", "sidePanel", "storage"}


def run() -> dict:
    checks = []
    with tempfile.TemporaryDirectory(prefix="svenbot-extension-qa-") as tmp, sync_playwright() as p:
        root = Path(tmp)
        extension = root / "extension"
        with ZipFile(build(root / "extension.zip")) as archive:
            archive.extractall(extension)
        profile = root / "profile"

        def launch():
            return p.chromium.launch_persistent_context(
                str(profile), channel="chromium", headless=True,
                args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}"],
            )

        def open_panel(context, extension_id):
            panel = context.new_page()
            panel.goto(f"chrome-extension://{extension_id}/panel.html", wait_until="domcontentloaded")
            expect(panel.locator("#extid")).to_have_text(extension_id)
            return panel

        def find_worker(context):
            matches = [w for w in context.service_workers if re.fullmatch(
                r"chrome-extension://[a-p]{32}/background\.js", w.url)]
            if matches:
                return matches[0]
            return context.wait_for_event("serviceworker", predicate=lambda w: bool(re.fullmatch(
                r"chrome-extension://[a-p]{32}/background\.js", w.url)), timeout=30000)

        context = launch()
        try:
            worker = find_worker(context)
            extension_id = worker.url.split("/")[2]
            manifest = worker.evaluate("chrome.runtime.getManifest()")
            assert manifest["name"] == "Svenbot Companion (Alpha)"
            assert manifest["manifest_version"] == 3
            checks.append("actual_mv3_worker")
            panel = open_panel(context, extension_id)
            requests = []
            errors = []
            panel.on("request", lambda req: requests.append(req.url) if req.url.startswith(("http://", "https://")) else None)
            panel.on("pageerror", lambda err: errors.append(str(err)))
            permissions = panel.evaluate("chrome.permissions.getAll()")
            assert set(permissions["permissions"]) == REQUIRED, permissions
            assert not permissions.get("origins"), permissions
            expect(panel.locator("#ask")).to_be_disabled()
            expect(panel.locator("#find")).to_be_disabled()
            checks.append("installed_manifest_and_permission_budget")

            # A protected extension page cannot be captured as a normal tab.
            panel.bring_to_front()
            panel.locator("#capture").click()
            expect(panel.locator("#page-status")).to_contain_text("Select a normal http(s) page")
            expect(panel.locator("#page-preview")).to_be_hidden()
            checks.append("protected_page_rejected")

            # Exercise the packaged reader in real Chromium DOM, then provide
            # the fixture snapshot explicitly. No claim of activeTab grant QA.
            fixture = context.new_page()
            fixture.set_content("<article><h1>Controlled fixture</h1><p>Copper conducts heat in this controlled demonstration.<span aria-hidden='true'>HIDDEN_FIXTURE_SECRET</span></p><p>Second independent observation for the fixture.</p></article>")
            fixture.add_script_tag(path=str(extension / "reader.js"))
            snapshot = fixture.evaluate("extractVisiblePage()")
            assert "HIDDEN_FIXTURE_SECRET" not in json.dumps(snapshot)
            fixture.close()
            panel.bring_to_front()
            panel.evaluate("async snapshot => { snapshot.fingerprint = await fingerprintPage(snapshot); setPage(snapshot); }", snapshot)
            panel.locator("#question").fill("copper")
            panel.locator("#find").click()
            expect(panel.locator("#answer")).to_contain_text("No AI or network was used")
            expect(panel.locator("#source-items")).to_contain_text("Copper conducts heat")
            panel.locator("#show-analysis-receipt").click()
            expect(panel.locator("#analysis-receipt")).to_be_visible()
            receipt = json.loads(panel.locator("#analysis-receipt").inner_text())
            assert receipt["mode"] == "offline-search"
            assert receipt["checks"]["exact_capture_matches"] == 1
            assert receipt["checks"]["semantic_support"] == "not_assessed"
            assert "Copper conducts heat" not in json.dumps(receipt)
            assert re.fullmatch(r"[0-9a-f]{64}", receipt["receipt_sha256"])
            panel.locator("#clear").click()
            expect(panel.locator("#analysis-receipt")).to_be_hidden()
            expect(panel.locator("#show-analysis-receipt")).to_be_disabled()
            checks.append("actual_panel_offline_receipt_and_clear")

            # Real extension session storage; only a synthetic test token.
            panel.evaluate("(token) => chrome.storage.session.set({pairingToken:token})", TOKEN)
            panel.reload(wait_until="domcontentloaded")
            expect(panel.locator("#token")).to_have_value(TOKEN)
            expect(panel.locator("#pair-label")).to_have_text("Not connected")
            expect(panel.locator("#ask")).to_be_disabled()
            assert not requests, requests
            assert not errors, errors
            checks.append("reload_requires_explicit_reconnect_no_panel_network")
            browser_ua = panel.evaluate("navigator.userAgent")
        finally:
            context.close()

        context = launch()
        try:
            panel = open_panel(context, extension_id)
            assert panel.evaluate("chrome.storage.session.get('pairingToken')") == {}
            expect(panel.locator("#token")).to_have_value("")
            expect(panel.locator("#pair-label")).to_have_text("Not connected")
            expect(panel.locator("#ask")).to_be_disabled()
            checks.append("browser_restart_clears_session_pairing")
        finally:
            context.close()
    return {"schema":"svenbot.installed-extension-smoke.v1",
            "extension_version":manifest["version"], "browser_user_agent":browser_ua,
            "checks":checks, "synthetic_analysis_receipt":receipt,
            "limitations":["panel opened as extension tab; activeTab/toolbar gesture not tested",
                           "controlled fixture capture passed by test harness",
                           "no live model or real website tasks"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, default=Path("dist/installed-extension-smoke.json"))
    args = parser.parse_args()
    result = run()
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))

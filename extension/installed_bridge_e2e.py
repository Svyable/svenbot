"""Installed MV3 -> actual bridge -> simulated local inference protocol.

Only disposable synthetic inputs. Pairing prompt and toolbar gesture are not
automated: authenticated session state is supplied by the test harness.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import threading
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from build import build
from svenbot.engine import Settings
from svenbot.extension_bridge import handler_factory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
from test_bridge_live_protocol import LocalModelFixture, TOKEN


@contextmanager
def serving(server):
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def snapshot(label, text):
    return {"title": label, "page_label": "https://fixture.invalid/" + label,
            "total_characters": len(text), "blocks": [{"id": "B1", "text": text}]}


def run():
    checks = []
    with tempfile.TemporaryDirectory(prefix="svenbot-bridge-qa-") as tmp, sync_playwright() as pw:
        root = Path(tmp)
        extension = root / "extension"
        with ZipFile(build(root / "extension.zip")) as archive:
            archive.extractall(extension)
        context = pw.chromium.launch_persistent_context(
            str(root / "profile"), channel="chromium", headless=True,
            args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}"])
        try:
            workers = [w for w in context.service_workers if re.fullmatch(
                r"chrome-extension://[a-p]{32}/background\.js", w.url)]
            worker = workers[0] if workers else context.wait_for_event(
                "serviceworker", predicate=lambda w: bool(re.fullmatch(
                    r"chrome-extension://[a-p]{32}/background\.js", w.url)), timeout=30000)
            ident = worker.url.split("/")[2]
            panel = context.new_page()
            panel.goto(f"chrome-extension://{ident}/panel.html")
            expect(panel.locator("#extid")).to_have_text(ident)
            assert not panel.evaluate("chrome.permissions.getAll()").get("origins")
            errors = []
            panel.on("pageerror", lambda err: errors.append(str(err)))
            model = ThreadingHTTPServer(("127.0.0.1", 0), LocalModelFixture)
            model.requests = []
            with serving(model):
                url = f"http://127.0.0.1:{model.server_port}"
                settings = Settings(backend="ollama", model="test-fixture", ollama_url=url,
                                    openai_url=url, rules_fallback=False)
                with serving(ThreadingHTTPServer(("127.0.0.1", 8767),
                             handler_factory(settings, ident, TOKEN))):
                    # Ordinary CORS, no host permission or security bypass.
                    result = panel.evaluate("""async token => {
                      const r = await fetch(HOST + '/v1/extension/status', {
                        method:'POST', credentials:'omit', headers:{'X-Svenbot-Token':token}});
                      if (!r.ok) throw Error('status rejected: '+r.status);
                      return r.json();
                    }""", TOKEN)
                    assert result["connected"] and result["inference"]["status"] == "model_listed"
                    assert not model.requests
                    rejected = panel.evaluate("""async () => {
                      try {
                        const r = await fetch(HOST + '/v1/extension/status', {
                          method:'POST', headers:{'X-Svenbot-Token':'incorrect'}});
                        return !r.ok;
                      } catch (_) { return true; }
                    }""")
                    assert rejected and not model.requests
                    checks.append("real_browser_authenticated_status_and_bad_token")
                    first = snapshot("A", "Copper conducts heat in the controlled experiment.")
                    second = snapshot("B", "Copper conducts heat and this observation is reproducible.")
                    panel.evaluate("""({token, first, second}) => {
                      sessionToken=token; paired=true; setPage(first); setSecondPage(second); refresh();
                    }""", {"token": TOKEN, "first": first, "second": second})
                    panel.locator("#question").fill("What does the experiment say about copper?")
                    panel.locator("#ask").click()
                    expect(panel.locator("#answer")).to_contain_text("Fixture cites")
                    expect(panel.locator("#source-items")).to_contain_text(first["blocks"][0]["text"])
                    panel.locator("#show-analysis-receipt").click()
                    expect(panel.locator("#analysis-receipt")).to_be_visible()
                    receipt = json.loads(panel.locator("#analysis-receipt").inner_text())
                    assert receipt["mode"] == "paired-analyze" and len(receipt["captures"]) == 1
                    assert receipt["checks"]["exact_capture_matches"] == 1
                    assert len(model.requests) == 1
                    checks.append("installed_panel_real_bridge_analysis_and_receipt")
                    panel.locator("#compare-online").click()
                    expect(panel.locator("#analysis-status")).to_contain_text("Complete")
                    panel.locator("#show-analysis-receipt").click()
                    expect(panel.locator("#analysis-receipt")).to_be_visible()
                    compare = json.loads(panel.locator("#analysis-receipt").inner_text())
                    assert compare["mode"] == "paired-compare"
                    assert [ref["page"] for ref in compare["references"]] == ["A", "B"]
                    assert len(model.requests) == 2
                    checks.append("installed_panel_real_bridge_two_page_namespaces")
                    # Delay only the fixture capture function, not Chrome APIs.
                    panel.evaluate("""() => {
                      globalThis.originalReadForTest = readCurrentTab;
                      readCurrentTab = () => new Promise(resolve => {globalThis.finishTestCapture=resolve;});
                    }""")
                    panel.locator("#capture").click()
                    expect(panel.locator("#capture")).to_be_disabled()
                    panel.locator("#clear").click()
                    panel.evaluate("async snapshot => { finishTestCapture(snapshot); await Promise.resolve(); await Promise.resolve(); }", first)
                    panel.wait_for_function("!capturePending && page === null")
                    expect(panel.locator("#page-preview")).to_be_hidden()
                    expect(panel.locator("#analysis-receipt")).to_be_hidden()
                    expect(panel.locator("#ask")).to_be_disabled()
                    panel.evaluate("() => { readCurrentTab = originalReadForTest; }")
                    checks.append("clear_invalidates_delayed_capture")
                    panel.evaluate("chrome.storage.session.set({pairingToken:'synthetic-test-token'})")
                    if not panel.locator("#pairing").evaluate("e => e.open"):
                        panel.locator("#pairing summary").click()
                    panel.locator("#disconnect").click()
                    expect(panel.locator("#analysis-status")).to_contain_text("Disconnected")
                    assert panel.evaluate("chrome.storage.session.get('pairingToken')") == {}
                    assert not panel.evaluate("paired")
                    assert not errors, errors
                    checks.append("disconnect_forgets_token_and_result")
            return {"schema": "svenbot.installed-bridge-smoke.v1", "checks": checks,
                    "synthetic_comparison_receipt": compare,
                    "limitations": ["synthetic fixture model, not actual weights",
                                    "test supplies paired session state and capture",
                                    "no real permission prompt or toolbar activeTab gesture"]}
        finally:
            context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, default=Path("dist/installed-bridge-smoke.json"))
    args = parser.parse_args()
    result = run()
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))

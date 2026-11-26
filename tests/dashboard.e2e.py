"""R-SAFE Phase 4 browser tests (optional; needs: pip install playwright && playwright install chromium).
Run from the r-safe folder:  python tests/dashboard.e2e.py
Every result is labelled REAL (real Chromium + the real page code), SIMULATED (hand-made data or a faked browser API),
or NOT-RUN. NOTHING here uses a real webcam or a real person: no test can claim that the live camera works.
"""
import asyncio, functools, http.server, os, shutil, tempfile, threading, sys
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
results = []
def rec(name, ok, kind, info=""):
    results.append((name, ok, kind, info)); print(("PASS " if ok else "FAIL ") + f"[{kind}] {name}" + (f"  ({info})" if info else ""))

def serve(directory):
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)
    class Q(h.func):
        def log_message(self, *a): pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=directory))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"

def variant(remove):
    d = tempfile.mkdtemp(); dst = os.path.join(d, "r-safe")
    shutil.copytree(ROOT, dst, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    for f in remove: os.remove(os.path.join(dst, f))
    return dst

# synthetic "good chest" frame, built in the page from the real normalizePose / analyser / recorder
FEED = """
async (n) => {
  const L = await import('/js/landmarks.js');
  const W = 1280, H = 720;
  const pts = {nose:[.5,.2], left_shoulder:[.6,.4], right_shoulder:[.4,.4], left_hip:[.57,.8], right_hip:[.43,.8]};
  const raw = Array.from({length:33}, () => ({x:.5,y:.5,z:0,visibility:.1}));
  for (const [k,[x,y]] of Object.entries(pts)) raw[L.LANDMARK[k]] = {x,y,z:0,visibility:.95};
  const lms = L.normalizePose(raw, null, W, H);
  const r = rsafe.recorder, a = rsafe.analyzer, ex = rsafe.exam;
  for (let i=0;i<n;i++){ const res={timestamp:1000+i*33,poseDetected:true,landmarks:lms,frameWidth:W,frameHeight:H};
    r.record(res, a.analyse(res, ex), ex); }
  rsafe.refreshReportPanel();
}
"""

async def newpage(b, url, w=1440, h=900, **kw):
    ctx = await b.new_context(viewport={"width": w, "height": h}, **kw)
    pg = await ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.goto(url); await pg.wait_for_timeout(900)
    return pg, errs

async def main():
    srv, base = serve(ROOT)
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"])

        # 1. initialisation
        pg, errs = await newpage(b, base + "/dashboard.html")
        rec("dashboard loads, no uncaught JS errors", not errs, "REAL", "; ".join(errs))
        rec("boot flag set and boot banner hidden", await pg.evaluate("window.__rsafeBoot===true") and await pg.is_hidden("#bootError"), "REAL")
        rec("report modules loaded", await pg.evaluate("rsafe.reportReady"), "REAL")
        rec("report buttons disabled before any data", all([await pg.is_disabled(i) for i in ["#repGenerate", "#repPreview", "#repPdf", "#repPrint"]]), "REAL")

        # 2. exam switching
        ok = True
        for ex, title in [("hand", "Hand PA"), ("skull", "Skull PA"), ("chest", "Chest PA")]:
            await pg.click(f"[data-exam={ex}]"); ok &= (await pg.inner_text("#examTitle")) == title
        rec("Chest / Hand / Skull buttons switch exam", ok, "REAL")
        await pg.focus("[data-exam=chest]"); await pg.keyboard.press("ArrowRight")
        rec("arrow key switches exam", (await pg.inner_text("#examTitle")) == "Hand PA", "REAL")
        await pg.click("[data-exam=chest]")
        n = await pg.locator("#landmarkList li").count(); want = await pg.evaluate("rsafe.exam.tracked.length")
        rec("landmark list matches the exam's tracked landmarks", n == want and n > 0, "REAL", f"{n} rows, exam defines {want}")

        # 3. camera start (fake camera device; model download needs internet)
        await pg.click("#startBtn"); await pg.wait_for_timeout(3500)
        st = await pg.inner_text("#engineStatus")
        rec("Start camera runs the engine (Live, or a clear model error when offline)", st in ("Live", "Error"), "REAL (fake camera device)", f"status={st}; " + (await pg.inner_text('#stageMessage')).replace("\n", " ")[:120])
        if st == "Error":
            rec("after a model error the camera is released and 'Try again' is offered", (await pg.inner_text("#startBtn")) == "Try again" and not await pg.is_disabled("#startBtn"), "REAL")
        await pg.close()

        # 4. camera permission denied (faked browser API)
        pg, errs = await newpage(b, base + "/dashboard.html")
        await pg.evaluate("(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied','NotAllowedError')); })()")
        await pg.click("#startBtn"); await pg.wait_for_timeout(1200)
        msg = await pg.inner_text("#stageMessage")
        rec("permission denied shows a clear error with the fix", "Camera could not start" in msg and "allow" in msg.lower(), "SIMULATED (getUserMedia rejected)", msg.replace("\n", " ")[:110])
        rec("after permission error Start becomes 'Try again'", (await pg.inner_text("#startBtn")) == "Try again", "SIMULATED")
        await pg.close()

        # 5. report flow with hand-made frames
        pg, errs = await newpage(b, base + "/dashboard.html")
        await pg.evaluate(FEED, 20)
        rec("20 frames: Generate still disabled", await pg.is_disabled("#repGenerate"), "SIMULATED (hand-made frames)")
        await pg.evaluate(FEED, 220)
        rec("220 frames: Generate enabled", not await pg.is_disabled("#repGenerate"), "SIMULATED")
        await pg.click("#repGenerate"); await pg.wait_for_timeout(300)
        rec("Generate opens the preview dialog", await pg.evaluate("document.getElementById('reportDialog').open"), "SIMULATED data, REAL UI")
        html = await pg.inner_text("#reportPreview")
        rec("preview contains exam, score, disclaimer", all(t in html for t in ["Chest PA", "not clinically validated", "Posture"]), "SIMULATED data, REAL UI")
        rec("Preview / PDF / Print enabled after generate", not any([await pg.is_disabled(i) for i in ["#repPreview", "#repPdf", "#repPrint"]]), "SIMULATED")
        await pg.click("#rdClose")
        await pg.click("#repPreview"); rec("Preview re-opens the dialog", await pg.evaluate("document.getElementById('reportDialog').open"), "SIMULATED")
        await pg.click("#rdClose")
        calls = await pg.evaluate("(()=>{window.__p=0;window.print=()=>{window.__p++};return 1})()")
        await pg.click("#repPdf"); await pg.click("#repPrint")
        rec("Download PDF and Print both call window.print()", await pg.evaluate("window.__p") == 2, "REAL click, print() stubbed")
        pdf_ok = False
        try:
            await pg.emulate_media(media="print")
            data = await pg.pdf(format="A4", print_background=True); pdf_ok = data[:4] == b"%PDF" and len(data) > 5000
            rec("print media renders a PDF of the report (dashboard hidden)", pdf_ok, "REAL Chromium print rendering", f"{len(data)} bytes")
        except Exception as e:
            rec("print media renders a PDF", False, "REAL", str(e)[:80])
        await pg.emulate_media(media="screen")
        await pg.click("[data-exam=hand]"); await pg.wait_for_timeout(200)
        rec("switching exam clears the report and disables buttons", await pg.is_disabled("#repPreview") and await pg.is_disabled("#repGenerate"), "SIMULATED")
        rec("no page errors during report flow", not errs, "REAL", "; ".join(errs))
        await pg.close()

        # 5b. restart wiring (the live state needs the real model, so the engine calls are stubbed)
        pg, errs = await newpage(b, base + "/dashboard.html")
        await pg.evaluate("""(() => { window.__calls = []; rsafe.engine.stop = () => window.__calls.push('stop'); rsafe.engine.start = () => window.__calls.push('start');
          document.getElementById('restartBtn').hidden = false; document.getElementById('stopBtn').hidden = false; })()""")
        await pg.click("#restartBtn"); await pg.wait_for_timeout(150)
        msg = await pg.inner_text("#stageMessage"); kind = await pg.evaluate("document.getElementById('stageMessage').dataset.kind")
        rec("Restart shows a loading state while the camera is released", "Restarting camera" in msg and kind == "loading", "SIMULATED (engine stubbed)")
        await pg.wait_for_timeout(700)
        rec("Restart calls stop() then start()", await pg.evaluate("window.__calls") == ["stop", "start"], "SIMULATED (engine stubbed)")
        rec("Restart hides Restart/Stop buttons until the engine is live again", await pg.is_hidden("#restartBtn") and await pg.is_hidden("#stopBtn"), "SIMULATED")
        await pg.screenshot(path="/tmp/shot_restart.png")
        await pg.close()

        # 6. responsive
        for w, h, label in [(1440, 900, "desktop"), (390, 844, "mobile")]:
            pg, errs = await newpage(b, base + "/dashboard.html", w, h)
            over = await pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            rec(f"no horizontal overflow ({label} {w}px)", over <= 1, "REAL", f"overflow={over}px")
            btns = await pg.evaluate("[...document.querySelectorAll('.topbar button')].filter(b=>!b.hidden).every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})")
            rec(f"top-bar buttons inside viewport ({label})", btns, "REAL")
            await pg.close()

        # 7. resilience: the Phase 3 bug class
        d = variant(["js/report.js"]); s2, u2 = serve(d)
        pg, errs = await newpage(b, u2 + "/dashboard.html")
        await pg.click("[data-exam=skull]")
        rec("report.js MISSING: exam buttons still work (the original Phase 3 failure)", (await pg.inner_text("#examTitle")) == "Skull PA", "REAL")
        await pg.click("#startBtn"); await pg.wait_for_timeout(600)
        rec("report.js MISSING: Start camera still works", (await pg.inner_text("#engineStatus")) != "Camera off", "REAL")
        rec("report.js MISSING: report feature says it is unavailable, buttons stay disabled", "unavailable" in (await pg.inner_text("#repStatus")) and await pg.is_disabled("#repGenerate"), "REAL")
        await pg.close(); s2.shutdown()

        d = variant(["js/risk.js"]); s3, u3 = serve(d)
        pg, errs = await newpage(b, u3 + "/dashboard.html"); await pg.wait_for_timeout(4200)
        banner = await pg.inner_text("#bootError") if await pg.is_visible("#bootError") else ""
        rec("core file (risk.js) MISSING: a visible message names it", "risk.js" in banner, "REAL", banner.replace("\n", " ")[:110])
        await pg.close(); s3.shutdown()

        pg = await (await b.new_context()).new_page()
        await pg.goto("file://" + os.path.join(ROOT, "dashboard.html")); await pg.wait_for_timeout(500)
        rec("opened via file://: a visible message explains how to run it", "file" in (await pg.inner_text("#bootError")).lower(), "REAL")
        await pg.close()

        # 8. launcher + Phase 1 page + about
        pg, errs = await newpage(b, base + "/index.html"); await pg.wait_for_timeout(800)
        rec("index.html launcher: all files found", "project files found" in await pg.inner_text("#summary"), "REAL", await pg.inner_text("#summary"))
        await pg.goto(base + "/engine-test.html"); rec("engine-test.html (Phase 1 page) loads", "Detection Engine Test" in await pg.title(), "REAL"); await pg.close()
        pg, errs = await newpage(b, base + "/dashboard.html")
        rec("About / Innovation section and judge guide present", await pg.is_visible("#about") and await pg.locator("#judgeGuide li").count() == 7, "REAL")
        await b.close()
    srv.shutdown()
    bad = [r for r in results if not r[1]]
    print(f"\n{len(results)-len(bad)} passed, {len(bad)} failed")
    sys.exit(1 if bad else 0)
asyncio.run(main())

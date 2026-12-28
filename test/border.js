// Checks the border, bar and window order while Jobs works (working.js). On Windows it uses the real Notepad.
// Run: npx electron test/border.js   (JOBS_TEST_SHOW=1 lets the pictures show the border; without it they mustn't)
const { app, BrowserWindow, desktopCapturer, screen } = require("electron");
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const look = require("../working"), bg = require("../bg"), WIN = process.platform === "win32", SHOW = !!process.env.JOBS_TEST_SHOW;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), out = path.join(__dirname, "out"); let bad = 0;
const is = (ok, what, more = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${what} ${more}`); };
async function pic(name) {
  const d = screen.getPrimaryDisplay(), W = Math.round(d.size.width * d.scaleFactor), H = Math.round(d.size.height * d.scaleFactor);
  const t = (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: W, height: H } }))[0].thumbnail; fs.writeFileSync(path.join(out, `${SHOW ? "" : "hidden-"}${name}.png`), t.toPNG());
  if (process.env.JOBS_TEST_LOG && ["full", "app", "app-covered"].includes(name)) console.log(`PIC ${SHOW ? "" : "hidden-"}${name} ${t.resize({ width: 640 }).toJPEG(60).toString("base64")}`);
  const s = t.getSize(), px = t.toBitmap(); return (x, y) => { const i = (Math.round(y) * s.width + Math.round(x)) * 4; return [px[i + 2], px[i + 1], px[i]]; };
}
const purple = ([r, g, b]) => Math.abs(r - 107) < 30 && Math.abs(g - 78) < 30 && b > 215;
const bar = async () => look._now()?.bar.webContents.executeJavaScript('[a.textContent,b.textContent,document.getElementById("stop").hidden].join(" | ")');
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  try {
    fs.mkdirSync(out, { recursive: true });
    const win = new BrowserWindow({ title: "Jobs", x: 60, y: 420, width: 300, height: 200 }); win.loadURL("data:text/html,<title>Jobs</title>Jobs"); await sleep(800);
    const d = screen.getPrimaryDisplay(), W = d.size.width * d.scaleFactor, H = d.size.height * d.scaleFactor, H2 = H / 2;
    look.begin(win, { task: "Put the June invoices in a table", mode: "full" }); await sleep(2500);
    let at = await pic("full"); is(purple(at(1, H / 2)) === SHOW && purple(at(W - 2, H / 2)) === SHOW && purple(at(W / 4, 1)) === SHOW, SHOW ? "whole screen: border shows" : "whole screen: border left out of pictures", at(1, H / 2));
    is(/^Jobs is using your computer \| Press Esc.*false$/.test(await bar()), "bar: working", await bar());
    if (WIN) { const U = require("koffi").load("user32.dll"), G = U.func("bool __stdcall GetWindowDisplayAffinity(intptr h, _Out_ uint32 *a)"), S = U.func("bool __stdcall SetWindowDisplayAffinity(intptr h, uint32 a)"), H = (w) => Number(w.getNativeWindowHandle().readBigUInt64LE()), aff = (w) => { const a = [0]; const ok = G(H(w), a); return `${ok}/${a[0]}`; };
      const { edge, bar: b } = look._now(), bp = b.getBounds(), k = d.scaleFactor; console.log("DIAG os", require("os").release(), "edge", aff(edge), "bar", aff(b), "bar pixel", at((bp.x + 5) * k, (bp.y + 5) * k));
      if (!SHOW) { edge.setContentProtection(true); await sleep(500); at = await pic("again1"); console.log("DIAG set after show", aff(edge), at(1, H2)); console.log("DIAG direct", S(H(edge), 0x11), aff(edge)); await sleep(500); at = await pic("again2"); console.log("DIAG pixel", at(1, H2)); } }
    look.state("needs"); await sleep(700); at = await pic("needs"); is(!purple(at(1, H / 2)), "needs you: no border"); is(/^Jobs needs you.*false$/.test(await bar()), "bar: needs you", await bar());
    look.state("working"); await sleep(500); if (SHOW) { at = await pic("again"); is(purple(at(1, H / 2)), "border comes back"); }
    look.finish("done"); await sleep(600); at = await pic("done"); is(!purple(at(1, H / 2)), "finished: border gone"); is(/^Jobs has finished.*true$/.test(await bar()), "bar: finished, no Stop", await bar());
    await sleep(6200); is(!look._now(), "bar goes by itself");
    look.begin(win, { task: "Rename files", mode: "files" }); await sleep(1200); is(!look._now().edge, "files: no border"); look.finish("stopped"); await sleep(400); is(/^Jobs stopped/.test(await bar()), "bar: stopped"); look.finish("stopped", true); is(!look._now(), "closing Jobs clears it at once");
    if (WIN) {
      is(bg.ok(), "Windows calls load"); spawn("notepad.exe", [], { detached: true }); await sleep(5000);
      const src = (await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } })), n = src.find((s) => /notepad/i.test(s.name)); console.log(src.map((s) => s.name)); const h = bg.hwndOf(n.id), U = require("koffi").load("user32.dll");
      const move = U.func("bool __stdcall MoveWindow(intptr h, int x, int y, int w, int hh, bool r)"), show = U.func("bool __stdcall ShowWindow(intptr h, int c)");
      const on = async (name, want) => { await sleep(700); const f = bg.frame(h), a = await pic(name), e = look._now().edge; const got = purple(a(f.x + 1, f.y + f.h / 2)); is(got === (want && SHOW), `${name}: border ${want && SHOW ? "shows" : "doesn't show"}`, `${JSON.stringify(f)} ${e.isVisible()} ${a(f.x + 1, f.y + f.h / 2)}`); return e; };
      move(h, 420, 120, 460, 380, true); look.begin(win, { task: "Write a shopping list", mode: "app", app: "Notepad", hwnd: h }); await sleep(2000); await on("app", true);
      move(h, 380, 200, 520, 300, true); await on("app-moved", true);
      const cover = new BrowserWindow({ title: "Cover", x: 300, y: 260, width: 300, height: 200, backgroundColor: "#ffffff" }); await on("app-covered", false); cover.destroy(); await on("app-uncovered", true);
      show(h, 6); await sleep(700); is(!look._now().edge.isVisible(), "minimised: border hides"); show(h, 4); await on("app-back", true);
      await bg.type(h, "milk"); await sleep(300); await pic("app-typed");
      show(h, 3); await on("app-biggest", true); look.finish("done"); spawn("taskkill", ["/im", "notepad.exe", "/f"]);
    }
  } catch (e) { bad++; console.log("FAIL", e.stack); }
  console.log(bad ? `${bad} failed` : "all good"); app.exit(bad ? 1 : 0);
});

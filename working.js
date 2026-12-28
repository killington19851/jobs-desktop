// How it looks while Jobs uses the computer (28 Dec 2026, Justin: "should we have similar features to when it works in the
// browser", "Let's build that now"). The same words and colours as the Chrome extension:
//   - a purple border: round the whole screen when Jobs has the mouse, or round just the one app when it works in the background
//     (it follows that window, goes behind whatever covers it, and hides when it's minimised). None for files-only work.
//   - the bar at the top says how it's going: working, needs you, finished, stopped. Stop is always there until it ends.
//   - the Jobs button on the taskbar: moving while it works, yellow and flashing when it needs you
// Every click goes through the border, it can't be focused, and like the bar it's left out of Jobs' own screenshots.
const { BrowserWindow, screen: eScreen } = require("electron");
const path = require("path");
const bg = require("./bg");
const LINE = { working: "#6B4EFF", needs: "#F5C84C", done: "#3DBE7B", stopped: "#9AA0AC" };
const protect = !process.env.JOBS_TEST_SHOW;   // only the border's own test turns this off, to take a picture of it

// show a window without taking the keyboard, and keep it out of Jobs' screenshots so it can't be clicked by mistake. Windows
// forgets that when it's asked before the window is on screen (found 28 Dec: the bar had been in Jobs' pictures), so ask after.
function up(w) { w.showInactive(); if (protect) w.setContentProtection(true); }
let now = null;   // { win, task, mode: full | app | files, app, hwnd, bar, edge, timer, state }
const page = (body, script) => "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><html lang="en"><head><title>Jobs</title></head>${body}${script ? `<script>${script}</script>` : ""}</html>`);

function words(state) {
  const { mode, app, task } = now, what = String(task || "").slice(0, 90);
  if (state === "needs") return ["Jobs needs you", "Answer the question on your screen"];
  if (state === "done") return ["Jobs has finished", what];
  if (state === "stopped") return ["Jobs stopped", what];
  return [mode === "files" ? "Jobs is working with your files" : mode === "app" ? `Jobs is working in ${app}` : "Jobs is using your computer", mode === "full" ? `Press Esc or Stop to end it. ${what}` : `Keep working. ${what}`];
}
function makeBar() {
  const d = eScreen.getPrimaryDisplay().workArea;
  const b = new BrowserWindow({ title: "Jobs", width: 460, height: 52, x: Math.round(d.x + d.width / 2 - 230), y: d.y + 8, frame: false, resizable: false, movable: true, alwaysOnTop: true,
    skipTaskbar: true, focusable: false, transparent: false, backgroundColor: "#15112E", show: false, webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, "bar-preload.js") } });
  b.setAlwaysOnTop(true, "screen-saver", 1);   // over the border
  b.loadURL(page(`<body style="margin:0;font:600 14px system-ui,Segoe UI,sans-serif;color:#fff;background:#15112E;display:flex;align-items:center;gap:12px;padding:0 10px 0 16px;height:52px;box-sizing:border-box;-webkit-app-region:drag;user-select:none">
<span id="dot" style="flex:none;width:10px;height:10px;border-radius:50%"></span><span role="status" style="flex:1;min-width:0"><span id="a" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span><span id="b" style="display:block;font-weight:400;font-size:12px;opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span></span>
<button id="stop" style="flex:none;-webkit-app-region:no-drag;border:0;border-radius:8px;padding:8px 16px;background:#fff;color:#15112E;font:700 14px system-ui,sans-serif;cursor:pointer">Stop</button></body>`,
  `const $=(i)=>document.getElementById(i);$("stop").onclick=()=>window.bar.stop();window.say=(a,b,c,s)=>{$("a").textContent=a;$("b").textContent=b;$("dot").style.background=c;$("stop").hidden=!s}`));
  return b;
}
function makeEdge() {
  const d = eScreen.getPrimaryDisplay().bounds;
  // one line short of the whole screen, so Windows doesn't take it for a full-screen game and hide the taskbar
  const e = new BrowserWindow({ title: "Jobs", x: d.x, y: d.y, width: d.width, height: d.height - 1, enableLargerThanScreen: true, frame: false, transparent: true, hasShadow: false, thickFrame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    focusable: false, skipTaskbar: true, show: false, ...(process.platform === "win32" ? { type: "toolbar" } : {}), webPreferences: { contextIsolation: true, sandbox: true } });
  e.setIgnoreMouseEvents(true);
  e.loadURL(page(`<body style="margin:0;height:100vh;box-sizing:border-box;border:4px solid ${LINE.working};box-shadow:inset 0 0 18px rgba(107,78,255,.6);background:transparent;overflow:hidden"></body>`));
  if (now.mode === "full") e.setAlwaysOnTop(true, "screen-saver");
  return e;
}
// in the background: keep the border on its window
function follow() {
  const r = now, e = r?.edge; if (!e || e.isDestroyed() || !r.edgeReady || r.mode !== "app") return;
  try {
    if (r.state !== "working" || !bg.alive(r.hwnd) || !bg.seen(r.hwnd)) { if (e.isVisible()) e.hide(); return; }
    const f = bg.frame(r.hwnd), key = `${f.x},${f.y},${f.w},${f.h}`;
    if (key !== r.at) { r.at = key; e.setBounds(eScreen.screenToDipRect(null, { x: f.x, y: f.y, width: f.w, height: f.h })); }
    if (!e.isVisible()) up(e);
    bg.above(Number(e.getNativeWindowHandle().readBigUInt64LE()), r.hwnd);
  } catch { try { e.hide(); } catch { /* fine */ } }   // no border is better than one in the wrong place
}
function taskbar(state) {
  const w = now?.win; if (!w || w.isDestroyed()) return;
  try {
    if (state === "working") w.setProgressBar(2, { mode: "indeterminate" }); else if (state === "needs") w.setProgressBar(1, { mode: "paused" }); else w.setProgressBar(-1);
    w.flashFrame(state === "needs" && !w.isFocused());
  } catch { /* fine */ }
}
function paint() {
  const r = now; if (!r) return;
  const [a, b] = words(r.state), on = r.state === "working" || r.state === "needs";
  if (r.barReady && !r.bar.isDestroyed()) r.bar.webContents.executeJavaScript(`say(${JSON.stringify(a)},${JSON.stringify(b)},${JSON.stringify(LINE[r.state])},${on})`).then(() => { if (r.bar.isDestroyed()) return; if (!r.bar.isVisible()) up(r.bar); r.bar.moveTop(); }).catch(() => {});
  if (r.edgeReady && r.mode === "full" && !r.edge.isDestroyed()) { if (r.state === "working") { up(r.edge); if (!r.bar.isDestroyed() && r.bar.isVisible()) r.bar.moveTop(); } else r.edge.hide(); }
  follow(); taskbar(r.state);
}
function drop(r) {
  clearInterval(r.timer); clearTimeout(r.bye);
  for (const w of [r.edge, r.bar]) try { if (w && !w.isDestroyed()) w.destroy(); } catch { /* fine */ }
  if (now === r) now = null;
}
// begin(win, { task, mode, app, hwnd }); called again when Jobs goes from the background to the whole screen
function begin(win, o) {
  if (now) drop(now);
  const r = now = { win, state: "working", at: "", ...o };
  r.bar = makeBar(); r.bar.webContents.once("did-finish-load", () => { r.barReady = true; if (now === r) paint(); });
  if (r.mode !== "files") try {
    r.edge = makeEdge(); r.edge.webContents.once("did-finish-load", () => { r.edgeReady = true; if (now === r) paint(); });
    if (r.mode === "app") r.timer = setInterval(follow, 120);
  } catch { r.edge = null; }   // the border is a nicety: the bar and Stop matter more
  taskbar("working");
}
function state(s) { if (now && !["done", "stopped"].includes(now.state)) { now.state = s; paint(); } }
// how it ended stays on the bar for a few seconds; the border goes at once
function finish(how, quitting) {
  const r = now; if (!r) return;
  if (quitting) { try { r.win.setProgressBar(-1); } catch { /* fine */ } return drop(r); }
  r.state = how; clearInterval(r.timer);
  try { if (r.edge && !r.edge.isDestroyed()) r.edge.destroy(); } catch { /* fine */ }
  r.edgeReady = false; paint();
  r.bye = setTimeout(() => drop(r), 6000);
}
module.exports = { begin, state, finish, _now: () => now };

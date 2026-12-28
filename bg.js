// Jobs using one app in the BACKGROUND on Windows (16 Dec 2026, Justin: "lets build that", after seeing Claude look at the
// Jobs window without taking over the screen). The person keeps using their computer while Jobs works in one window:
//   - pictures come from that window alone, even when other windows cover it (Windows' own window capture)
//   - clicks, typing, single keys and scrolling go to that window as window messages, not through the real mouse and
//     keyboard, so the person's mouse and typing are never touched
//   - steps that can't be sent this way (key combinations like Ctrl+S, dragging, apps that ignore window messages) make
//     computer.js ask the person before it takes over the screen
// Windows only. Everything here acts on one window handle that computer.js has already checked against the person's
// chosen apps and the never-list, and computer.js checks its title again before every step.
let k = null, U = null, D = null;
function load() {
  if (U) return U;
  if (process.platform !== "win32") throw new Error("Background mode is Windows only.");
  k = require("koffi");
  k.struct("XE_RECT", { left: "int32", top: "int32", right: "int32", bottom: "int32" });
  k.struct("XE_POINT", { x: "int32", y: "int32" });
  k.struct("XE_GUITHREADINFO", { cbSize: "uint32", flags: "uint32", hwndActive: "intptr", hwndFocus: "intptr", hwndCapture: "intptr", hwndMenuOwner: "intptr", hwndMoveSize: "intptr", hwndCaret: "intptr", rcCaret: "XE_RECT" });
  const u = k.load("user32.dll"), d = k.load("dwmapi.dll");
  U = {
    IsWindow: u.func("bool __stdcall IsWindow(intptr hWnd)"),
    IsIconic: u.func("bool __stdcall IsIconic(intptr hWnd)"),
    ShowWindow: u.func("bool __stdcall ShowWindow(intptr hWnd, int nCmdShow)"),
    GetWindowRect: u.func("bool __stdcall GetWindowRect(intptr hWnd, _Out_ XE_RECT *r)"),
    ScreenToClient: u.func("bool __stdcall ScreenToClient(intptr hWnd, _Inout_ XE_POINT *p)"),
    ChildWindowFromPointEx: u.func("intptr __stdcall ChildWindowFromPointEx(intptr hWnd, XE_POINT p, uint32 flags)"),
    PostMessageW: u.func("bool __stdcall PostMessageW(intptr hWnd, uint32 msg, uintptr wParam, intptr lParam)"),
    GetWindowThreadProcessId: u.func("uint32 __stdcall GetWindowThreadProcessId(intptr hWnd, _Out_ uint32 *pid)"),
    GetGUIThreadInfo: u.func("bool __stdcall GetGUIThreadInfo(uint32 tid, _Inout_ XE_GUITHREADINFO *gui)"),
    GetWindowTextW: u.func("int __stdcall GetWindowTextW(intptr hWnd, _Out_ uint16 *buf, int max)"),
    GetWindow: u.func("intptr __stdcall GetWindow(intptr hWnd, uint32 cmd)"),
    GetWindowLongW: u.func("int32 __stdcall GetWindowLongW(intptr hWnd, int index)"),
    SetWindowPos: u.func("bool __stdcall SetWindowPos(intptr hWnd, intptr after, int x, int y, int cx, int cy, uint32 flags)"),
    MapVirtualKeyW: u.func("uint32 __stdcall MapVirtualKeyW(uint32 code, uint32 type)"),
  };
  D = { DwmGetWindowAttribute: d.func("int32 __stdcall DwmGetWindowAttribute(intptr hWnd, uint32 attr, _Out_ XE_RECT *r, uint32 size)") };
  return U;
}
// 26 Dec: which program a window belongs to. Titles aren't enough: File Explorer's title is the folder's name.
let P = null;
function program(hwnd) {
  try {
    const U = load();
    if (!P) {
      const u = k.load("user32.dll"), kk = k.load("kernel32.dll");
      P = { GetForegroundWindow: u.func("intptr __stdcall GetForegroundWindow()"), GetClassNameW: u.func("int __stdcall GetClassNameW(intptr hWnd, _Out_ uint16 *buf, int max)"),
        OpenProcess: kk.func("intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)"), CloseHandle: kk.func("bool __stdcall CloseHandle(intptr h)"),
        GetAncestor: u.func("intptr __stdcall GetAncestor(intptr hWnd, uint32 flags)"),
        QueryFullProcessImageNameW: kk.func("bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, _Out_ uint16 *buf, _Inout_ uint32 *size)") };
    }
    const h = hwnd || P.GetForegroundWindow(); if (!h) return null;
    const cb = new Uint16Array(256), cn = P.GetClassNameW(h, cb, 256), cls = String.fromCharCode(...cb.slice(0, Math.max(0, cn)));
    const pid = [0]; U.GetWindowThreadProcessId(h, pid);
    let exe = "", full = ""; const ph = P.OpenProcess(0x1000, false, pid[0]);   // PROCESS_QUERY_LIMITED_INFORMATION
    if (ph) { try { const b = new Uint16Array(1024), n = [1024]; if (P.QueryFullProcessImageNameW(ph, 0, b, n)) { full = String.fromCharCode(...b.slice(0, n[0])); exe = full.split("\\").pop().toLowerCase(); } } finally { P.CloseHandle(ph); } }
    // a box an app puts up (Open, Save As, a question) belongs to its main window: 3 = GA_ROOTOWNER
    const top = P.GetAncestor(h, 3), owner = top && Number(top) !== Number(h) ? title(top) : "";
    return { exe, full, cls, title: title(h), owner };
  } catch { return null; }
}
const ok = () => { try { load(); return true; } catch { return false; } };
// "window:123456:0" (desktopCapturer's id on Windows) → a window handle koffi can pass
const hwndOf = (sourceId) => { const m = /^window:(\d+):/.exec(String(sourceId || "")); return m ? Number(m[1]) || null : null; };   // 27 Dec: a plain number is what koffi takes here. Casting it threw, so background mode never started
function title(h) { const U = load(); const buf = new Uint16Array(256); const n = U.GetWindowTextW(h, buf, 256); return String.fromCharCode(...buf.slice(0, Math.max(0, n))); }
// the window as it shows on screen (without the invisible resize border Windows 10 and 11 add)
function frame(h) {
  const U = load(), r = {};
  if (D.DwmGetWindowAttribute(h, 9, r, 16) !== 0 || r.right <= r.left) U.GetWindowRect(h, r);   // 9 = DWMWA_EXTENDED_FRAME_BOUNDS
  return { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top };
}
function restore(h) { const U = load(); if (U.IsIconic(h)) U.ShowWindow(h, 4); }   // 4 = SW_SHOWNOACTIVATE: back on screen, not in front
// 28 Dec: for the border round the app (working.js). Is the window really on screen (not minimised, not on another desktop)?
function seen(h) { const U = load(), r = {}; return !U.IsIconic(h) && !(D.DwmGetWindowAttribute(h, 14, r, 4) === 0 && r.left); }   // 14 = DWMWA_CLOAKED
// put the border just in front of its window, so anything that covers the window covers the border too
function above(edge, h) {
  const U = load(), prev = Number(U.GetWindow(h, 3)); if (prev === edge) return;   // 3 = GW_HWNDPREV: the window just in front
  const top = (w) => !!(U.GetWindowLongW(w, -20) & 8);   // WS_EX_TOPMOST
  U.SetWindowPos(edge, top(h) ? -1 : !prev || top(prev) ? 0 : prev, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 | 0x0200);   // no size, no move, no activate, leave its owner
}
// the deepest visible child control under a screen point, and the point in its own coordinates
function target(top, sx, sy) {
  const U = load(); let h = top;
  for (let i = 0; i < 12; i++) {
    const p = { x: sx, y: sy }; U.ScreenToClient(h, p);
    const c = U.ChildWindowFromPointEx(h, p, 1 | 2 | 4);   // skip invisible, disabled and transparent
    if (!c || Number(c) === Number(h)) break;
    h = c;
  }
  const p = { x: sx, y: sy }; U.ScreenToClient(h, p);
  return { h, x: p.x, y: p.y };
}
const lp = (x, y) => ((y & 0xffff) << 16) | (x & 0xffff);
const post = (h, msg, w, l) => { load().PostMessageW(h, msg, w, l); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function click(top, sx, sy, kind) {
  const t = target(top, sx, sy), l = lp(t.x, t.y);
  post(t.h, 0x0200, 0, l);   // WM_MOUSEMOVE
  if (kind === "right") { post(t.h, 0x0204, 2, l); await sleep(30); post(t.h, 0x0205, 0, l); return t; }
  if (kind === "middle") { post(t.h, 0x0207, 0x10, l); await sleep(30); post(t.h, 0x0208, 0, l); return t; }
  post(t.h, 0x0201, 1, l); await sleep(30); post(t.h, 0x0202, 0, l);   // WM_LBUTTONDOWN / UP
  if (kind === "double" || kind === "triple") { await sleep(40); post(t.h, 0x0203, 1, l); await sleep(30); post(t.h, 0x0202, 0, l); }   // WM_LBUTTONDBLCLK
  if (kind === "triple") { await sleep(40); post(t.h, 0x0201, 1, l); await sleep(30); post(t.h, 0x0202, 0, l); await sleep(40); selectAll(top, true, t.h); }
  return t;
}
function move(top, sx, sy) { const t = target(top, sx, sy); post(t.h, 0x0200, 0, lp(t.x, t.y)); }
function scroll(top, sx, sy, dir, clicks) {
  const t = target(top, sx, sy), n = Math.max(1, Math.min(30, clicks)), delta = (dir === "up" || dir === "left" ? 120 : -120) * n;
  post(t.h, dir === "left" || dir === "right" ? 0x020e : 0x020a, ((delta & 0xffff) << 16) >>> 0, lp(sx, sy));   // WM_MOUSEHWHEEL / WM_MOUSEWHEEL take screen points
}
// where typing goes: the control that has the keyboard in that app (it keeps it while the app is in the background)
function focusOf(top, fallback) {
  const U = load(), pid = [0], tid = U.GetWindowThreadProcessId(top, pid);
  const g = { cbSize: k.sizeof("XE_GUITHREADINFO"), flags: 0, hwndActive: 0, hwndFocus: 0, hwndCapture: 0, hwndMenuOwner: 0, hwndMoveSize: 0, hwndCaret: 0, rcCaret: { left: 0, top: 0, right: 0, bottom: 0 } };
  return U.GetGUIThreadInfo(tid, g) && g.hwndFocus ? g.hwndFocus : (fallback || top);
}
async function type(top, text, fallback) {
  const h = focusOf(top, fallback);
  for (const ch of String(text)) {
    if (ch === "\n") { key(top, "return", fallback); await sleep(8); continue; }
    for (let i = 0; i < ch.length; i++) post(h, 0x0102, ch.charCodeAt(i), 1);   // WM_CHAR, one UTF-16 unit at a time
    await sleep(4);
  }
}
const VK = { return: 0x0d, enter: 0x0d, kp_enter: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, delete: 0x2e, del: 0x2e, space: 0x20, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, page_up: 0x21, prior: 0x21, page_down: 0x22, next: 0x22, insert: 0x2d };
// one key, no Ctrl, Alt, Shift or Windows key with it (those need the real keyboard); null if it can't be sent this way
function vkOf(name) {
  const n = String(name || "").trim().toLowerCase();
  if (n.includes("+")) return null;
  if (VK[n] !== undefined) return VK[n];
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(n)) return 0x6f + Number(n.slice(1));
  return null;
}
// everything in the text box that has the keyboard, selected the way Ctrl+A would. Only real Windows text boxes (Edit and
// RichEdit); false for anything else. "one": only a one-line box, such as "File name" in a Save window.
function selectAll(top, one, fallback) {
  try {
    const U = load(), h = focusOf(top, fallback), cb = new Uint16Array(64), c = k.load("user32.dll").func("int __stdcall GetClassNameW(intptr hWnd, _Out_ uint16 *buf, int max)");
    const n = c(h, cb, 64), cls = String.fromCharCode(...cb.slice(0, Math.max(0, n)));
    if (!/^(edit|rich_?edit.*)$/i.test(cls) || (one && (!/^edit$/i.test(cls) || U.GetWindowLongW(h, -16) & 4))) return false;   // 4 = ES_MULTILINE
    post(h, 0x00b1, 0, -1); return true;   // EM_SETSEL, start to end
  } catch { return false; }
}
const front = () => { try { load(); return k.load("user32.dll").func("intptr __stdcall GetForegroundWindow()")(); } catch { return 0; } };
function key(top, name, fallback) {
  const vk = vkOf(name); if (vk === null) return false;
  const U = load(), h = focusOf(top, fallback), sc = U.MapVirtualKeyW(vk, 0) & 0xff;
  post(h, 0x0100, vk, 1 | (sc << 16));   // WM_KEYDOWN
  // 28 Dec (the shopping list test: a blank line after every item): no WM_CHAR here. The app makes its own from the key press,
  // so sending one as well pressed Enter, Tab, Space and Backspace twice.
  post(h, 0x0101, vk, 1 | (sc << 16) | (1 << 30) | (1 << 31));   // WM_KEYUP
  return true;
}

module.exports = { ok, program, hwndOf, alive: (h) => !!h && load().IsWindow(h), title, frame, seen, above, restore, click, move, scroll, type, key, selectAll, front, vkOf };

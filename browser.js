// Jobs' browser on this computer (13 Dec 2026, Justin: "people are going to be using this from their desktop").
// On the website and phone, Jobs works in a browser in the cloud. In the desktop app it works in a real browser window on the
// customer's own computer instead: it keeps their sign-ins (in its own profile, separate from the Jobs window), costs nothing
// to run, and websites see their own connection, so fewer "are you a robot?" checks.
//
// The server (xe-browse) still decides every step and keeps every rule (never passwords or card numbers, never a pay button,
// a Yes before anything is sent). This file only carries out the plain commands it is given, in this one window:
//   navigate, wait, fill, select, check, uncheck, click, press, scroll, get (locator / attr / text / markdown), screenshot, close
// and answers with what the page says, in the same shape as the cloud browser, so the server treats both the same way.
// Its own checks, whatever the server says: public http(s) pages only, a short list of plain keys, and nothing outside the window.
// The window has no access to the Jobs window, to files or to the app (no preload, sandboxed, its own session).
// 13 Dec (Justin: "get that floating window to snap inside the workspace area"): the page lives in one WebContentsView that
// sits inside the Jobs window, over the panel on the right (the Jobs page says where, "dock"), or in a window of its own
// ("pop out"). Moving between the two keeps the page as it is.
const { BaseWindow, WebContentsView, screen: eScreen, shell } = require("electron");

let hidden = true;   // the page was out of sight at the last placing
let dockSeen = false, settle = 0;   // settle: when a resize has finished laying the page out again   // the Jobs page knows how to hold it (website from 13 Dec); until it says so, it's a window of its own
let lastUrl = "";   // the last real page, so "Show it" on a fresh browser opens it again instead of a blank one
let view = null, main = null, floating = null, mode = "dock", rect = null, closedByUser = false, onClosed = null, onMode = null;
const PART = "persist:jobs-browser";
const KEYS = { Enter: "Enter", Tab: "Tab", Escape: "Escape", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", PageUp: "PageUp", PageDown: "PageDown", Space: "Space", Backspace: "Backspace" };
const WORLD = 1207;   // our own isolated world: the page's scripts can't see or change what runs here

function okUrl(raw) {
  let u; try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || h.startsWith("[")) return null;
  if (u.username || u.password) return null;
  return u.href;
}

function ensure(m) {
  if (m && !m.isDestroyed()) main = m;
  if (view && !view.webContents.isDestroyed()) return view;
  closedByUser = false;
  view = new WebContentsView({ webPreferences: { partition: PART, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: true } });
  view.setBackgroundColor("#ffffff");
  const wc = view.webContents;
  // pop-ups open in the same view; downloads, other apps and odd addresses don't happen at all
  wc.setWindowOpenHandler(({ url }) => { if (okUrl(url)) wc.loadURL(url); return { action: "deny" }; });
  wc.on("will-navigate", (e, url) => { if (!okUrl(url) && !/^about:blank/.test(url)) e.preventDefault(); });
  wc.session.on("will-download", (e) => e.preventDefault());
  wc.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));   // no camera, microphone, location or notifications
  const seen = (_e, url) => { if (/^https?:/.test(url)) lastUrl = url; };
  wc.on("did-navigate", seen); wc.on("did-navigate-in-page", seen);
  wc.on("dom-ready", () => void eyes()); wc.on("did-finish-load", () => void eyes());
  wc.on("page-title-updated", (_e, t) => { try { floating?.setTitle(`Jobs' browser: ${t}`.slice(0, 120)); } catch { /* closing */ } });
  hidden = true; place();
  return view;
}
// put the view where it belongs: in its own window, over the panel, or out of sight (still laid out, so Jobs can work)
function place() {
  if (!view) return;
  // 14 Dec (Justin: "when i close and restart jobs the browser window opens up"): a window of its own only when they pop it
  // out. Until the Jobs page has said where the panel is, the page waits out of sight; the panel shows it once it opens.
  if (mode === "float") {
    if (!floating || floating.isDestroyed()) {
      const area = eScreen.getDisplayMatching(main && !main.isDestroyed() ? main.getBounds() : eScreen.getPrimaryDisplay().bounds).workArea;
      const w = Math.min(1280, Math.round(area.width * 0.55)), h = Math.round(area.height * 0.92);
      floating = new BaseWindow({ width: w, height: h, x: area.x + area.width - w - 8, y: area.y + Math.round(area.height * 0.04), title: "Jobs' browser", backgroundColor: "#ffffff" });
      floating.removeMenu?.();
      floating.on("resize", () => { const b = floating.getContentBounds(); view?.setBounds({ x: 0, y: 0, width: b.width, height: b.height }); });
      floating.on("closed", () => { floating = null; if (mode === "float") { mode = "dock"; place(); onMode?.(mode); } });   // closing the window puts it back in the panel
    }
    hidden = true;   // so it's drawn afresh when it comes back to the panel
    try { main?.contentView.removeChildView(view); } catch { /* not there */ }
    floating.contentView.addChildView(view);
    const b = floating.getContentBounds(); view.setBounds({ x: 0, y: 0, width: b.width, height: b.height }); view.setVisible(true);
    return;
  }
  if (floating && !floating.isDestroyed()) { try { floating.contentView.removeChildView(view); } catch { /* fine */ } const f = floating; floating = null; f.destroy(); }
  if (!main || main.isDestroyed()) return;
  if (!main.contentView.children.includes(view)) main.contentView.addChildView(view);
  const z = main.webContents.getZoomFactor() || 1, cb = main.getContentBounds();
  const r = rect || { x: Math.round(cb.width * 0.55), y: 90, width: Math.round(cb.width * 0.45), height: Math.max(300, cb.height - 120) };
  settle = Date.now() + 350;
  view.setBounds({ x: Math.round(r.x * (rect ? z : 1)), y: Math.round(r.y * (rect ? z : 1)), width: Math.max(1, Math.round(r.width * (rect ? z : 1))), height: Math.max(1, Math.round(r.height * (rect ? z : 1))) });
  // out of sight = far off the window (13 Dec: on Windows setVisible(false) alone left the page on screen)
  if (!rect) { const b = view.getBounds(); view.setBounds({ x: -30000, y: 0, width: Math.max(b.width, 400), height: Math.max(b.height, 300) }); }
  // 26 Dec (Justin's PC: after a reload the panel stayed white until Jobs opened another page): out of sight, Windows throws the
  // page's picture away, and moving it back alone doesn't draw it again. So when it comes back into sight, hide, show and redraw.
  const away = !rect || rect.x < -1000, back = hidden && !away; hidden = away;
  if (back) view.setVisible(false);
  view.setVisible(!!rect);
  if (back) for (const ms of [0, 250]) setTimeout(() => { try { if (view && !hidden) view.webContents.invalidate(); } catch { /* closing */ } }, ms);
}

// ---- runs inside the page, in our own world. Gives things a ref (e1, e2...) and describes the page in words. ----
const PAGE = String.raw`(() => {
  if (window.__xe) return window.__xe;
  let n = 0; const refs = new Map(), back = new WeakMap();
  const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0"; };
  const refOf = (el) => { let r = back.get(el); if (!r) { r = "e" + (++n); back.set(el, r); refs.set(r, new WeakRef(el)); } return r; };
  const get = (r) => { const el = refs.get(String(r))?.deref(); return el && el.isConnected ? el : null; };
  const txt = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const labelOf = (el) => {
    const a = el.getAttribute("aria-label"); if (a) return txt(a);
    const lb = el.getAttribute("aria-labelledby"); if (lb) { const t = lb.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" "); if (txt(t)) return txt(t); }
    if (el.labels && el.labels.length) return txt([...el.labels].map((l) => l.innerText).join(" "));
    const p = el.closest("label"); if (p) return txt(p.innerText);
    return txt(el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) ? el.getAttribute("name") : "") || el.innerText || el.value || "");
  };
  const roleOf = (el) => {
    const r = el.getAttribute("role"); if (r) return r.toLowerCase();
    const t = el.tagName, ty = (el.getAttribute("type") || "").toLowerCase();
    if (t === "A" && el.hasAttribute("href")) return "link";
    if (t === "BUTTON" || (t === "INPUT" && ["submit", "button", "reset", "image"].includes(ty))) return "button";
    if (t === "INPUT" && ty === "checkbox") return "checkbox";
    if (t === "INPUT" && ty === "radio") return "radio";
    if (t === "SELECT") return "combobox";
    if (t === "TEXTAREA" || t === "INPUT") return "textbox";
    if (/^H[1-6]$/.test(t)) return "heading";
    if (t === "SUMMARY") return "button";
    if (el.isContentEditable) return "textbox";
    return "";
  };
  const ACT = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=combobox],[contenteditable=true]";
  const snapshot = () => {
    const out = []; const seen = new Set();
    const walk = (node, depth) => {
      if (out.join("\n").length > 16000) return;
      for (const el of node.children) {
        if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "svg", "HEAD"].includes(el.tagName)) continue;
        if (el.getAttribute("aria-hidden") === "true") continue;
        let s; try { s = getComputedStyle(el); } catch { continue; }
        if (s.display === "none" || s.visibility === "hidden") continue;
        const pad = "  ".repeat(Math.min(depth, 6));
        if (el.matches(ACT) && vis(el)) {
          const role = roleOf(el) || "button", ref = refOf(el); seen.add(el);
          let line = pad + "- " + role + ' "' + labelOf(el).slice(0, 100) + '" [ref=' + ref + "]";
          if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
            const ty = (el.getAttribute("type") || "text").toLowerCase();
            if (["checkbox", "radio"].includes(ty)) line += el.checked ? " checked" : " unchecked";
            else if (ty === "password" || el.dataset.xePw) line += " (password box)";
            else { if (ty !== "text" && ty !== "submit" && ty !== "button") line += " type=" + ty; if (el.value) line += ' value="' + String(el.value).slice(0, 80) + '"'; }
            if (el.required) line += " required";
          } else if (el.tagName === "SELECT") {
            line += ' value="' + txt(el.selectedOptions[0]?.text || "") + '" options: ' + [...el.options].slice(0, 30).map((o) => txt(o.text)).filter(Boolean).join(" | ");
          } else if (el.tagName === "A") { const h = el.getAttribute("href") || ""; if (/^https?:|^\//.test(h)) line += " -> " + h.slice(0, 120); }
          if (el.disabled || el.getAttribute("aria-disabled") === "true") line += " disabled";
          out.push(line);
          if (el.tagName === "A" || el.tagName === "BUTTON") continue;
        } else if (/^H[1-6]$/.test(el.tagName) && vis(el)) { const t = txt(el.innerText); if (t) out.push(pad + "- heading " + el.tagName[1] + ' "' + t.slice(0, 150) + '"'); continue; }
        else if (el.tagName === "IMG" && el.alt && vis(el)) { out.push(pad + '- img "' + txt(el.alt).slice(0, 100) + '"'); continue; }
        else if (el.tagName === "IFRAME") { out.push(pad + "- (an embedded frame I can't see into)"); continue; }
        // plain words that sit directly in this element
        const own = txt([...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(" "));
        if (own && own.length > 1 && vis(el)) out.push(pad + "- text: " + own.slice(0, 300));
        walk(el, depth + 1);
      }
    };
    if (document.body) walk(document.body, 0);
    return out.join("\n");
  };
  const markdown = () => {
    const root = document.querySelector("main,[role=main],article") || document.body; if (!root) return "";
    const clone = root.cloneNode(true);
    clone.querySelectorAll("script,style,noscript,svg,nav,footer").forEach((x) => x.remove());
    clone.querySelectorAll("a[href]").forEach((a) => { const t = txt(a.innerText); if (t) a.replaceWith("[" + t + "](" + a.href + ")"); });
    clone.querySelectorAll("h1,h2,h3").forEach((h) => h.prepend("#".repeat(Number(h.tagName[1])) + " "));
    const box = document.createElement("div"); box.style.cssText = "position:fixed;left:-99999px;top:0;width:900px"; box.appendChild(clone); document.documentElement.appendChild(box);
    const t = box.innerText; box.remove(); return String(t || root.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
  };
  const center = (el) => { el.scrollIntoView({ block: "center", inline: "center" }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height }; };
  const setVal = (el, v) => {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  window.__xe = {
    snapshot, markdown, get, refOf, labelOf, roleOf, center, setVal,
    info: (r, attrs) => { const el = get(r); if (!el) return null; const o = { role: roleOf(el) || "generic", name: labelOf(el).slice(0, 150), text: txt(el.innerText || "").slice(0, 300), attr: {} }; const secret = el.type === "password" || !!el.dataset?.xePw; for (const a of attrs) o.attr[a] = a === "value" ? (secret ? "" : String(el.value ?? el.getAttribute("value") ?? "")) : String(el.getAttribute(a) ?? ""); return o; },
    focusClear: (r) => { const el = get(r); if (!el) return false; el.scrollIntoView({ block: "center" }); el.focus(); if (el.isContentEditable) { const s = getSelection(), rg = document.createRange(); rg.selectNodeContents(el); s.removeAllRanges(); s.addRange(rg); } else if (el.select) { setVal(el, ""); el.focus(); } return true; },
    changed: (r) => { const el = get(r); if (el) { el.dispatchEvent(new Event("change", { bubbles: true })); } return !!el; },
    select: (r, v) => { const el = get(r); if (!el || el.tagName !== "SELECT") return "not a list"; const want = txt(v).toLowerCase(); const o = [...el.options].find((x) => txt(x.text).toLowerCase() === want || x.value.toLowerCase() === want) || [...el.options].find((x) => txt(x.text).toLowerCase().includes(want)); if (!o) return "no such option"; setVal(el, o.value); return ""; },
    checked: (r) => { const el = get(r); return el ? !!(el.checked ?? el.getAttribute("aria-checked") === "true") : null; },
  };
  return window.__xe;
})()`;

// 13 Dec (Justin: "can we add a password view toggle here. I don't know if I typed my password correctly"): an eye button on
// every password box in Jobs' browser, for the customer. It runs in our own world (the page can't press it or read it), and
// every box it shows is hidden again before Jobs takes any step (hidePw in run), so Jobs never sees a password.
const EYE = String.raw`(() => {
  if (window.__xeEye) return;
  window.__xeEye = true;
  const marks = new Map(), hosts = new WeakSet();   // the box -> its button; our own buttons
  const EYE_ON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7c1.8 0 3.4-.5 4.8-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  const place = (el, host) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    const on = r.width > 30 && r.height > 12 && s.visibility !== "hidden" && s.display !== "none" && el.isConnected;
    host.style.display = on ? "block" : "none"; if (!on) return;
    const size = Math.min(30, Math.max(22, r.height - 6));
    host.style.left = (r.right + scrollX - size - 6) + "px"; host.style.top = (r.top + scrollY + (r.height - size) / 2) + "px";
    host.style.width = host.style.height = size + "px";
  };
  const add = (el) => {
    if (marks.has(el)) return;
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;z-index:2147483647;margin:0;padding:0;border:0;background:none";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = '<style>button{all:unset;box-sizing:border-box;width:100%;height:100%;display:grid;place-items:center;cursor:pointer;color:#555;border-radius:6px;background:rgba(255,255,255,.85)}button:hover{color:#111;background:#eee}button:focus-visible{outline:2px solid #2563eb}</style><button type="button" aria-label="Show password" title="Show password"></button>';
    const b = root.querySelector("button"); b.innerHTML = EYE_ON;
    b.addEventListener("mousedown", (e) => e.preventDefault());   // keep the cursor in the box
    b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const show = el.type === "password";
      el.type = show ? "text" : "password"; el.dataset.xePw = "1";
      b.innerHTML = show ? EYE_OFF : EYE_ON; b.setAttribute("aria-label", show ? "Hide password" : "Show password"); b.title = show ? "Hide password" : "Show password";
      el.focus();
    });
    hosts.add(host); document.documentElement.appendChild(host); marks.set(el, { host, b }); place(el, host);
  };
  const scan = () => {
    document.querySelectorAll('input[type="password"], input[data-xe-pw]').forEach(add);
    for (const [el, m] of marks) { if (!el.isConnected) { m.host.remove(); marks.delete(el); } else place(el, m.host); }
  };
  window.__xeHidePw = () => { let n = 0; for (const [el, m] of marks) if (el.type !== "password") { el.type = "password"; m.b.innerHTML = EYE_ON; m.b.setAttribute("aria-label", "Show password"); m.b.title = "Show password"; n++; } return n; };
  // 14 Dec (Justin, Messenger): some sites (Facebook) only scramble and send the password properly while the box is a password
  // box; shown as text, Facebook's scrambled copy was left in the box and the log-in failed. So a shown password is hidden
  // again just before anything is sent: a form submitting, Enter, or a click on a button or link. Runs before the page's own
  // handlers (capture), and never reads the password.
  const beforeSend = (e) => {
    if (e.type === "keydown" && e.key !== "Enter") return;
    if (e.type === "click" && !(e.target && e.target.closest && e.target.closest('button, input[type="submit"], input[type="button"], [role="button"], a'))) return;
    window.__xeHidePw();
  };
  for (const t of ["submit", "keydown", "click"]) window.addEventListener(t, beforeSend, true);
  scan();
  // only new boxes or a box's type changing; our own buttons moving don't count (that would go round in circles)
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; scan(); }); };
  new MutationObserver((list) => { if (list.some((m) => !hosts.has(m.target) && ![...m.addedNodes].every((n) => hosts.has(n)))) later(); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["type"] });
  addEventListener("scroll", scan, true); addEventListener("resize", scan); setInterval(scan, 700);
})()`;
async function eyes() { try { await view?.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: EYE }]); } catch { /* the page moved on */ } }

const inPage = async (code) => {
  const wc = view.webContents;
  return await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${PAGE};\n${code}` }], true);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function loaded(ms) {
  const wc = view.webContents, end = Date.now() + ms;
  while (Date.now() < end && wc.isLoading()) await sleep(150);
  await sleep(300);
}
async function clickAt(x, y) {
  const wc = view.webContents;
  wc.sendInputEvent({ type: "mouseMove", x, y });
  wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  await sleep(40);
  wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
}

// one command, as the server sends it; returns { ok, value?, data?, error? }
async function one(c) {
  const wc = view.webContents, T = JSON.stringify(String(c.target || ""));
  switch (c.command) {
    case "navigate": { const u = okUrl(c.url); if (!u) return { ok: false, error: { message: "Not a public web address." } }; wc.loadURL(u).catch(() => {}); await sleep(400); return { ok: true }; }
    case "wait": if (c.load) await loaded(Math.min(Number(c.timeout) || 15000, 20000)); else await sleep(Math.min(Math.max(Number(c.ms) || 500, 100), 6000)); return { ok: true };
    case "fill": {
      const v = String(c.value ?? "");
      if (!(await inPage(`window.__xe.focusClear(${T})`))) return { ok: false, error: { message: "That isn't on the page any more." } };
      if (v) wc.insertText(v);
      await inPage(`window.__xe.changed(${T})`);
      return { ok: true };
    }
    case "select": { const why = await inPage(`window.__xe.select(${T}, ${JSON.stringify(String(c.values ?? ""))})`); return why ? { ok: false, error: { message: `Couldn't choose that: ${why}.` } } : { ok: true }; }
    case "check": case "uncheck": {
      await sleep(Math.max(0, settle - Date.now()));
      const now = await inPage(`window.__xe.checked(${T})`);
      if (now === null) return { ok: false, error: { message: "That isn't on the page any more." } };
      const want = c.command === "check";
      if (now !== want) {
        const p = await inPage(`window.__xe.center(window.__xe.get(${T}))`); await sleep(120); await clickAt(p.x, p.y); await sleep(150);
        if ((await inPage(`window.__xe.checked(${T})`)) !== want) await inPage(`window.__xe.get(${T}).click()`);   // some pages cover the box with a picture
        if ((await inPage(`window.__xe.checked(${T})`)) !== want) return { ok: false, error: { message: "That box wouldn't change." } };
      }
      return { ok: true };
    }
    case "click": {
      await sleep(Math.max(0, settle - Date.now()));   // the panel just changed size: let the page lay itself out first
      const p = await inPage(`(() => { const el = window.__xe.get(${T}); return el ? window.__xe.center(el) : null; })()`);
      if (!p) return { ok: false, error: { message: "That isn't on the page any more." } };
      await sleep(120); await clickAt(p.x, p.y); await sleep(500); await loaded(8000);
      return { ok: true };
    }
    case "press": {
      const k = KEYS[String(c.key || "")]; if (!k) return { ok: false, error: { message: "Only plain keys." } };
      wc.sendInputEvent({ type: "keyDown", keyCode: k }); if (k === "Enter" || k === "Space") wc.sendInputEvent({ type: "char", keyCode: k === "Enter" ? "\r" : " " }); wc.sendInputEvent({ type: "keyUp", keyCode: k });
      await sleep(400); await loaded(8000); return { ok: true };
    }
    case "scroll": await inPage(`window.scrollBy(0, ${c.direction === "up" ? -1 : 1} * ${Math.min(Number(c.amount) || 700, 2000)})`); await sleep(250); return { ok: true };
    case "get": {
      if (c.what === "markdown") return { ok: true, value: String(await inPage(`window.__xe.markdown()`) || "").slice(0, 30000) };
      const i = await inPage(`window.__xe.info(${T}, ${JSON.stringify(c.attribute ? [String(c.attribute)] : [])})`);
      if (!i) return { ok: false, error: { message: "Not on the page." } };
      if (c.what === "locator") return { ok: true, value: [{ target: { role: i.role, name: i.name } }] };
      if (c.what === "attr") return { ok: true, value: i.attr[String(c.attribute)] ?? "" };
      if (c.what === "text") return { ok: true, value: i.text };
      return { ok: false, error: { message: "Unknown." } };
    }
    case "screenshot": { const img = await wc.capturePage(); const s = img.getSize(); const small = s.width > 1280 ? img.resize({ width: 1280 }) : img; return { ok: true, data: small.toJPEG(Math.min(Math.max(Number(c.quality) || 70, 30), 90)).toString("base64") }; }
    default: return { ok: false, error: { message: "Unknown command." } };
  }
}

// a batch of commands from the server; stops at the first that fails, like the cloud browser
async function run(m, req) {
  const cmds = (Array.isArray(req?.commands) ? req.commands : [req?.commands]).filter(Boolean).slice(0, 40);
  if (cmds.some((c) => c.command === "close")) { close(); return { results: [{ ok: true }] }; }
  if (!view || view.webContents.isDestroyed()) {
    if (closedByUser && !cmds.some((c) => c.command === "navigate")) return { state: "failed", stopped: { message: "They closed Jobs' browser." }, results: [{ ok: false, error: { message: "They closed Jobs' browser." } }] };
    ensure(m);
  }
  // a shown password goes back to dots before Jobs looks (not on a blank new browser: there's nothing to hide, and it would wait)
  if (/^https?:|^file:/.test(view.webContents.getURL())) { try { await Promise.race([inPage(`window.__xeHidePw ? window.__xeHidePw() : 0`), sleep(1500)]); } catch { /* no page yet */ } }
  const results = []; let state = "done";
  for (const c of cmds) {
    let r; try { r = await one(c); } catch (e) { r = { ok: false, error: { message: String(e?.message || e).slice(0, 160) } }; }
    results.push(r); if (!r.ok) { state = "failed"; break; }
  }
  const wc = view.webContents, out = { state, results, page: { title: wc.getTitle(), url: wc.getURL() } };
  if (req?.observe) { try { out.observe = { snapshot: String(await inPage(`window.__xe.snapshot()`) || "") }; } catch { out.observe = { snapshot: "" }; } }
  return out;
}

// the customer opens a page themselves from the Browser tab, or brings it into view
function show(m, url) {
  const u = url ? okUrl(url) : null;
  ensure(m);
  // 14 Dec (Justin: "clicking show it makes the page go white"): a browser that was closed comes back empty; open the last page
  const go = u || (!/^https?:/.test(view.webContents.getURL()) ? okUrl(lastUrl) : null);
  if (go) view.webContents.loadURL(go).catch(() => {});
  if (mode === "float") { floating?.show(); floating?.focus(); }
  return true;
}
// the Jobs page says where the panel is (CSS pixels in the Jobs window), or null when the panel is hidden or covered
function dock(m, r) {
  if (m && !m.isDestroyed()) main = m;
  dockSeen = true;
  rect = r && [r.x, r.y, r.width, r.height].every((n) => Number.isFinite(n)) && r.width > 40 && r.height > 40 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  if (view && mode === "dock") place();
  return true;
}
function setMode(m, want) { if (m && !m.isDestroyed()) main = m; mode = want === "float" ? "float" : "dock"; if (view) place(); onMode?.(mode); return mode; }
function state() { const ok = !!(view && !view.webContents.isDestroyed()); return { open: ok, mode, url: ok ? view.webContents.getURL() : "", title: ok ? view.webContents.getTitle() : "" }; }
function close() {
  const v = view; view = null;
  try { main?.contentView.removeChildView(v); } catch { /* fine */ }
  if (floating && !floating.isDestroyed()) { const f = floating; floating = null; try { f.destroy(); } catch { /* fine */ } }
  try { v?.webContents.close(); } catch { /* gone */ }
  if (mode === "float") { mode = "dock"; try { onMode?.(mode); } catch { /* fine */ } }   // closed is closed: the panel stops saying "in its own window"
  if (v) { closedByUser = true; try { onClosed?.(); } catch { /* fine */ } }
  return true;
}
function forget() { const { session } = require("electron"); close(); return session.fromPartition(PART).clearStorageData().then(() => true).catch(() => false); }
function onClose(cb) { onClosed = cb; }
function onModeChange(cb) { onMode = cb; }

module.exports = { run, show, dock, setMode, state, close, forget, onClose, onModeChange, okUrl, _shell: shell };

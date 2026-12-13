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

let dockSeen = false, settle = 0;   // settle: when a resize has finished laying the page out again   // the Jobs page knows how to hold it (website from 13 Dec); until it says so, it's a window of its own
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
  wc.on("page-title-updated", (_e, t) => { try { floating?.setTitle(`Jobs' browser: ${t}`.slice(0, 120)); } catch { /* closing */ } });
  place();
  return view;
}
// put the view where it belongs: in its own window, over the panel, or out of sight (still laid out, so Jobs can work)
function place() {
  if (!view) return;
  if (mode === "float" || !dockSeen) {
    if (!floating || floating.isDestroyed()) {
      const area = eScreen.getDisplayMatching(main && !main.isDestroyed() ? main.getBounds() : eScreen.getPrimaryDisplay().bounds).workArea;
      const w = Math.min(1280, Math.round(area.width * 0.55)), h = Math.round(area.height * 0.92);
      floating = new BaseWindow({ width: w, height: h, x: area.x + area.width - w - 8, y: area.y + Math.round(area.height * 0.04), title: "Jobs' browser", backgroundColor: "#ffffff" });
      floating.removeMenu?.();
      floating.on("resize", () => { const b = floating.getContentBounds(); view?.setBounds({ x: 0, y: 0, width: b.width, height: b.height }); });
      floating.on("closed", () => { floating = null; if (!dockSeen) { close(); return; } if (mode === "float") { mode = "dock"; place(); onMode?.(mode); } });   // closing the window puts it back in the panel
    }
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
  view.setVisible(!!rect);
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
            else if (ty === "password") line += " (password box)";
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
    info: (r, attrs) => { const el = get(r); if (!el) return null; const o = { role: roleOf(el) || "generic", name: labelOf(el).slice(0, 150), text: txt(el.innerText || "").slice(0, 300), attr: {} }; for (const a of attrs) o.attr[a] = a === "value" ? String(el.value ?? el.getAttribute("value") ?? "") : String(el.getAttribute(a) ?? ""); return o; },
    focusClear: (r) => { const el = get(r); if (!el) return false; el.scrollIntoView({ block: "center" }); el.focus(); if (el.isContentEditable) { const s = getSelection(), rg = document.createRange(); rg.selectNodeContents(el); s.removeAllRanges(); s.addRange(rg); } else if (el.select) { setVal(el, ""); el.focus(); } return true; },
    changed: (r) => { const el = get(r); if (el) { el.dispatchEvent(new Event("change", { bubbles: true })); } return !!el; },
    select: (r, v) => { const el = get(r); if (!el || el.tagName !== "SELECT") return "not a list"; const want = txt(v).toLowerCase(); const o = [...el.options].find((x) => txt(x.text).toLowerCase() === want || x.value.toLowerCase() === want) || [...el.options].find((x) => txt(x.text).toLowerCase().includes(want)); if (!o) return "no such option"; setVal(el, o.value); return ""; },
    checked: (r) => { const el = get(r); return el ? !!(el.checked ?? el.getAttribute("aria-checked") === "true") : null; },
  };
  return window.__xe;
})()`;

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
  ensure(m); if (u) view.webContents.loadURL(u).catch(() => {});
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
  if (v) { closedByUser = true; try { onClosed?.(); } catch { /* fine */ } }
  return true;
}
function forget() { const { session } = require("electron"); close(); return session.fromPartition(PART).clearStorageData().then(() => true).catch(() => false); }
function onClose(cb) { onClosed = cb; }
function onModeChange(cb) { onMode = cb; }

module.exports = { run, show, dock, setMode, state, close, forget, onClose, onModeChange, okUrl, _shell: shell };

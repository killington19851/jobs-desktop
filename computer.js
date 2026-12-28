// Jobs using the computer (5 Dec 2026, Justin: "access their computer to do tasks"). OFF unless Xelyon switches it on for the
// account AND the customer says yes on this computer for this one task. The rules live here, in the desktop app, so no web
// page can get round them:
//   - the customer agrees to each task in the computer's own window, and names the apps Jobs may use
//   - a bar stays on screen the whole time ("Jobs is using your computer"); its Stop button or the Esc key ends it at once
//   - never: password managers, banking or payment pages, system settings, or anything that runs commands
//   - Jobs asks the customer (in the computer's own window) before anything that sends, submits, buys, deletes or agrees
//   - each task has a limit on steps and time, then it stops
const { app: eApp, BrowserWindow, desktopCapturer, dialog, globalShortcut, screen: eScreen, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const bg = require("./bg");   // 16 Dec: working in one app in the background (Windows)
const look = require("./working");   // 28 Dec: the bar, the border and the taskbar button while Jobs works
let nut = null;
const loadNut = () => { if (!nut) nut = require("@nut-tree-fork/nut-js"); return nut; };

const MAX_STEPS = 120, MAX_MS = 20 * 60 * 1000, SHOT_W = 1280, SHOT_H = 800;
// windows Jobs must never touch, whatever the task (matched on the window's title)
const NEVER = /(1password|bitwarden|lastpass|dashlane|keeper|keepass|nordpass|enpass|roboform|keychain|credential manager|password|passcode|\bbank\b|banking|barclays|hsbc|lloyds|natwest|santander|nationwide|monzo|starling|revolut|halifax|tsb|metro bank|first direct|virgin money|\bchase uk|tide business|\bwise (account|business)|paypal|stripe\.com\/dashboard|checkout|payment|pay now|card details|coinbase|binance|crypto|wallet|system settings|system preferences|control panel|settings$|registry editor|regedit|terminal|powershell|command prompt|cmd\.exe|windows security|task manager|activity monitor|disk utility)/i;
// launchers and the desktop are fine to use to open an allowed app
const LAUNCHER = /^(|program manager|search|start|taskbar|start menu|dock|finder|spotlight|desktop|notification center|windows shell experience host)$/i;
// what counts as "final": Jobs must ask first (the server's model is told to as well; this catches what it misses)
const FINAL_KEYS = /^(return|enter|kp_enter)$/i;

// 26 Dec (the first real test on Justin's PC): an app was only known by its window title, so File Explorer (titled with the
// folder's name) and Edge (a hidden character in "Microsoft Edge") were refused. Titles are cleaned, and on Windows the
// program behind the window counts too.
const clean = (t) => String(t || "").replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").replace(/\u00a0/g, " ").trim();
const EXPLORER = /^(file|windows) explorer$/i;
// Control Panel pages open in File Explorer's own window: still off limits
const PANEL = /^(all control panel items|control panel.*|programs and features|installed updates|user accounts|manage accounts|system|system and security|security and maintenance|windows (defender )?firewall|network connections|network and (sharing center|internet)|power options|devices and printers|device manager|administrative tools|windows tools|credential manager|internet (options|properties)|backup and restore.*|storage spaces|bitlocker.*|sync center|fonts|startup|remoteapp.*|recovery|file history|default programs|ease of access.*)$/i;
// programs that can hold anything, so sharing one proves nothing
const HOSTS = /^(explorer|cmd|powershell|pwsh|windowsterminal|wt|conhost|mmc|rundll32|regedit|control|applicationframehost|systemsettings|wscript|cscript|mshta|msiexec|java|javaw|python|pythonw|node|electron|update|steam)\.exe$/i;
const SHELL_CLASS = /^(shell_traywnd|shell_secondarytraywnd|progman|workerw|windows\.ui\.core\.corewindow|notifyiconoverflowwindow|multitaskingviewframe|xamlexplorerhostislandwindow)$/i;
const exeCache = new Map();
// the program an allowed app's Start menu shortcut runs; none if the shortcut passes it instructions (web apps do that)
function exeOf(name) {
  const key = name.toLowerCase(); if (exeCache.has(key)) return exeCache.get(key);
  let full = "";
  try { const sc = shortcuts.get(key); if (process.platform === "win32" && sc?.p && /\.lnk$/i.test(sc.p)) { const l = shell.readShortcutLink(sc.p); if (l.target && /\.exe$/i.test(l.target) && !String(l.args || "").replace(/--profile-directory=("[^"]*"|\S+)/g, "").trim() && !HOSTS.test(path.win32.basename(l.target))) full = l.target; } } catch { /* title only */ }
  if (full) exeCache.set(key, full);
  return full || learned.get(key) || "";
}
// the program behind an allowed app's own window, for apps whose shortcut doesn't say. Only from a title that ends with the
// app's name ("order.pdf - Microsoft Edge"): browsers put their own name last, so a web page can't pass itself off as one.
const learned = new Map();
const endsWith = (title, app) => clean(title).toLowerCase().endsWith(app.toLowerCase());
function learn(prog) {
  if (!prog?.full || HOSTS.test(prog.exe) || NEVER.test(clean(prog.title))) return;
  for (const a of run?.apps || []) if (endsWith(prog.title, a) || (prog.owner && endsWith(prog.owner, a))) learned.set(a.toLowerCase(), prog.full);
}
let asking = false;

let run = null;   // { task, apps: string[], steps, started, scale, shotW, shotH, onEnd, selfKey, refused, mode, hwnd, src, frame, fx, fy, last }

function end(reason) {
  if (!run) return;
  const r = run; run = null;
  try { globalShortcut.unregister("Escape"); } catch { /* fine */ }
  try { look.finish(/^finished\b/i.test(reason || "") ? "done" : "stopped", reason === "Jobs closed."); } catch { /* fine */ }
  try { r.win?.restore(); r.win?.show(); } catch { /* fine */ }
  try { r.win?.webContents.send("jobs:computer-ended", reason || "stopped"); } catch { /* fine */ }
}

// 12 Dec (Justin: "should open to a select application from the computer box"): the apps on this computer, to pick from.
// open: apps with a window open now (from the window titles); installed: Start menu shortcuts on Windows, /Applications on a Mac.
// Anything on the NEVER list is left out. Shortcut paths stay here; the page only sees names.
let shortcuts = new Map();
const SYS_WIN = /^(?:gdi\+ window.*|dde server window|window|default ime|msctfime ui|tooltip|battery meter|network flyout|news and interests|widgets|microsoft text input application|wisptis|program manager|task view|action center|notification.*|setup|splash|epiconlineservices|(?:amd\b|radeon|nvidia|geforce|realtek|intel\b).*|.*overlay.*|.*capturingwindow.*)$/i;
// icons for a few installed apps (the search results), from their shortcuts
async function icons(list) {
  const out = {};
  for (const n of (Array.isArray(list) ? list : []).slice(0, 16)) {
    const sc = shortcuts.get(String(n).toLowerCase()); if (!sc || !sc.p) continue;
    try { out[sc.name] = (await eApp.getFileIcon(sc.p, { size: "normal" })).toDataURL(); } catch { /* none */ }
  }
  return out;
}
const JUNK = /(uninstall|readme|read me|help|license|licence|website|release notes|documentation|manual|\bsupport\b|what's new|changelog)/i;
function walk(dir, depth, out) {
  if (depth < 0) return;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (process.platform === "darwin" && /\.app$/i.test(e.name)) out.push([e.name.replace(/\.app$/i, ""), p]); else walk(p, depth - 1, out); }
    else if (process.platform === "win32" && /\.(lnk|url)$/i.test(e.name)) out.push([e.name.replace(/\.(lnk|url)$/i, ""), p]);
  }
}
async function apps() {
  const found = [];
  if (process.platform === "win32") {
    walk(path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs"), 3, found);
    walk(path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs"), 3, found);
  } else if (process.platform === "darwin") { walk("/Applications", 1, found); walk(path.join(os.homedir(), "Applications"), 1, found); }
  // Store apps (the new Outlook, Teams, Media Player...) have no shortcut file: Windows's own Start menu list has them,
  // with an app ID that opens them through shell:AppsFolder
  if (process.platform === "win32") {
    try {
      const out = await new Promise((res) => require("child_process").execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress"],
        { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 }, (err, so) => res(err ? "" : String(so || ""))));
      const list = out.trim() ? JSON.parse(out) : [];
      for (const x of Array.isArray(list) ? list : [list]) if (x && x.Name && x.AppID) found.push([String(x.Name), "", String(x.AppID)]);
    } catch { /* the shortcut files still give most apps */ }
  }
  shortcuts = new Map();
  for (const [n, p, id] of found) { const name = n.trim().slice(0, 40); if (name && !JUNK.test(name) && !NEVER.test(name) && !/^jobs$/i.test(name) && !shortcuts.has(name.toLowerCase())) shortcuts.set(name.toLowerCase(), { name, p, id }); }
  // 12 Dec (Justin's screenshot showed driver and system windows): only windows Windows would offer to share, i.e. real,
  // visible app windows, with their icons; and a few system names that still slip through are left out
  const open = [], names = new Set();
  try {
    const srcs = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: true });
    for (const w of srcs) {
      const t = String(w.name || "").trim(); if (!t || NEVER.test(t) || LAUNCHER.test(t) || SYS_WIN.test(t) || /xelyon|^jobs$/i.test(t)) continue;
      const parts = t.split(/ [-–—|] /), n = (process.platform === "win32" ? parts[parts.length - 1] : parts[0]).trim().slice(0, 40);
      if (!n || SYS_WIN.test(n) || /^jobs$/i.test(n) || names.has(n.toLowerCase())) continue;
      names.add(n.toLowerCase());
      let icon = ""; try { icon = w.appIcon && !w.appIcon.isEmpty() ? w.appIcon.resize({ width: 32, height: 32 }).toDataURL() : ""; } catch { /* no icon */ }
      open.push({ name: n, icon });
    }
  } catch { /* the list of installed apps still works */ }
  return { open: open.slice(0, 12), installed: [...shortcuts.values()].map((x) => x.name).sort((a, b) => a.localeCompare(b)).slice(0, 400) };
}
// bring one of the allowed apps to the front, or open it from its shortcut if none is open
async function frontApp(list) {
  const wants = list.map((a) => a.toLowerCase());
  try {
    for (const w of await loadNut().getWindows()) {
      const t = clean(await w.title).toLowerCase();
      if (t && !NEVER.test(t) && wants.some((a) => t.includes(a)) && typeof w.focus === "function") { await w.focus(); return true; }
    }
  } catch { /* fall through to opening it */ }
  if (!shortcuts.size) { try { await apps(); } catch { /* fine */ } }
  for (const a of wants) { if (EXPLORER.test(a) && process.platform === "win32") { await shell.openPath(eApp.getPath("home")); await new Promise((r) => setTimeout(r, 1500)); return true; }
    const sc = shortcuts.get(a) || [...shortcuts.values()].find((x) => x.name.toLowerCase().includes(a)); if (sc && !NEVER.test(sc.name)) {
    if (sc.p) await shell.openPath(sc.p);
    else if (sc.id && /^[\w.!{}\\ -]+$/.test(sc.id)) require("child_process").execFile("explorer.exe", [`shell:AppsFolder\\${sc.id}`], { windowsHide: true }, () => {});
    else continue;
    await new Promise((r) => setTimeout(r, 3000)); return true; } }
  return false;
}

async function start(win, task, apps) {
  if (run || asking) return { ok: false, error: run ? "Jobs is already using your computer." : "cancelled" };
  asking = true;
  try { return await startNow(win, task, apps); } finally { asking = false; }
}
async function startNow(win, task, apps) {
  const t = String(task || "").replace(/\s+/g, " ").trim().slice(0, 600), list = (Array.isArray(apps) ? apps : []).map((a) => String(a).replace(/\s*\([^)]*\)/g, "").replace(/[^\p{L}\p{N} .&+-]/gu, "").trim().slice(0, 40)).filter(Boolean).slice(0, 8);
  if (!t) return { ok: false, error: "Say what Jobs should do." };
  if (!list.length) return { ok: false, error: "Name the apps Jobs may use, for example Excel or Notepad." };
  try { loadNut(); } catch { return { ok: false, error: "This computer can't be controlled by Jobs yet. Update Jobs and try again." } }
  // 16 Dec: on Windows, Jobs can work in one app in the background while the person keeps using the computer
  const canBg = process.platform === "win32" && bg.ok();
  const never = "Jobs never opens password managers, banking or payment pages, or system settings, and it asks you here before anything that sends, buys, deletes or agrees to something.";
  const r = canBg
    ? await dialog.showMessageBox(win, { type: "warning", title: "Let Jobs use your computer?", noLink: true, defaultId: 0, cancelId: 2, buttons: ["In the background", "Take over the screen", "Cancel"],
      message: "Let Jobs use your computer for this task?", detail: `${t}\n\nJobs may use: ${list.join(", ")}.${list.some((a) => EXPLORER.test(a) || FINDER.test(a)) ? " It can look in your Desktop, Documents, Downloads, Pictures, Music and Videos folders, and read and rename files there if the task needs it. It asks you again before it copies any file to your Jobs Drive." : ""} If the task needs a new text file, it can save one in your Documents or another of your usual folders without replacing any, and put a copy in the chat.\n\nIn the background: Jobs works ${EXPLORER.test(list[0]) ? "with your files" : `inside ${list[0]}`} without your mouse or keyboard, so you can keep using the computer. If a step needs the whole screen (like a Ctrl shortcut), it asks you first.\n\nTake over the screen: Jobs moves the mouse and types, so don't use the computer meanwhile. Press Esc to stop.\n\nA purple border shows where Jobs is working, and a bar at the top of the screen has Stop. ${never}` })
    : await dialog.showMessageBox(win, { type: "warning", title: "Let Jobs use your computer?", noLink: true, defaultId: 1, cancelId: 1, buttons: ["Let Jobs do it", "Cancel"],
      message: "Let Jobs use your computer for this task?", detail: `${t}\n\nJobs may use: ${list.join(", ")}.${list.some((a) => EXPLORER.test(a) || FINDER.test(a)) ? " It can look in your Desktop, Documents, Downloads, Pictures, Music and Videos folders, and read and rename files there if the task needs it. It asks you again before it copies any file to your Jobs Drive." : ""} If the task needs a new text file, it can save one in your Documents or another of your usual folders without replacing any, and put a copy in the chat.\n\nIt will move the mouse and type while it works, so don't use the computer meanwhile. A purple border and a bar at the top of the screen show it's working: press Esc or Stop to end it at any time.\n\n${never}` });
  const background = canBg && r.response === 0, full = canBg ? r.response === 1 : r.response === 0;
  if (!background && !full) return { ok: false, error: "cancelled" };
  if (background) {
    // 27 Dec (Justin: "I tried in the background this time so I could keep using my computer but that did not work"): finding, reading,
    // renaming and saving files needs no window at all, so a files job runs without one and nothing opens in front of them
    const isFiles = (a) => EXPLORER.test(a), others = list.filter((a) => !isFiles(a)), files = others.length < list.length;
    let found = others.length ? await bgWindow(others) : null;
    if (!found && others.length && !isFiles(list[0])) { try { await frontApp(others); } catch { /* fine */ } await new Promise((res) => setTimeout(res, 1500)); found = await bgWindow(others); }
    if (!found && files) {
      run = { task: t, apps: list, steps: 0, started: Date.now(), win, scale: 1, shotW: 0, shotH: 0, selfKey: false, refused: 0, mode: "bg", files: true, last: 0 };
      look.begin(win, { task: t, mode: "files" });
      return { ok: true, mode: "background" };
    }
    if (!found) return { ok: false, error: `Open ${others[0]} first, then try again.` };
    try { bg.restore(found.hwnd); } catch { /* fine */ }
    run = { task: t, apps: list, steps: 0, started: Date.now(), win, scale: 1, shotW: 0, shotH: 0, selfKey: false, refused: 0, mode: "bg", hwnd: found.hwnd, src: found.id, last: 0 };
    look.begin(win, { task: t, mode: "app", app: found.name.slice(0, 40), hwnd: found.hwnd });
    return { ok: true, mode: "background" };
  }
  run = { task: t, apps: list, steps: 0, started: Date.now(), win, scale: 1, shotW: 0, shotH: 0, selfKey: false, refused: 0, mode: "full" };
  look.begin(win, { task: t, mode: "full" });
  await goFull(list);
  return { ok: true };
}
// the screen-taking way: Esc stops it, the Jobs window steps aside and the app comes to the front
async function goFull(list) {
  globalShortcut.register("Escape", () => { if (run && !run.selfKey) end("You pressed Esc."); });
  run.win?.minimize();   // out of the way; it keeps working in the background
  await new Promise((res) => setTimeout(res, 600));
  try { await frontApp(list); } catch { /* Jobs can still open it from the Start menu */ }
  await new Promise((res) => setTimeout(res, 300));
}
// the window of one of the chosen apps (never one on the never-list), from Windows' list of windows
async function bgWindow(list) {
  const wants = list.map((a) => a.toLowerCase());
  const srcs = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } });
  for (const a of wants) for (const sc of srcs) {
    const n = clean(sc.name), h = bg.hwndOf(sc.id);
    if (h && n && !NEVER.test(n) && !SYS_WIN.test(n) && clean(n).toLowerCase().includes(a) && !/^jobs$/i.test(n)) return { hwnd: h, id: sc.id, name: n };
  }
  return null;
}
// a step background mode can't do: ask, and if they agree, take over the screen for the rest of the task
async function needFull(what) {
  look.state("needs");
  const r = await dialog.showMessageBox({ type: "question", title: "Jobs is asking", noLink: true, defaultId: 1, cancelId: 1, buttons: ["Yes, take over the screen", "No, stay in the background"],
    message: `To ${what}, Jobs needs to take over the screen. Is that OK?`, detail: `Task: ${run?.task || ""}\n\nJobs will move the mouse and type for the rest of this task, so don't use the computer meanwhile. Press Esc to stop it.` });
  if (!run) return { ok: false, error: "Jobs isn't using the computer any more.", stopped: true };
  if (r.response !== 0) look.state("working");
  if (r.response !== 0) return { ok: false, error: "The person kept Jobs in the background, so that step can't be done here. Do it another way (for example with the app's menus or buttons), or finish and say what's left." };
  run.mode = "full"; run.files = false;
  look.begin(run.win, { task: run.task, mode: "full" });
  await goFull(run.apps);
  return { ok: false, error: "Jobs now has the whole screen for the rest of this task. Take a new screenshot first: from now on screenshots and coordinates cover the whole screen." };
}

async function activeTitle() {
  try { const w = await loadNut().getActiveWindow(); return clean(await w.title); } catch { return ""; }
}
// open an allowed app, or a folder or document in it. Only the person's own usual folders, only folders and documents
// (never a program or script), and only in an app they chose.
const DOC = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|csv|txt|rtf|md|png|jpe?g|gif|webp|bmp|heic)$/i;
const ROOTS = { desktop: "desktop", documents: "documents", downloads: "downloads", pictures: "pictures", music: "music", videos: "videos" };
function safePath(raw) {
  const parts = String(raw || "").replace(/\\/g, "/").split("/").map((x) => x.trim()).filter(Boolean);
  const root = ROOTS[String(parts[0] || "").toLowerCase()]; if (!root || parts.some((x) => x === ".." || x === "." || /[:*?"<>|]/.test(x))) return null;
  try { const base = fs.realpathSync(eApp.getPath(root)), full = fs.realpathSync(path.join(base, ...parts.slice(1))); const rel = path.relative(base, full); return rel.startsWith("..") || path.isAbsolute(rel) ? null : full; } catch { return null; }
}
async function openIt(i) {
  const app = run.apps.find((a) => a.toLowerCase() === clean(i.app).toLowerCase());
  if (!app || NEVER.test(app)) return { ok: false, error: `That isn't one of the apps you may use (${run.apps.join(", ")}).` };
  if (!shortcuts.size) { try { await apps(); } catch { /* fine */ } }
  if (!i.path) return (await frontApp([app])) ? { ok: true, text: `Opened ${app}.` } : { ok: false, error: `${app} didn't open.` };
  const full = safePath(i.path);
  if (!full) return { ok: false, error: "That isn't there. Use a path like Downloads/Folder, inside Desktop, Documents, Downloads, Pictures, Music or Videos." };
  if (NEVER.test(path.basename(full))) return { ok: false, error: "Jobs doesn't open that." };
  if (fs.statSync(full).isDirectory()) {
    if (process.platform === "win32" && !EXPLORER.test(app)) return { ok: false, error: "Open folders in File Explorer, if it's one of the apps you may use." };
    const err = await shell.openPath(full); await new Promise((r) => setTimeout(r, 1500));
    return err ? { ok: false, error: "That folder didn't open." } : { ok: true, text: "Opened the folder." };
  }
  if (!DOC.test(full)) return { ok: false, error: "Jobs only opens documents and pictures this way." };
  let exe = exeOf(app);
  if (!exe && process.platform === "win32" && await frontApp([app])) { await new Promise((r) => setTimeout(r, 800)); learn(bg.program()); exe = exeOf(app); }
  if (!exe) return { ok: false, error: `Open the file from inside ${app} instead (File, Open).` };
  try { require("child_process").spawn(exe, [full], { detached: true, stdio: "ignore" }).on("error", () => {}).unref(); } catch { return { ok: false, error: "That file didn't open." }; }
  await new Promise((r) => setTimeout(r, 3000));
  return { ok: true, text: `Opened it in ${app}.` };
}
// 26 Dec (the file test: ten badly named files, and Jobs ran out of steps clicking through Notepad windows): look in a folder,
// read plain text files and rename documents directly. Only when File Explorer (or Finder) is one of the apps they chose, only
// in their own usual folders, and never anything that deletes, moves, overwrites or changes what's inside a file.
const FILE_TOOLS = new Set(["list_folder", "read_text", "rename_files"]);
// 27 Dec (Justin: "Sure do that" to handing a file over): copies of documents and pictures from their usual folders go to the Jobs page,
// which puts them in their own Jobs Drive. Nothing leaves this computer until they say yes HERE, to these exact names: the page can't
// answer for them. The originals stay where they are, unchanged. At most 10 files, 25 MB each and 60 MB together.
const GIVE_EACH = 25 * 1024 * 1024, GIVE_ALL = 60 * 1024 * 1024;
const MIME = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet", odp: "application/vnd.oasis.opendocument.presentation", csv: "text/csv", txt: "text/plain", md: "text/markdown", rtf: "application/rtf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", heic: "image/heic" };
async function giveFiles(i, ask = (q, names) => confirm(run.win, q, names)) {
  if (!run.apps.some((a) => EXPLORER.test(a) || FINDER.test(a))) return { ok: false, error: "Files can only be used when File Explorer (or Finder) is one of the apps you may use." };
  const paths = (Array.isArray(i.paths) ? i.paths : [i.path]).filter(Boolean); if (!paths.length) return { ok: false, error: "Say which files to save." };
  if (paths.length > 10) return { ok: false, error: "That's more than 10 files. Do up to 10 at a time." };
  const good = [], bad = []; let all = 0;
  for (const p of paths) {
    const raw = String(p).slice(0, 160), full = safePath(p), no = (why) => bad.push(`NOT saved: ${raw} (${why})`);
    if (!full) { no("it isn't there"); continue; }
    if (good.some((g) => g.full === full)) continue;
    const name = path.basename(full);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || !DOC.test(name) || !shown(name)) { no("only documents and pictures can be saved"); continue; }
      if (SECRET.test(name)) { no("Jobs doesn't touch that file"); continue; }
      if (!st.size) { no("it's empty"); continue; }
      if (st.size > GIVE_EACH) { no("it's over 25 MB"); continue; }
      if (all + st.size > GIVE_ALL) { no("that's over 60 MB together: do it next time"); continue; }
      all += st.size; good.push({ full, name, size: st.size });
    } catch { no("it couldn't be read"); }
  }
  if (!good.length) return { ok: false, error: bad.join("\n") || "There was nothing to save." };
  const me = run;
  // every name goes in the part of the window that is never cut short
  if (!(await ask(`Save ${good.length === 1 ? "a copy of this file" : `copies of these ${good.length} files`} in your Jobs Drive?`,
    `${good.map((g) => g.name).join("\n")}\n\nThe original${good.length === 1 ? " stays" : "s stay"} on this computer.`)))
    return { ok: false, error: "The person said no, so no files were saved. Don't ask again." };
  if (run !== me) return { ok: false, error: "Stopped.", stopped: true };
  const files = [];
  for (const g of good) {
    try { const data = await fs.promises.readFile(g.full); if (data.length > GIVE_EACH) throw new Error("grew"); files.push({ name: g.name, type: MIME[path.extname(g.name).slice(1).toLowerCase()] || "application/octet-stream", size: data.length, data: new Uint8Array(data) }); }
    catch { bad.push(`NOT saved: ${g.name} (it couldn't be read)`); }
  }
  return files.length ? { ok: true, files, text: bad.join("\n") } : { ok: false, error: bad.join("\n") };
}
// 28 Dec (the to-do list test: two questions and a Save window for one small text file): a NEW plain text file, saved straight into one
// of their usual folders and then shown in the app they chose. It never replaces a file, and it can't make anything but .txt, .csv or
// .md. The words came from Jobs, so a copy goes back to the page for the chat (nothing of theirs is read).
async function writeText(i) {
  const parts = String(i.path || "").replace(/\\/g, "/").split("/").map((x) => x.trim()).filter(Boolean), raw = parts.pop() || "", dir = safePath(parts.join("/"));
  const text = String(i.text ?? "");
  if (!dir || !fs.statSync(dir).isDirectory()) return { ok: false, error: "That folder isn't there. Use a path like Documents/Shopping list.txt, inside Desktop, Documents, Downloads, Pictures, Music or Videos." };
  const name = newName(PLAIN.test(raw) ? raw : `${raw}.txt`, PLAIN.test(raw) ? raw : `${raw}.txt`);
  if (!raw || !name || !PLAIN.test(name) || SECRET.test(name)) return { ok: false, error: "That name can't be used. Use a plain name ending in .txt, .csv or .md, without \\ / : * ? \" < > |" };
  if (!text.trim() || text.length > 200000) return { ok: false, error: text.trim() ? "That's too long for one file." : "Say what goes in the file." };
  if ((run.wrote = (run.wrote || 0) + 1) > 20) return { ok: false, error: "That's the most new files for one task." };
  const full = path.join(dir, name), data = Buffer.from(process.platform === "win32" ? text.replace(/\r?\n/g, "\r\n") : text, "utf8"), where = [...parts, name].join("/");
  try { fs.writeFileSync(full, data, { flag: "wx" }); } catch (e) { return { ok: false, error: e?.code === "EEXIST" ? `There's already a file called ${name} there, and Jobs never replaces one. Use another name and say so when you finish.` : "It couldn't be saved there." }; }
  let shown_ = "";
  const app = run.apps.find((a) => a.toLowerCase() === clean(i.app).toLowerCase());
  if (app && !NEVER.test(app) && !EXPLORER.test(app) && !FINDER.test(app)) {
    if (!shortcuts.size) { try { await apps(); } catch { /* fine */ } }
    // Windows 11's Notepad comes from the Store, with no shortcut to read; Windows' own notepad.exe opens it
    const exe = exeOf(app) || (process.platform === "win32" && /^notepad$/i.test(app) ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "notepad.exe") : "");
    if (exe) try { require("child_process").spawn(exe, [full], { detached: true, stdio: "ignore" }).on("error", () => {}).unref(); shown_ = ` It's open in ${app} for them to see.`; } catch { /* saved all the same */ }
    if (!shown_) shown_ = ` It couldn't be opened in ${app}, but it's saved.`;
  }
  return { ok: true, text: `Saved: ${where}.${shown_} Nothing more to do in a window.`, files: [{ name, type: MIME[path.extname(name).slice(1).toLowerCase()], size: data.length, data: new Uint8Array(data) }] };
}
const SECRET = /(password|passcode|keepass|recovery (code|key|phrase)|seed phrase|private key)/i;
const PLAIN = /\.(txt|csv|md)$/i, FINDER = /^finder$/i;
const shown = (n) => !/^[.~]/.test(n) && !/^(desktop\.ini|thumbs\.db)$/i.test(n);
function newName(old, raw) {
  const ext = path.extname(old); let n = clean(raw).replace(/\s+/g, " ");
  if (path.extname(n).toLowerCase() !== ext.toLowerCase()) n += ext;   // "Invoice 1043" → "Invoice 1043.txt": the kind of file never changes
  if (n === ext || n.length > 150 || /[\\/:*?"<>|\x00-\x1f]/.test(n) || /^[.~]/.test(n) || /[. ]$/.test(n.slice(0, n.length - ext.length)) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) return null;
  return n;
}
function fileTool(name, i) {
  if (!run.apps.some((a) => EXPLORER.test(a) || FINDER.test(a))) return { ok: false, error: "Files can only be used when File Explorer (or Finder) is one of the apps you may use." };
  const gone = "That isn't there. Use a path like Downloads/Folder, inside Desktop, Documents, Downloads, Pictures, Music or Videos.";
  if (name === "rename_files") {
    const items = (Array.isArray(i.items) ? i.items : []).slice(0, 50); if (!items.length) return { ok: false, error: "Say which files to rename, and to what." };
    const out = items.map((it) => {
      const raw = String(it?.path || ""), full = safePath(raw), say = (why) => `NOT renamed: ${raw.slice(0, 120)} (${why})`;
      if (!full) return say("it isn't there");
      const old = path.basename(full);
      try {
        if (!fs.lstatSync(full).isFile() || !DOC.test(old)) return say("only documents and pictures can be renamed");
        if (SECRET.test(old)) return say("Jobs doesn't touch that file");
        const n = newName(old, it?.name); if (!n) return say("that name can't be used");
        if (n === old) return `Already called ${old}`;
        const to = path.join(path.dirname(full), n);
        if (n.toLowerCase() !== old.toLowerCase() && fs.existsSync(to)) return say(`there's already a file called ${n}`);
        fs.renameSync(full, to);
        return `Renamed: ${old} → ${n}`;
      } catch (e) { return say(e?.code === "EBUSY" || e?.code === "EPERM" || e?.code === "EACCES" ? "it's open in another program, or it's protected" : "it didn't work"); }
    });
    return { ok: true, text: out.join("\n"), renamed: out.filter((x) => x.startsWith("Renamed: ")).length };
  }
  if (name === "list_folder") {
    const full = safePath(i.path); if (!full) return { ok: false, error: gone };
    if (!fs.statSync(full).isDirectory()) return { ok: false, error: "That's a file, not a folder." };
    // 27 Dec (a Downloads folder with hundreds of files: the list stopped at 200, part-way through the alphabet, so Jobs went clicking
    // through File Explorer): newest first, it says how many there are, and "find" looks for words in the names, folders inside included
    const words = String(i.find || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6), all = [], until = Date.now() + 3000; let looked = 0, cut = false;
    const walk = (dir, rel, depth) => {
      let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (!shown(e.name) || e.isSymbolicLink()) continue;
        if (++looked > 20000 || Date.now() > until) { cut = true; return; }
        const r = rel ? `${rel}/${e.name}` : e.name, isDir = e.isDirectory();
        if (!words.length || words.every((w) => e.name.toLowerCase().includes(w))) all.push({ r, isDir, p: path.join(dir, e.name) });
        if (words.length && isDir && depth < 3) walk(path.join(dir, e.name), r, depth + 1);
      }
    };
    walk(full, "", 0);
    for (const e of all) { try { e.at = fs.statSync(e.p).mtimeMs; } catch { e.at = 0; } }
    all.sort((a, b) => b.at - a.at);
    const day = (t) => { const d = new Date(t); return t ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : ""; };
    const more = all.length > 200 ? `\n(${all.length} in all; these are the newest 200. Use find to look for a name.)` : cut ? "\n(There was too much to look through, so some may be missing.)" : "";
    return { ok: true, text: all.length ? `Newest first:\n${all.slice(0, 200).map((e) => `${e.r}${e.isDir ? "/ (folder)" : ""}${e.at ? `  [${day(e.at)}]` : ""}`).join("\n")}${more}` : words.length ? `Nothing there has "${words.join(" ")}" in its name.${more}` : "The folder is empty." };
  }
  const paths = (Array.isArray(i.paths) ? i.paths : [i.path]).filter(Boolean).slice(0, 20); if (!paths.length) return { ok: false, error: "Say which files to read." };
  return { ok: true, text: paths.map((p) => {
    const full = safePath(p), head = `=== ${String(p).slice(0, 160)} ===\n`; if (!full) return `${head}(not there)`;
    if (!PLAIN.test(full)) return `${head}(not a plain text file: open it in its own app)`;
    if (NEVER.test(path.basename(full))) return `${head}(Jobs doesn't open that)`;
    try {
      const max = paths.length > 1 ? 1500 : 6000, size = fs.statSync(full).size, buf = Buffer.alloc(Math.min(size, max * 4)), fd = fs.openSync(full, "r");
      try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
      const t = (buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8")).replace(/^\ufeff/, "");
      return `${head}${t.slice(0, max)}${t.length > max || size > buf.length ? "\n(more below)" : ""}`;
    } catch { return `${head}(couldn't be read)`; }
  }).join("\n\n") };
}
function allowedTitle(raw, prog) {
  const title = clean(raw), inExplorer = prog && prog.exe === "explorer.exe" && /^(cabinetwclass|explorewclass)$/i.test(prog.cls);
  if (inExplorer && PANEL.test(title)) return { ok: false, why: `Jobs doesn't use "${title.slice(0, 60)}": system settings are off limits.`, hard: true };
  if (NEVER.test(title)) return { ok: false, why: `Jobs doesn't use "${title.slice(0, 60)}": password managers, banking and payment pages, system settings and command windows are off limits.`, hard: true };
  if (prog && prog.exe) {
    if (inExplorer && run.apps.some((a) => EXPLORER.test(a))) return { ok: true };
    if (run.apps.some((a) => path.win32.basename(exeOf(a) || "").toLowerCase() === prog.exe)) return { ok: true };
    // 26 Dec: a box that belongs to an allowed app's window (Calc's "Delete Contents", Edge's "Open")
    if (prog.owner && !HOSTS.test(prog.exe) && !NEVER.test(clean(prog.owner)) && run.apps.some((a) => endsWith(prog.owner, a))) return { ok: true };
    // a window with no title is only fine when it's Windows' own taskbar, Start menu or desktop
    if (!title && !SHELL_CLASS.test(prog.cls)) return { ok: false, why: `The window in front has no name (${prog.exe}), so Jobs can't tell it's one of the apps you let it use (${run.apps.join(", ")}).` };
  }
  if (LAUNCHER.test(title) || run.apps.some((a) => title.toLowerCase().includes(a.toLowerCase()))) return { ok: true };
  return { ok: false, why: `The window in front is "${title.slice(0, 60) || "unnamed"}", which isn't one of the apps you let Jobs use (${run.apps.join(", ")}).` };
}

// a screenshot of the main screen, scaled to fit 1280x800 (the size the model works in); coordinates come back in that size
async function shot() {
  if (!run) return null;
  if (run.files) return { w: 0, h: 0, window: "", can: ["files", "give", "write"], note: "There is no picture and no window: Jobs is working with files only, in the background, while the person keeps using their computer. Use list_folder (with find), read_text, rename_files and save_to_drive. Don't ask for screenshots or click. Only if the task can't be done with those, use a click or a key: the person is then asked whether Jobs may take over the screen." };
  if (run.mode === "bg") return bgShot();
  const d = eScreen.getPrimaryDisplay(), W = d.size.width, H = d.size.height;
  const s = Math.min(1, SHOT_W / W, SHOT_H / H), w = Math.round(W * s), h = Math.round(H * s);
  const src = (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: w, height: h } }))[0];
  if (!src) return null;
  run.scale = s; run.shotW = w; run.shotH = h;
  return { data: src.thumbnail.toJPEG(80).toString("base64"), w, h, window: await activeTitle(), can: ["open", "files", "give", "write"] };
}
// background mode: the chosen app's window on its own, even when other windows cover it
async function bgShot(full) {
  if (!bg.alive(run.hwnd)) { end("The app's window was closed."); return null; }
  bg.restore(run.hwnd);
  const f = bg.frame(run.hwnd), s = full ? 1 : Math.min(1, SHOT_W / Math.max(1, f.w), SHOT_H / Math.max(1, f.h));
  const src = (await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: Math.max(1, Math.round(f.w * s)), height: Math.max(1, Math.round(f.h * s)) } })).find((x) => x.id === run.src);
  if (!src || src.thumbnail.isEmpty()) return null;
  const z = src.thumbnail.getSize();
  if (!full) { run.frame = f; run.fx = f.w / z.width; run.fy = f.h / z.height; run.shotW = z.width; run.shotH = z.height; }
  return { img: src.thumbnail, data: src.thumbnail.toJPEG(80).toString("base64"), w: z.width, h: z.height, window: bg.title(run.hwnd), can: ["files", "give", "write"],
    note: `This screenshot shows only the "${bg.title(run.hwnd).slice(0, 60)}" window, not the whole screen: Jobs works in it in the background while the person keeps using their computer, and coordinates are in this picture. Clicks, typing, scrolling, single keys (Enter, Tab, arrows, Backspace, Escape) and, in text boxes, Ctrl+A work. Other key combinations such as Ctrl+S, and dragging, need the whole screen and the person is asked first, so use the app's menus and buttons where you can.` };
}
async function zoom(region) {
  const [x0, y0, x1, y1] = (region || []).map(Number);
  if (![x0, y0, x1, y1].every(Number.isFinite) || x1 <= x0 || y1 <= y0) return null;
  if (run.mode === "bg") {
    const s = await bgShot(true); if (!s || !run.fx) return null;
    const z = s.img.getSize(), kx = z.width / run.shotW, ky = z.height / run.shotH;
    const crop = s.img.crop({ x: Math.round(x0 * kx), y: Math.round(y0 * ky), width: Math.max(1, Math.round((x1 - x0) * kx)), height: Math.max(1, Math.round((y1 - y0) * ky)) });
    const big = crop.getSize().width > 1280 ? crop.resize({ width: 1280 }) : crop;
    return { data: big.toJPEG(85).toString("base64") };
  }
  const d = eScreen.getPrimaryDisplay(), W = d.size.width, H = d.size.height, s = run.scale || 1;
  const src = (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: W, height: H } }))[0];
  if (!src) return null;
  const crop = src.thumbnail.crop({ x: Math.round(x0 / s), y: Math.round(y0 / s), width: Math.round((x1 - x0) / s), height: Math.round((y1 - y0) / s) });
  const big = crop.getSize().width > 1280 ? crop.resize({ width: 1280 }) : crop;
  return { data: big.toJPEG(85).toString("base64") };
}
const toScreen = (c) => { const s = run.scale || 1; return { x: Math.round(Number(c[0]) / s), y: Math.round(Number(c[1]) / s) }; };

// "ctrl+shift+s", "Return", "Page_Down", "super" (xdotool names) → nut keys
function keysOf(text) {
  const { Key } = loadNut();
  const map = { ctrl: Key.LeftControl, control: Key.LeftControl, shift: Key.LeftShift, alt: Key.LeftAlt, option: Key.LeftAlt, super: Key.LeftSuper, cmd: Key.LeftCmd, command: Key.LeftCmd, meta: Key.LeftSuper, win: Key.LeftWin,
    return: Key.Enter, enter: Key.Enter, kp_enter: Key.Enter, escape: Key.Escape, esc: Key.Escape, tab: Key.Tab, space: Key.Space, backspace: Key.Backspace, delete: Key.Delete, del: Key.Delete,
    up: Key.Up, down: Key.Down, left: Key.Left, right: Key.Right, home: Key.Home, end: Key.End, page_up: Key.PageUp, prior: Key.PageUp, page_down: Key.PageDown, next: Key.PageDown, insert: Key.Insert };
  return String(text || "").split("+").map((p) => p.trim()).filter(Boolean).map((p) => {
    const k = p.toLowerCase();
    if (map[k] !== undefined) return map[k];
    if (/^f([1-9]|1[0-9]|2[0-4])$/.test(k)) return Key[k.toUpperCase()];
    if (/^[a-z]$/.test(k)) return Key[k.toUpperCase()];
    if (/^[0-9]$/.test(k)) return Key[`Num${k}`];
    const sym = { minus: Key.Minus, equal: Key.Equal, comma: Key.Comma, period: Key.Period, slash: Key.Slash, semicolon: Key.Semicolon, "-": Key.Minus, "=": Key.Equal, ",": Key.Comma, ".": Key.Period, "/": Key.Slash, ";": Key.Semicolon };
    if (sym[k] !== undefined) return sym[k];
    throw new Error(`Unknown key "${p}"`);
  });
}
async function withSelf(fn) { run.selfKey = true; try { return await fn(); } finally { setTimeout(() => { if (run) run.selfKey = false; }, 150); } }

// one action from the model; returns { ok, text } or { ok, image } or { ok: false, error, stopped }
async function act(a, confirmed) {
  if (!run) return { ok: false, error: "Jobs isn't using the computer any more.", stopped: true };
  if (Date.now() - run.started > MAX_MS) { end("Time's up for this task (20 minutes)."); return { ok: false, error: "Time limit reached.", stopped: true }; }
  // looking and waiting change nothing, so they don't use up the steps (the 20 minutes still count)
  if (!/^(wait|screenshot|zoom|cursor_position)$/.test(String(a?.name || "")) && ++run.steps > MAX_STEPS) { end("That's the most steps for one task."); return { ok: false, error: "Step limit reached.", stopped: true }; }
  const name = String(a?.name || ""), i = a?.input || {};
  const { mouse, keyboard, Button, straightTo } = loadNut();
  try {
    if (name === "screenshot" && !run.files) { const s = await shot(); return s ? { ok: true, image: s.data, window: s.window } : { ok: false, error: "No screenshot." }; }
    if (FILE_TOOLS.has(name)) return fileTool(name, i);
    if (name === "save_to_drive") return await giveFiles(i);
    if (name === "write_text") return await writeText(i);
    if (run.files) return name === "screenshot" || name === "zoom" || name === "cursor_position" ? { ok: true, text: "There's no picture: this task works with files only. Use the file tools." } : name === "wait" ? { ok: true, text: "OK" } : await needFull(name === "open_app" ? `open ${clean(i.app).slice(0, 40) || "an app"}` : "use the mouse and keyboard");
    if (run.mode === "bg") return await bgAct(name, i, confirmed);
    if (name === "zoom") { const z = await zoom(i.region); return z ? { ok: true, image: z.data } : { ok: false, error: "That area can't be shown." }; }
    if (name === "cursor_position") { const p = await mouse.getPosition(); const s = run.scale || 1; return { ok: true, text: `X=${Math.round(p.x * s)}, Y=${Math.round(p.y * s)}` }; }
    if (name === "wait") { await new Promise((r) => setTimeout(r, Math.min(10, Math.max(0, Number(i.duration) || 1)) * 1000)); return { ok: true, text: "OK" }; }
    // the Windows key (or Cmd+Space) on its own only opens the Start menu or Spotlight, so it's fine whatever is in front
    const opener = name === "key" && /^(super|win|windows|meta|cmd\+space|super\+s)$/i.test(String(i.text || "").trim());
    if (name === "open_app") return await openIt(i);   // it checks the app and the path itself; the window in front doesn't matter
    // everything else changes something: check the window in front first
    const prog = process.platform === "win32" ? bg.program() : null, title = prog ? clean(prog.title) : await activeTitle(); learn(prog); const okWin = opener ? { ok: true } : allowedTitle(title, prog);
    if (!okWin.ok) {
      if (okWin.hard) { end(okWin.why); return { ok: false, error: okWin.why, stopped: true }; }
      if (++run.refused > 4) { end("Jobs kept trying to use other windows, so it stopped."); return { ok: false, error: okWin.why, stopped: true }; }
      return { ok: false, error: `${okWin.why} Open one of those apps first.` };
    }
    if (name === "key" && FINAL_KEYS.test(String(i.text || "")) && !confirmed && /(mail|outlook|gmail|message|whatsapp|teams|slack)/i.test(title)) {
      return { ok: false, needConfirm: `Press Enter in "${title.slice(0, 60)}"? That may send something.` };
    }
    const move = async (c) => { if (Array.isArray(c) && c.length === 2) { const p = toScreen(c); await mouse.move(straightTo(p)); } };
    if (["left_click", "right_click", "middle_click", "double_click", "triple_click"].includes(name)) {
      await move(i.coordinate);
      const mods = i.text ? keysOf(i.text) : [];
      await withSelf(async () => {
        if (mods.length) await keyboard.pressKey(...mods);
        if (name === "left_click") await mouse.click(Button.LEFT); else if (name === "right_click") await mouse.click(Button.RIGHT); else if (name === "middle_click") await mouse.click(Button.MIDDLE);
        else if (name === "double_click") await mouse.doubleClick(Button.LEFT); else { await mouse.click(Button.LEFT); await mouse.click(Button.LEFT); await mouse.click(Button.LEFT); }
        if (mods.length) await keyboard.releaseKey(...mods);
      });
      // 28 Dec: three clicks only pick one word in a one-line Windows box ("File name"), so the new name was typed inside the old one
      if (name === "triple_click" && process.platform === "win32" && !mods.length) { await new Promise((r) => setTimeout(r, 60)); bg.selectAll(bg.front(), true); }
      return { ok: true, text: "OK" };
    }
    if (name === "left_click_drag") { await move(i.start_coordinate); await mouse.pressButton(Button.LEFT); await move(i.coordinate); await mouse.releaseButton(Button.LEFT); return { ok: true, text: "OK" }; }
    if (name === "mouse_move") { await move(i.coordinate); return { ok: true, text: "OK" }; }
    if (name === "scroll") {
      await move(i.coordinate);
      const n = Math.min(20, Math.max(1, Number(i.scroll_amount) || 3)) * 3, dir = String(i.scroll_direction || "down");
      if (dir === "up") await mouse.scrollUp(n); else if (dir === "down") await mouse.scrollDown(n); else if (dir === "left") await mouse.scrollLeft(n); else await mouse.scrollRight(n);
      return { ok: true, text: "OK" };
    }
    if (name === "type") {
      const t = String(i.text ?? "");
      if (t.length > 4000) return { ok: false, error: "That's too much to type at once. Type it in parts." };
      if (/[\r\n]/.test(t) && !confirmed && /(mail|outlook|gmail|message|whatsapp|teams|slack)/i.test(title)) return { ok: false, needConfirm: `Type a new line (Enter) in "${title.slice(0, 60)}"? That may send something.` };
      keyboard.config.autoDelayMs = 4;
      // 26 Dec: a table typed into a spreadsheet all went on row 1. Tab and Enter have to be pressed as keys, not typed as letters
      const { Key } = loadNut();
      await withSelf(async () => { for (const part of t.replace(/\r\n?/g, "\n").split(/([\t\n])/)) {
        if (part === "\t" || part === "\n") { const k = part === "\t" ? Key.Tab : Key.Enter; await keyboard.pressKey(k); await keyboard.releaseKey(k); await new Promise((r) => setTimeout(r, 25)); }
        else if (part) await keyboard.type(part);
      } });
      return { ok: true, text: "OK" };
    }
    if (name === "key") {
      const ks = keysOf(i.text), times = Math.min(30, Math.max(1, Number(i.repeat) || 1));
      await withSelf(async () => { for (let k = 0; k < times; k++) { await keyboard.pressKey(...ks); await keyboard.releaseKey(...ks.slice().reverse()); } });
      return { ok: true, text: "OK" };
    }
    return { ok: false, error: `Jobs can't do "${name}" on this computer.` };
  } catch (e) { return { ok: false, error: String(e?.message || e).slice(0, 200) }; }
}

// one step in background mode: sent to the chosen window as window messages; the real mouse and keyboard aren't used
async function bgAct(name, i, confirmed) {
  if (!bg.alive(run.hwnd)) { end("The app's window was closed."); return { ok: false, error: "The app's window was closed.", stopped: true }; }
  const title = bg.title(run.hwnd), okWin = allowedTitle(title, bg.program(run.hwnd));
  if (!okWin.ok) {
    if (okWin.hard) { end(okWin.why); return { ok: false, error: okWin.why, stopped: true }; }
    if (/^jobs is/i.test(title) || !title) { /* an app with no title yet: allowed, it's the window they chose */ }
    else { end(`The window changed to "${title.slice(0, 60)}", which isn't one of the apps you let Jobs use.`); return { ok: false, error: okWin.why, stopped: true }; }
  }
  if (!run.fx) await bgShot();
  const pt = (c) => Array.isArray(c) && c.length === 2 ? { x: Math.round(run.frame.x + Number(c[0]) * run.fx), y: Math.round(run.frame.y + Number(c[1]) * run.fy) } : null;
  if (name === "cursor_position") return { ok: true, text: "In the background Jobs doesn't use the mouse pointer, so there's no position. Click where you need to." };
  if (["left_click", "right_click", "middle_click", "double_click", "triple_click"].includes(name)) {
    if (i.text) return needFull("hold a key while clicking");
    const p = pt(i.coordinate); if (!p) return { ok: false, error: "Say where to click." };
    const t = await bg.click(run.hwnd, p.x, p.y, name.split("_")[0]); run.last = t.h;
    return { ok: true, text: "OK" };
  }
  if (name === "mouse_move") { const p = pt(i.coordinate); if (p) bg.move(run.hwnd, p.x, p.y); return { ok: true, text: "OK" }; }
  if (name === "left_click_drag" || name === "left_mouse_down" || name === "left_mouse_up" || name === "hold_key") return needFull("drag or hold the mouse");
  if (name === "scroll") {
    const p = pt(i.coordinate) || { x: run.frame.x + Math.round(run.frame.w / 2), y: run.frame.y + Math.round(run.frame.h / 2) };
    bg.scroll(run.hwnd, p.x, p.y, String(i.scroll_direction || "down"), (Math.min(20, Math.max(1, Number(i.scroll_amount) || 3))) * 3);
    return { ok: true, text: "OK" };
  }
  if (name === "type") {
    const t = String(i.text ?? "");
    if (t.length > 4000) return { ok: false, error: "That's too much to type at once. Type it in parts." };
    if (t.includes("\n") && !confirmed && /(mail|outlook|gmail|message|whatsapp|teams|slack)/i.test(title)) return { ok: false, needConfirm: `Type a new line (Enter) in "${title.slice(0, 60)}"? That may send something.` };
    await bg.type(run.hwnd, t, run.last);
    return { ok: true, text: "OK" };
  }
  if (name === "key") {
    const txt = String(i.text || "");
    if (/^(ctrl|control)\+a$/i.test(txt.trim()) && bg.selectAll(run.hwnd, false, run.last)) { await new Promise((r) => setTimeout(r, 60)); return { ok: true, text: "OK" }; }   // 28 Dec: no need to ask for the whole screen just to select the text
    if (bg.vkOf(txt) === null) return needFull(`press ${txt}`);
    if (FINAL_KEYS.test(txt) && !confirmed && /(mail|outlook|gmail|message|whatsapp|teams|slack)/i.test(title)) return { ok: false, needConfirm: `Press Enter in "${title.slice(0, 60)}"? That may send something.` };
    const times = Math.min(30, Math.max(1, Number(i.repeat) || 1));
    for (let n = 0; n < times; n++) { bg.key(run.hwnd, txt, run.last); await new Promise((r) => setTimeout(r, 15)); }
    return { ok: true, text: "OK" };
  }
  return { ok: false, error: `Jobs can't do "${name}" in the background.` };
}

async function confirm(win, question, detail = "") {
  if (!run) return false;
  const me = run; look.state("needs");
  const r = await dialog.showMessageBox({ type: "question", title: "Jobs is asking", noLink: true, defaultId: 1, cancelId: 1, buttons: ["Yes, go ahead", "No"], message: String(question || "Go ahead?").slice(0, 300), detail: `${detail ? `${detail}\n\n` : ""}Task: ${run.task}` });
  if (run === me) look.state("working");
  return r.response === 0;
}

// 17 Dec (Justin: "option 1": open the computer's own programs from the Jobs desktop's Start menu). The customer clicks the
// name; this opens that program the way Windows's Start menu would (its shortcut, or a Store app by its ID). Only names from
// the list above (so nothing on the NEVER list), and nothing else is run.
async function launch(name) {
  const k = String(name || "").toLowerCase().slice(0, 60);
  if (!shortcuts.has(k)) await apps();
  const sc = shortcuts.get(k); if (!sc) return { ok: false, error: "That app can't be found on this computer." };
  try {
    if (sc.p) { const err = await shell.openPath(sc.p); return err ? { ok: false, error: "That app didn't open." } : { ok: true }; }
    if (sc.id && process.platform === "win32" && /^[\w.!{}\-~ ]{3,200}$/.test(sc.id)) { require("child_process").spawn("explorer.exe", [`shell:AppsFolder\\${sc.id}`], { detached: true, stdio: "ignore", windowsHide: true }).unref(); return { ok: true }; }
  } catch { /* below */ }
  return { ok: false, error: "That app didn't open." };
}
module.exports = { launch, start, apps, icons, shot: async () => { const s = await shot(); if (s && s.img) delete s.img; return s; }, act, confirm, stop: (why) => end(why || "Stopped."), running: () => !!run, _test: { giveFiles: async (i, apps, ask) => { const keep = run; run = { apps }; try { return await giveFiles(i, ask); } finally { run = keep; } }, writeText: async (i, apps) => { const keep = run; run = { apps }; try { return await writeText(i); } finally { run = keep; } }, fileTool: (n, i, apps) => { const keep = run; run = { apps }; try { return fileTool(n, i); } finally { run = keep; } }, keysOf, safePath, learn: (p, apps) => { const keep = run; run = { apps }; try { learn(p); } finally { run = keep; } }, setShortcuts: (m) => { shortcuts = m; exeCache.clear(); }, allowedTitle: (t, apps, prog) => { const keep = run; run = { apps }; try { return allowedTitle(t, prog); } finally { run = keep; } }, NEVER } };

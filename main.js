// Jobs by Xelyon: the desktop app. It opens the live Your jobs page in its own window (so it's always up to date),
// shows notifications, and can watch ONE folder the customer chooses: new files put there are offered as a job.
// It never reads anything outside that folder, never runs anything it receives, and can't control the computer.
// 5 Dec: it can also list and read files in other folders the customer adds (Jobs → Apps and extensions → Your folders, or
// the chat's + menu), and saves what Jobs made only through the computer's own Save window.
// On a call with Jobs it can use the microphone and camera, and share a screen or window the customer picks, only for the
// Xelyon site and only while they're sharing (Jobs sees a still picture each time they speak).
const { app, BrowserWindow, ipcMain, dialog, Notification, shell, Tray, Menu, nativeImage, desktopCapturer } = require("electron");
const { autoUpdater } = require("electron-updater");
const fs = require("fs");
const path = require("path");
const os = require("os");
const computer = require("./computer");
const browser = require("./browser");

const SITE = process.env.JOBS_SITE || "https://xelyon.co.uk";   // the Xelyon site (3 Dec: was the old Lovable address); Your jobs lives at /jobs
const START = `${SITE}/jobs?app=1&desktop=1`;
const OK_EXT = /\.(pdf|png|jpe?g|gif|webp|heic|docx?|xlsx?|csv|txt|pptx?|odt|ods|rtf)$/i;
const MAX_FILE = 10 * 1024 * 1024;
const SETTINGS = () => path.join(app.getPath("userData"), "settings.json");
const load = () => { try { return JSON.parse(fs.readFileSync(SETTINGS(), "utf8")); } catch { return {}; } };
const save = (s) => { try { fs.writeFileSync(SETTINGS(), JSON.stringify(s, null, 2)); } catch { /* fine */ } };

let win = null, tray = null, watcher = null, quitting = false, updateReady = false;
const seen = new Set();

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 820, minWidth: 380, minHeight: 500, title: "Jobs", backgroundColor: "#f8f5ef",
    // 5 Dec (Justin: the window buttons in the menu bar): Jobs's own top bar is the title bar. On Windows, Windows draws its
    // real minimise, maximise and close buttons over the right of it (so Snap layouts still work); on a Mac the coloured
    // buttons sit top left. The page says which colours to use (jobs:titlebar), so they match light and dark.
    // 16 Dec (Justin: the buttons sat over a black border when the window was maximised): on Windows the window has no
    // frame of its own any more and Jobs's page draws its own minimise, maximise and close (jobs:win), so they always line
    // up with the top bar. Windows' Snap still works with Win+arrow keys and by dragging the top bar.
    ...(process.platform === "win32" ? { frame: false }
      : process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 14 } } : {}),
    // a bold "J" at taskbar and title-bar sizes, the full "Jobs" when larger (3 Dec)
    icon: path.join(__dirname, "build", process.platform === "win32" ? "icon.ico" : "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.removeMenu();
  const tellState = () => { try { win.webContents.send("jobs:win-state", win.isMaximized()); } catch { /* closing */ } };
  win.on("maximize", tellState); win.on("unmaximize", tellState);
  // Ctrl+R / Cmd+R / F5 reloads the page, to pick up website changes without quitting
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type === "keyDown" && (input.key === "F5" || ((input.control || input.meta) && input.key.toLowerCase() === "r"))) { e.preventDefault(); win.webContents.reload(); }
  });
  win.loadURL(START);
  // 12 Dec (Justin: "there is no ability to right click and get a menu"): Electron shows no menu of its own, so this is
  // the usual one: spelling fixes, Cut / Copy / Paste / Select all where they make sense, and Copy link on a link.
  win.webContents.on("context-menu", (_e, p) => {
    const f = p.editFlags || {}, items = [];
    if (p.misspelledWord) {
      for (const w of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: w, click: () => win.webContents.replaceMisspelling(w) });
      if (!(p.dictionarySuggestions || []).length) items.push({ label: "No spelling suggestions", enabled: false });
      items.push({ label: "Add to dictionary", click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: "separator" });
    }
    if (p.isEditable) items.push({ label: "Undo", role: "undo", enabled: !!f.canUndo }, { label: "Redo", role: "redo", enabled: !!f.canRedo }, { type: "separator" },
      { label: "Cut", role: "cut", enabled: !!f.canCut }, { label: "Copy", role: "copy", enabled: !!f.canCopy }, { label: "Paste", role: "paste", enabled: !!f.canPaste },
      { type: "separator" }, { label: "Select all", role: "selectAll" });
    else if (p.selectionText && p.selectionText.trim()) items.push({ label: "Copy", role: "copy" });
    if (p.linkURL && /^https?:\/\//.test(p.linkURL)) {
      if (items.length) items.push({ type: "separator" });
      items.push({ label: "Open link in your browser", click: () => shell.openExternal(p.linkURL) }, { label: "Copy link", click: () => require("electron").clipboard.writeText(p.linkURL) });
    }
    if (p.mediaType === "image" && p.srcURL) {
      if (items.length) items.push({ type: "separator" });
      items.push({ label: "Copy image", click: () => win.webContents.copyImageAt(p.x, p.y) });
    }
    if (!items.length) items.push({ label: "Select all", role: "selectAll" });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  // Only the Xelyon site opens inside the app; every other link opens in the normal browser.
  const inside = (url) => url.startsWith(SITE + "/");
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!inside(url)) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  const ours = (u) => typeof u === "string" && u.startsWith(SITE + "/");
  win.webContents.session.setPermissionRequestHandler((_wc, perm, cb, details) =>
    cb(["notifications", "clipboard-sanitized-write"].includes(perm) || (["media", "display-capture"].includes(perm) && ours(details?.requestingUrl))));
  win.webContents.session.setPermissionCheckHandler((_wc, perm, origin) => ["media", "notifications"].includes(perm) ? ours((origin || "") + "/") : false);
  // "Share screen" on a call: the customer picks the whole screen or one window; nothing is shared until they choose
  win.webContents.session.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      if (!ours(req.frame?.url || "")) return cb({});
      const sources = (await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } }))
        .filter((s) => !/^Jobs$/.test(s.name)).slice(0, 9);
      if (!sources.length) return cb({});
      const names = sources.map((s, i) => (s.id.startsWith("screen") ? (sources.filter((x) => x.id.startsWith("screen")).length > 1 ? `Whole screen ${i + 1}` : "Whole screen") : s.name.slice(0, 60)));
      const r = await dialog.showMessageBox(win, { type: "question", title: "Share with Jobs", message: "What would you like to show Jobs?",
        detail: "On a call, Jobs sees a still picture each time you speak. For Instant replay, the last 3 minutes stay on this computer until you press Replay. Stop sharing any time.", buttons: [...names, "Cancel"], cancelId: names.length, noLink: true });
      if (r.response >= sources.length) return cb({});
      cb({ video: sources[r.response] });
    } catch { cb({}); }
  }, { useSystemPicker: true });
  // Closing the window keeps Jobs in the tray so notifications still arrive; Quit from the tray ends it.
  win.on("close", (e) => { if (!quitting && tray) { e.preventDefault(); win.hide(); } });
}

function show() { if (!win) createWindow(); win.show(); win.focus(); }

function startWatching(folder) {
  if (watcher) { watcher.close(); watcher = null; }
  seen.clear();
  if (!folder || !fs.existsSync(folder)) return;
  for (const f of fs.readdirSync(folder)) seen.add(f);   // only files added from now on
  watcher = fs.watch(folder, (_ev, name) => {
    if (!name || seen.has(name) || name.startsWith(".") || name.startsWith("~$")) return;
    setTimeout(() => {   // give the file a moment to finish copying
      const full = path.join(folder, name);
      try {
        const st = fs.statSync(full);
        if (!st.isFile() || !OK_EXT.test(name) || st.size === 0 || st.size > MAX_FILE) return;
        seen.add(name);
        win?.webContents.send("jobs:folder-file", { name, size: st.size });
        new Notification({ title: "New file in your Jobs folder", body: `${name}: open Jobs to hand it to us.` }).show();
      } catch { /* the file went away */ }
    }, 1500);
  });
}

ipcMain.handle("jobs:notify", (_e, title, body) => {
  const n = new Notification({ title: String(title || "Jobs").slice(0, 80), body: String(body || "").slice(0, 200) });
  n.on("click", show); n.show(); return true;
});
ipcMain.handle("jobs:version", () => app.getVersion());
ipcMain.handle("jobs:folder", () => load().folder || null);
ipcMain.handle("jobs:pick-folder", async () => {
  const r = await dialog.showOpenDialog(win, { title: "Choose the folder Jobs can watch", properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const s = load(); s.folder = r.filePaths[0]; save(s); startWatching(s.folder); return s.folder;
});
ipcMain.handle("jobs:forget-folder", () => { const s = load(); delete s.folder; save(s); startWatching(null); return true; });
// Read a file the page asks for, but only one that sits directly in the chosen folder.
ipcMain.handle("jobs:read-file", (_e, name) => {
  const folder = load().folder;
  if (!folder || typeof name !== "string" || name.includes("/") || name.includes("\\") || name.startsWith(".")) return null;
  const full = path.join(folder, name);
  if (path.dirname(full) !== path.resolve(folder) || !OK_EXT.test(name)) return null;
  try { const st = fs.statSync(full); if (!st.isFile() || st.size > MAX_FILE) return null; return fs.readFileSync(full); } catch { return null; }
});
ipcMain.handle("jobs:open-folder", () => { const f = load().folder; if (f) shell.openPath(f); return !!f; });

// ---- 5 Dec: which computer this is, folders Jobs may use, and saving what Jobs made ----
// Jobs can look inside, and read files from, only folders the customer added here. It never writes on its own: saving
// always opens the computer's own Save window, so the customer picks the place and the name. Nothing outside the added
// folders is listed or read, hidden files are skipped, and nothing it reads is ever run.
const PLATFORM = process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "Mac" : "Linux";
// 16 Dec (Justin: the corner by the window buttons "still looks a little glitched"): the buttons' strip was 40 px while
// Jobs's top bar is taller, so the strip stopped part-way down the bar and Windows left black specks at its edges. The
// page now says how tall its bar is, and the strip is drawn again after every resize so no edge is left unpainted.
let overlay = null;
const paintOverlay = () => { if (process.platform === "win32" && win && overlay) try { win.setTitleBarOverlay(overlay); } catch { /* older Electron */ } };
// the page's own window buttons (Windows): minimise, maximise or restore, close; and whether it's maximised
ipcMain.handle("jobs:win", (e, what) => {
  if (!win || !fromJobs(e)) return false;
  if (what === "min") win.minimize();
  else if (what === "max") { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  else if (what === "close") win.close();
  return win.isMaximized();
});
ipcMain.handle("jobs:titlebar", (_e, color, symbol, height) => {
  const hex = /^#[0-9a-f]{6}$/i, h = Math.round(Number(height));
  if (process.platform === "win32" && win && hex.test(String(color)) && hex.test(String(symbol))) {
    overlay = { color, symbolColor: symbol, height: h >= 32 && h <= 72 ? h : 40 };
    paintOverlay();
  }
  return true;
});
ipcMain.handle("jobs:machine", () => ({ name: os.hostname().replace(/\.local$/, "").slice(0, 60), os: PLATFORM }));
function folderList() {
  const s = load(); let list = Array.isArray(s.folders) ? s.folders : [];
  if (s.folder && !list.some((f) => f.path === s.folder)) list = [{ id: "jobs", path: s.folder, name: path.basename(s.folder), watched: true }, ...list];
  return list.filter((f) => f && f.path && fs.existsSync(f.path));
}
function rootOf(id) { return folderList().find((f) => f.id === id) || null; }
// a path inside an added folder, or null (no "..", no links out, no hidden parts)
function inside(id, rel) {
  const f = rootOf(String(id || "")); if (!f) return null;
  const parts = String(rel || "").split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p === ".." || p.startsWith("."))) return null;
  const root = fs.realpathSync(f.path), full = path.resolve(root, ...parts);
  let real; try { real = fs.realpathSync(full); } catch { return null; }
  if (real !== root && !real.startsWith(root + path.sep)) return null;
  return real;
}
ipcMain.handle("jobs:folders", () => folderList().map((f) => ({ id: f.id, name: f.name, path: f.path, watched: !!f.watched })));
ipcMain.handle("jobs:add-folder", async () => {
  const r = await dialog.showOpenDialog(win, { title: "Choose a folder Jobs can use", buttonLabel: "Let Jobs use this folder", properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0], home = os.homedir();
  if (p === home || p === path.parse(p).root) { await dialog.showMessageBox(win, { type: "info", message: "Choose a smaller folder", detail: "For your safety Jobs can't use your whole home folder or drive. Pick the folder with the files you want to work on." }); return null; }
  const s = load(); const list = Array.isArray(s.folders) ? s.folders : [];
  if (list.some((f) => f.path === p) || s.folder === p) return { id: (list.find((f) => f.path === p) || { id: "jobs" }).id, name: path.basename(p), path: p };
  const f = { id: `f${Date.now().toString(36)}`, path: p, name: path.basename(p) };
  s.folders = [...list, f].slice(-12); save(s); return f;
});
ipcMain.handle("jobs:remove-folder", (_e, id) => {
  const s = load(); if (id === "jobs") { delete s.folder; startWatching(null); } else s.folders = (s.folders || []).filter((f) => f.id !== id);
  save(s); return true;
});
ipcMain.handle("jobs:list-folder", (_e, id, rel) => {
  const dir = inside(id, rel); if (!dir) return null;
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => !d.name.startsWith(".") && !d.name.startsWith("~$") && (d.isDirectory() || (d.isFile() && OK_EXT.test(d.name))))
      .slice(0, 400).map((d) => { let size = 0, mtime = 0; try { const st = fs.statSync(path.join(dir, d.name)); size = st.size; mtime = st.mtimeMs; } catch { /* fine */ } return { name: d.name, dir: d.isDirectory(), size, mtime }; })
      .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  } catch { return null; }
});
ipcMain.handle("jobs:read-from", (_e, id, rel) => {
  const full = inside(id, rel); if (!full || !OK_EXT.test(full)) return null;
  try { const st = fs.statSync(full); if (!st.isFile() || st.size > MAX_FILE) return null; return { name: path.basename(full), bytes: fs.readFileSync(full) }; } catch { return null; }
});
// ---- 17 Dec (Justin: "a backup function so a user's desktop can be backed up to jobs desktop"; then "is there a way to backup
// the entire desktop like microsoft one drive does"; "set it to sync auto so you don't have to remember to do it"): the
// customer's chosen folders (Desktop, Documents and Pictures, ticked like OneDrive's "Back up folders", plus any others they
// add) are backed up to their Jobs account, and kept in step: the app watches them and tells Jobs's page a file changed, and
// the page backs up a couple of minutes later. The website does the uploading (with their sign-in); the app only lists the
// folders, reads files from them when Jobs's own page asks, and watches them. Nothing outside those folders; no hidden or
// system files, programs or shortcuts; up to 50 MB a file; videos and music only if they tick them.
const BK_SKIP = /\.(exe|dll|msi|msix|appx|sys|drv|bat|cmd|com|scr|ps1|vbs|lnk|url|tmp|temp|crdownload|part|partial|download|iso|img|dmg|pkg|app|vhdx?|vmdk|ost|pst|db-wal|db-shm|lock|swp|cache)$/i;
const BK_MEDIA = /\.(mp4|mov|m4v|avi|mkv|webm|wmv|flv|mp3|wav|m4a|aac|flac|ogg|wma)$/i;
const BK_SKIP_DIR = /^(node_modules|\$recycle\.bin|system volume information|appdata|library|\.git|__pycache__|\.cache|onedrive|dropbox|google drive|icloud drive)$/i;
const BK_MAX = 50 * 1024 * 1024;
const KNOWN = { desktop: "Desktop", documents: "Documents", pictures: "Pictures" };
function knownPath(k) { try { return app.getPath(k); } catch { return null; } }
// the saved choice: { folders: [{ key, path, name }], media }. The first version kept one folder ({ path, name }).
function bkLoad() {
  const s = load(), b = s.backup;
  if (!b) return null;
  if (!Array.isArray(b.folders) && b.path) return { folders: [{ key: "c-0", path: b.path, name: b.name || path.basename(b.path) }], media: !!b.media };
  return { folders: Array.isArray(b.folders) ? b.folders : [], media: !!b.media };
}
function bkSave(b) { const s = load(); if (!b || !b.folders.length) delete s.backup; else s.backup = { folders: b.folders, media: !!b.media }; save(s); bkWatch(); }
function bkFolders() { const b = bkLoad(); return b ? b.folders.filter((f) => f.path && fs.existsSync(f.path)) : []; }
// each folder's name is the top level of the backup (Desktop/…, Documents/…); names are kept unique
function uniqueName(list, name) { let n = name, i = 2; while (list.some((f) => f.name.toLowerCase() === n.toLowerCase())) n = `${name} (${i++})`; return n; }
const bkView = () => { const b = bkLoad() || { folders: [], media: false }; return { folders: b.folders.map((f) => ({ key: f.key, name: f.name, path: f.path, here: fs.existsSync(f.path) })), media: !!b.media,
  known: Object.entries(KNOWN).map(([k, n]) => ({ key: k, name: n, path: knownPath(k), on: b.folders.some((f) => f.key === k) })).filter((x) => x.path), auto: true }; };
ipcMain.handle("jobs:backup-view", (e) => (fromJobs(e) ? bkView() : null));
// the first version's single-folder calls still work (older pages)
ipcMain.handle("jobs:backup-folder", (e) => { if (!fromJobs(e)) return null; const f = bkFolders(); if (!f.length) return null; const b = bkLoad(); return { name: f.map((x) => x.name).join(", "), path: f[0].path, media: !!b.media }; });
// tick or untick Desktop, Documents and Pictures
ipcMain.handle("jobs:backup-known", (e, keys) => {
  if (!fromJobs(e)) return null;
  const want = new Set((Array.isArray(keys) ? keys : []).filter((k) => KNOWN[k]));
  const b = bkLoad() || { folders: [], media: false };
  let folders = b.folders.filter((f) => !KNOWN[f.key] || want.has(f.key));
  for (const k of want) if (!folders.some((f) => f.key === k)) { const p = knownPath(k); if (p && fs.existsSync(p)) folders.push({ key: k, path: p, name: uniqueName(folders, KNOWN[k]) }); }
  bkSave({ folders, media: b.media }); return bkView();
});
// add another folder
ipcMain.handle("jobs:backup-pick", async (e) => {
  if (!fromJobs(e)) return null;
  let start; try { start = app.getPath("documents"); } catch { start = os.homedir(); }
  const r = await dialog.showOpenDialog(win, { title: "Choose a folder to back up to Jobs", defaultPath: start, buttonLabel: "Back up this folder", properties: ["openDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  if (p === os.homedir() || p === path.parse(p).root) { await dialog.showMessageBox(win, { type: "info", message: "Choose a smaller folder", detail: "Jobs can't back up your whole home folder or drive. Tick Desktop, Documents and Pictures, or pick another folder." }); return null; }
  const b = bkLoad() || { folders: [], media: false };
  const real = (x) => { try { return fs.realpathSync(x); } catch { return x; } }, rp = real(p);
  if (b.folders.some((f) => { const fp = real(f.path); return rp === fp || rp.startsWith(fp + path.sep) || fp.startsWith(rp + path.sep); })) { await dialog.showMessageBox(win, { type: "info", message: "That folder is already backed up", detail: "It's one of your backed-up folders, or inside one, or holds one." }); return null; }
  b.folders.push({ key: `c-${Date.now().toString(36)}`, path: p, name: uniqueName(b.folders, path.basename(p) || "Folder") });
  bkSave(b); const v = bkView(); return { ...v, name: v.folders.map((x) => x.name).join(", "), path: p, media: v.media };
});
ipcMain.handle("jobs:backup-remove", (e, key) => { if (!fromJobs(e)) return null; const b = bkLoad(); if (!b) return bkView(); b.folders = b.folders.filter((f) => f.key !== key); bkSave(b); return bkView(); });
ipcMain.handle("jobs:backup-media", (e, on) => { if (!fromJobs(e)) return false; const b = bkLoad(); if (!b) return false; b.media = !!on; bkSave(b); return true; });
ipcMain.handle("jobs:backup-forget", (e) => { if (!fromJobs(e)) return false; bkSave(null); return true; });
// every file to back up, with its size and when it last changed. Paths start with the folder's name: Desktop/report.pdf.
// With one folder from the first version, paths stay as they were (no folder name), so nothing is sent again.
function bkRoots() { const f = bkFolders(); return f.length === 1 && f[0].key === "c-0" ? [{ ...f[0], prefix: "" }] : f.map((x) => ({ ...x, prefix: x.name })); }
ipcMain.handle("jobs:backup-scan", (e) => {
  if (!fromJobs(e)) return null;
  const roots = bkRoots(); if (!roots.length) return null;
  const b = bkLoad(), files = [], skipped = { big: 0, media: 0 };
  for (const r of roots) {
    let root; try { root = fs.realpathSync(r.path); } catch { continue; }
    const walk = (dir, rel, depth) => {
      if (depth > 12 || files.length >= 50000) return;
      let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of list) {
        if (d.name.startsWith(".") || d.name.startsWith("~$") || d.isSymbolicLink()) continue;
        const full = path.join(dir, d.name), r2 = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) { if (!BK_SKIP_DIR.test(d.name)) walk(full, r2, depth + 1); continue; }
        if (!d.isFile() || /^(desktop\.ini|thumbs\.db|\.ds_store)$/i.test(d.name) || BK_SKIP.test(d.name)) continue;
        const media = BK_MEDIA.test(d.name);
        if (media && !b.media) { skipped.media++; continue; }
        let st; try { st = fs.statSync(full); } catch { continue; }
        if (st.size > BK_MAX) { skipped.big++; continue; }
        files.push({ path: r2, size: st.size, mtime: Math.floor(st.mtimeMs) });
      }
    };
    walk(root, r.prefix, 0);
  }
  return { name: roots.map((r) => r.name).join(", "), files, skipped };
});
// a backed-up path (Desktop/report.pdf) back to the real file on this computer, or null
function bkResolve(rel) {
  const parts = String(rel || "").split("/").filter(Boolean);
  if (!parts.length || parts.some((x) => x === ".." || x.startsWith("."))) return null;
  const roots = bkRoots(); let r = roots.find((x) => x.prefix === "");
  if (!r) { r = roots.find((x) => x.prefix === parts[0]); if (!r) return null; parts.shift(); if (!parts.length) return null; }
  let root, real; try { root = fs.realpathSync(r.path); real = fs.realpathSync(path.resolve(root, ...parts)); } catch { return null; }
  if (!real.startsWith(root + path.sep)) return null;
  return real;
}
ipcMain.handle("jobs:backup-read", (e, rel) => {
  if (!fromJobs(e)) return null;
  const real = bkResolve(rel); if (!real) return null;
  try { const st = fs.statSync(real); if (!st.isFile() || st.size > BK_MAX) return null; return fs.readFileSync(real); } catch { return null; }
});
// 17 Dec (Justin: open Windows apps from Jobs): the original of a backed-up file, opened in its own program (Word for a .docx),
// only from this computer's backed-up folders, and never a program or script
ipcMain.handle("jobs:backup-open-local", async (e, rel) => {
  if (!fromJobs(e)) return false;
  const real = bkResolve(rel); if (!real || BK_SKIP.test(real) || /\.(js|jse|vbe|wsf|wsh|hta|msc|reg|cpl|jar|py|sh|command|ps1|psm1)$/i.test(real)) return false;
  try { return (await shell.openPath(real)) === ""; } catch { return false; }
});
// watching: a change in any backed-up folder tells the page (at most once every 30 seconds); the page backs up soon after
let bkWatchers = [], bkLastPing = 0;
function bkWatch() {
  for (const w of bkWatchers) { try { w.close(); } catch { /* gone */ } }
  bkWatchers = [];
  for (const f of bkFolders()) {
    try {
      const w = fs.watch(f.path, { recursive: true }, (ev, name) => {
        const n = String(name || "");
        if (!n || /(^|[\\/])(\.|~\$)/.test(n) || BK_SKIP.test(n) || /(^|[\\/])(node_modules|\.git)([\\/]|$)/i.test(n)) return;
        const now = Date.now(); if (now - bkLastPing < 30000) return; bkLastPing = now;
        try { if (win && !win.isDestroyed()) win.webContents.send("jobs:backup-changed"); } catch { /* closed */ }
      });
      w.on("error", () => {});
      bkWatchers.push(w);
    } catch { /* this computer can't watch the folder; the hourly check still runs */ }
  }
}
app.whenReady().then(() => setTimeout(bkWatch, 5000));
// ---- Jobs using the computer (5 Dec; off unless switched on for the account; see computer.js for the rules) ----
const fromJobs = (e) => typeof e?.senderFrame?.url === "string" && e.senderFrame.url.startsWith(SITE + "/");
ipcMain.handle("jobs:computer-start", (e, task, apps) => fromJobs(e) ? computer.start(win, task, apps) : { ok: false, error: "Not allowed" });
ipcMain.handle("jobs:computer-icons", (e, list) => (fromJobs(e) ? computer.icons(list) : {}));
ipcMain.handle("jobs:computer-apps", (e) => (fromJobs(e) ? computer.apps() : { open: [], installed: [] }));
// 17 Dec: the Start menu's "Apps on this computer": open one by name (computer.js keeps the shortcuts; the page only has names)
ipcMain.handle("jobs:app-launch", (e, name) => (fromJobs(e) ? computer.launch(name) : { ok: false }));
// and a web page in the customer's own browser (Edge, Chrome): https only
ipcMain.handle("jobs:open-web", (e, url) => { if (!fromJobs(e)) return false; const u = String(url || ""); if (!/^https:\/\/[^\s]+$/i.test(u) || u.length > 2000) return false; shell.openExternal(u); return true; });
ipcMain.handle("jobs:computer-shot", (e) => (fromJobs(e) ? computer.shot() : null));
ipcMain.handle("jobs:computer-act", (e, a, confirmed) => (fromJobs(e) ? computer.act(a, confirmed === true) : { ok: false, error: "Not allowed" }));
ipcMain.handle("jobs:computer-confirm", (e, q) => (fromJobs(e) ? computer.confirm(win, q) : false));
ipcMain.handle("jobs:computer-stop", (e, why) => { if (fromJobs(e)) computer.stop(why); return true; });
ipcMain.on("jobs:computer-stop", () => computer.stop("You pressed Stop."));
// ---- 13 Dec: Jobs' browser on this computer (see browser.js) ----
ipcMain.handle("jobs:browser-run", (e, req) => (fromJobs(e) ? browser.run(win, req) : { state: "failed", results: [{ ok: false, error: { message: "Not allowed" } }] }));
ipcMain.handle("jobs:browser-show", (e, url) => (fromJobs(e) ? browser.show(win, url) : false));
ipcMain.handle("jobs:browser-dock", (e, r) => (fromJobs(e) ? browser.dock(win, r) : false));
ipcMain.handle("jobs:browser-mode", (e, m) => (fromJobs(e) ? browser.setMode(win, m) : "dock"));
browser.onModeChange((m) => { try { win?.webContents.send("jobs:browser-mode", m); } catch { /* fine */ } });
ipcMain.handle("jobs:browser-state", (e) => (fromJobs(e) ? browser.state() : { open: false }));
ipcMain.handle("jobs:browser-close", (e) => (fromJobs(e) ? browser.close() : false));
ipcMain.handle("jobs:browser-forget", (e) => (fromJobs(e) ? browser.forget() : false));
browser.onClose(() => { try { win?.webContents.send("jobs:browser-closed"); } catch { /* fine */ } });
ipcMain.handle("jobs:save-file", async (_e, name, bytes) => {
  const clean = String(name || "file").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120) || "file";
  const first = folderList()[0];
  const r = await dialog.showSaveDialog(win, { title: "Save what Jobs made", defaultPath: path.join(first ? first.path : app.getPath("downloads"), clean), buttonLabel: "Save" });
  if (r.canceled || !r.filePath) return null;
  try { fs.writeFileSync(r.filePath, Buffer.from(bytes)); shell.showItemInFolder(r.filePath); return r.filePath; } catch { return null; }
});

// Updates (Windows): new versions download quietly from the GitHub releases and install when Jobs restarts.
// The Microsoft Store copy is updated by the Store instead.
// (Mac needs a code-signed app to update itself; until then Mac users download the new version.)
function restartToUpdate() { quitting = true; autoUpdater.quitAndInstall(true, true); }
function trayMenu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Jobs", click: show },
    { label: "Reload", click: () => { show(); win?.webContents.reload(); } },
    { label: "Open my Jobs folder", click: () => { const f = load().folder; if (f) shell.openPath(f); else show(); } },
    ...(updateReady ? [{ type: "separator" }, { label: "Restart to update Jobs", click: restartToUpdate }] : []),
    { type: "separator" },
    { label: "Quit Jobs", click: () => { quitting = true; app.quit(); } },
  ]));
}
function startUpdates() {
  if (process.platform !== "win32" || !app.isPackaged || process.windowsStore) return;   // the Store updates its own copy
  autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", (info) => {
    if (updateReady) return;
    updateReady = true; trayMenu();
    const n = new Notification({ title: "A new version of Jobs is ready", body: `Click to restart Jobs and update to ${info?.version || "the new version"}. Or it updates next time Jobs starts.` });
    n.on("click", restartToUpdate); n.show();
  });
  autoUpdater.on("error", () => { /* offline or GitHub busy: try again later */ });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 10_000); setInterval(check, 3600_000);   // every hour (27 Dec, was every four: a new version took too long to turn up)
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.setAppUserModelId("uk.co.xelyon.jobs");
  app.whenReady().then(() => {
    createWindow();
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "build", "tray.png")).resize({ width: 16, height: 16 }));
    tray.setToolTip(`Jobs by Xelyon ${app.getVersion()}`);
    trayMenu();
    tray.on("click", show);
    startWatching(load().folder);
    startUpdates();
  });
  app.on("activate", show);
  app.on("before-quit", () => { quitting = true; computer.stop("Jobs closed."); browser.close(); });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}

// The only things the Your jobs page can ask the desktop app for. No commands; files only in folders the customer added.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("jobsDesktop", {
  notify: (title, body) => ipcRenderer.invoke("jobs:notify", title, body),
  version: () => ipcRenderer.invoke("jobs:version"),
  folder: () => ipcRenderer.invoke("jobs:folder"),
  pickFolder: () => ipcRenderer.invoke("jobs:pick-folder"),
  forgetFolder: () => ipcRenderer.invoke("jobs:forget-folder"),
  openFolder: () => ipcRenderer.invoke("jobs:open-folder"),
  readFile: (name) => ipcRenderer.invoke("jobs:read-file", name),
  onFolderFile: (cb) => ipcRenderer.on("jobs:folder-file", (_e, f) => cb(f)),
  // 5 Dec: the window's own buttons sit in Jobs's top bar ("overlay" on Windows, "inset" on a Mac)
  // 16 Dec: "custom" on Windows: the page draws its own minimise, maximise and close (no black border when maximised)
  frame: process.platform === "win32" ? "custom" : process.platform === "darwin" ? "inset" : "native",
  win: (what) => ipcRenderer.invoke("jobs:win", what),
  onWinState: (cb) => ipcRenderer.on("jobs:win-state", (_e, max) => cb(!!max)),
  titleBar: (color, symbol, height) => ipcRenderer.invoke("jobs:titlebar", color, symbol, height),
  // 5 Dec: this computer's name, folders the customer lets Jobs use, and saving through the Save window
  machine: () => ipcRenderer.invoke("jobs:machine"),
  folders: () => ipcRenderer.invoke("jobs:folders"),
  addFolder: () => ipcRenderer.invoke("jobs:add-folder"),
  removeFolder: (id) => ipcRenderer.invoke("jobs:remove-folder", id),
  listFolder: (id, rel) => ipcRenderer.invoke("jobs:list-folder", id, rel),
  readFrom: (id, rel) => ipcRenderer.invoke("jobs:read-from", id, rel),
  saveFile: (name, bytes) => ipcRenderer.invoke("jobs:save-file", name, bytes),
  // 17 Dec: backing up one folder to the customer's Jobs account (main.js lists and reads it; the website uploads)
  // 17 Dec (Justin: open Windows apps from the Jobs desktop): the computer's own programs, by name, and pages in their own browser
  programs: {
    list: () => ipcRenderer.invoke("jobs:computer-apps"),
    icons: (names) => ipcRenderer.invoke("jobs:computer-icons", names),
    launch: (name) => ipcRenderer.invoke("jobs:app-launch", name),
    web: (url) => ipcRenderer.invoke("jobs:open-web", url),
  },
  backup: {
    folder: () => ipcRenderer.invoke("jobs:backup-folder"),
    pick: () => ipcRenderer.invoke("jobs:backup-pick"),
    media: (on) => ipcRenderer.invoke("jobs:backup-media", on),
    forget: () => ipcRenderer.invoke("jobs:backup-forget"),
    scan: () => ipcRenderer.invoke("jobs:backup-scan"),
    read: (rel) => ipcRenderer.invoke("jobs:backup-read", rel),
    // 17 Dec: several folders (Desktop, Documents, Pictures and others), kept in step as files change
    view: () => ipcRenderer.invoke("jobs:backup-view"),
    known: (keys) => ipcRenderer.invoke("jobs:backup-known", keys),
    remove: (key) => ipcRenderer.invoke("jobs:backup-remove", key),
    onChange: (cb) => { const h = () => cb(); ipcRenderer.on("jobs:backup-changed", h); return () => ipcRenderer.removeListener("jobs:backup-changed", h); },
    // 17 Dec: open the original of a backed-up file in its own program, on this computer
    openLocal: (rel) => ipcRenderer.invoke("jobs:backup-open-local", rel),
  },
  // Jobs using the computer: every step is checked by the app itself (computer.js), and the customer agrees in its own window.
  // 14 Dec: not offered on Linux yet (untested there, and its screen and input tools differ between X11 and Wayland),
  // so the website hides "Use my computer" in the Linux app.
  computer: process.platform === "linux" ? undefined : {
    start: (task, apps) => ipcRenderer.invoke("jobs:computer-start", task, apps),
    apps: () => ipcRenderer.invoke("jobs:computer-apps"),
    icons: (list) => ipcRenderer.invoke("jobs:computer-icons", list),
    shot: () => ipcRenderer.invoke("jobs:computer-shot"),
    act: (a, confirmed) => ipcRenderer.invoke("jobs:computer-act", a, confirmed),
    confirm: (q) => ipcRenderer.invoke("jobs:computer-confirm", q),
    stop: (why) => ipcRenderer.invoke("jobs:computer-stop", why),
    onEnded: (cb) => ipcRenderer.on("jobs:computer-ended", (_e, why) => cb(why)),
  },
  // 13 Dec: Jobs' browser as a real window on this computer (browser.js). The server decides each step and keeps the rules.
  browser: {
    run: (req) => ipcRenderer.invoke("jobs:browser-run", req),
    show: (url) => ipcRenderer.invoke("jobs:browser-show", url),
    // 13 Dec: inside the panel (where it is, in CSS pixels; null to hide it) or in a window of its own
    dock: (rect) => ipcRenderer.invoke("jobs:browser-dock", rect),
    mode: (m) => ipcRenderer.invoke("jobs:browser-mode", m),
    onMode: (cb) => ipcRenderer.on("jobs:browser-mode", (_e, m) => cb(m)),
    state: () => ipcRenderer.invoke("jobs:browser-state"),
    close: () => ipcRenderer.invoke("jobs:browser-close"),
    forget: () => ipcRenderer.invoke("jobs:browser-forget"),
    onClosed: (cb) => ipcRenderer.on("jobs:browser-closed", () => cb()),
  },
});

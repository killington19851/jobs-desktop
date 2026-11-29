// The only things the Your jobs page can ask the desktop app for. No file system, no commands.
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
});

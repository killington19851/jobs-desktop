// The "Jobs is using your computer" bar: its only power is Stop.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bar", { stop: () => ipcRenderer.send("jobs:computer-stop") });

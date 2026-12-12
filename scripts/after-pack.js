// 12 Dec (Justin: "It shows electron now in the task manager and not jobs"). Windows reads an app's name and icon from the
// program file itself. electron-builder's own step for that (signAndEditExecutable) is off, so Jobs.exe kept Electron's
// details. This stamps Jobs's name, company, version and icon into it with rcedit, without the code-signing tools.
const path = require("path");
exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== "win32") return;
  const { rcedit } = (() => { const m = require("rcedit"); return typeof m === "function" ? { rcedit: m } : m; })();
  const info = ctx.packager.appInfo, exe = path.join(ctx.appOutDir, `${info.productFilename}.exe`);
  await rcedit(exe, {
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    "file-version": info.version, "product-version": info.version,
    "version-string": { FileDescription: "Jobs", ProductName: "Jobs", CompanyName: "Xelyon", LegalCopyright: "Xelyon, a trading name of Justin Boger", OriginalFilename: `${info.productFilename}.exe`, InternalName: "Jobs" },
  });
  console.log(`Stamped Jobs's name and icon into ${path.basename(exe)} (${info.version})`);
};

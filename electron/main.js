// Fatewright desktop app: its own window (one per person, like Discord), a menu bar, a tray icon so friends
// stay connected while the window is closed, and updates from GitHub Releases (electron-updater).
// The server is the same server.js, running inside the app; your data stays in your data folder.
"use strict";
const { app, BrowserWindow, Menu, Tray, shell, dialog, Notification, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.FATE_PORT) || 7420;
const URL = `http://localhost:${PORT}/`;
const ICON = path.join(ROOT, "public", "icon.ico");

app.setAppUserModelId("com.fatewright.app");
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

let win = null, tray = null, quitting = false, toldAboutTray = false;

// ------------------------------------------------------------------ where your data lives
// userData/data-folder.txt can point at an existing Fatewright data folder (keeps OneDrive backups and
// everything made before the app). Without it the data goes in the app's own folder.
function dataFolder() {
  if (process.env.FATE_DATA) return process.env.FATE_DATA;
  const pointer = path.join(app.getPath("userData"), "data-folder.txt");
  if (fs.existsSync(pointer)) {
    const p = fs.readFileSync(pointer, "utf8").trim();
    if (p && fs.existsSync(p)) return p;
  }
  return path.join(app.getPath("userData"), "data");
}

// ------------------------------------------------------------------ updates from GitHub
const updates = { checked: 0, latest: "", current: app.getVersion(), available: false, ready: false, notes: "", url: "", error: "", installing: false, progress: 0 };
let autoUpdater = null;
function setupUpdates() {
  if (!app.isPackaged) { updates.error = "updates come with the installed app (this is a developer copy)"; return; }
  try { ({ autoUpdater } = require("electron-updater")); } catch (e) { updates.error = `the updater didn't load (${e.message})`; return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => { updates.error = ""; });
  autoUpdater.on("update-available", (i) => Object.assign(updates, { checked: Date.now(), latest: i.version, available: true, notes: String(i.releaseNotes || "").replace(/<[^>]+>/g, "").slice(0, 4000) }));
  autoUpdater.on("update-not-available", (i) => Object.assign(updates, { checked: Date.now(), latest: i.version, available: false }));
  autoUpdater.on("download-progress", (p) => { updates.progress = Math.round(p.percent || 0); });
  autoUpdater.on("update-downloaded", (i) => {
    Object.assign(updates, { ready: true, available: true, latest: i.version, progress: 100 });
    if (win) win.webContents.executeJavaScript(`window.fwUpdateReady && window.fwUpdateReady(${JSON.stringify(i.version)})`).catch(() => {});
    if (Notification.isSupported()) new Notification({ title: "Fatewright update ready", body: `Version ${i.version} installs when you restart Fatewright.`, icon: ICON }).show();
    buildMenu();
  });
  autoUpdater.on("error", (e) => { updates.error = `couldn't update (${String(e && e.message || e).split("\n")[0]})`; });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000);
  setInterval(check, 6 * 3600 * 1000);
}
// what server.js's update routes answer inside the app (updater.js hands over to this)
global.fwElectron = {
  state: () => ({ ...updates, current: app.getVersion() }),
  check: async () => { if (autoUpdater) { try { await autoUpdater.checkForUpdates(); } catch (e) { updates.error = String(e.message || e); } } return { ...updates }; },
  install: async () => {
    if (!autoUpdater) return { ok: false, error: updates.error || "updates need the installed app" };
    if (updates.ready) {
      const guests = await connectedGuestCount();
      if (guests) {
        const options = {
          type: "warning", title: "Restart Fatewright?",
          message: `Restart to install Fatewright ${updates.latest}?`,
          detail: `${guests} ${guests === 1 ? "guest is" : "guests are"} connected and will be disconnected.`,
          buttons: ["Restart now", "Later"], defaultId: 1, cancelId: 1,
        };
        const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
        if (result.response !== 0) return { ok: false, cancelled: true };
      }
      quitting = true; setTimeout(() => autoUpdater.quitAndInstall(false, true), 400); return { ok: true, restarting: true, to: updates.latest };
    }
    updates.installing = true; autoUpdater.downloadUpdate().catch(() => {}); return { ok: true, downloading: true };
  },
  restart: () => { quitting = true; app.relaunch(); app.exit(0); },
};

// ------------------------------------------------------------------ the server
function alreadyRunning() {
  return new Promise((resolve) => {
    const req = http.get(`${URL}api/version`, { timeout: 800 }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        try { const v = JSON.parse(data); resolve(res.statusCode === 200 && typeof v.version === "number" && typeof v.project === "string"); }
        catch { resolve(false); }
      });
    });
    req.on("error", () => resolve(false)); req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}
function connectedGuestCount() {
  return new Promise((resolve) => {
    const req = http.get(`${URL}api/guests`, { timeout: 1200 }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        try { const body = JSON.parse(data); resolve((body.online || []).filter((p) => p.role !== "host").length); }
        catch { resolve(0); }
      });
    });
    req.on("error", () => resolve(0));
    req.on("timeout", () => { req.destroy(); resolve(0); });
  });
}
async function startServer() {
  if (await alreadyRunning()) return true; // a Fatewright started some other way is already up: use it
  process.env.FATE_DATA = dataFolder();
  process.env.FATE_BIN = path.join(app.getPath("userData"), "bin");
  fs.mkdirSync(process.env.FATE_DATA, { recursive: true });
  try {
    await new Promise((resolve, reject) => {
      global.fwServerStarted = () => { global.fwServerStarted = null; global.fwServerError = null; resolve(); };
      global.fwServerError = (e) => { global.fwServerStarted = null; global.fwServerError = null; reject(e); };
      try { require(path.join(ROOT, "server.js")); } catch (e) { reject(e); }
    });
  } catch (e) {
    const reason = e.code === "EADDRINUSE"
      ? `Port ${PORT} is already being used by another app. Close that app and start Fatewright again.`
      : `Fatewright couldn't start its local server: ${e.message || e}`;
    dialog.showErrorBox("Fatewright couldn't start", reason);
    app.quit();
    return false;
  }
  return true;
}

// ------------------------------------------------------------------ the window
function go(js) { show(); if (win) win.webContents.executeJavaScript(js).catch(() => {}); }
function show() { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 380, minHeight: 520, show: false, backgroundColor: "#141219", icon: ICON, title: "Fatewright",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  win.once("ready-to-show", () => win.show());
  win.loadURL(URL);
  // links to other sites (YouTube, GitHub, Roblox) open in your browser, not inside Fatewright
  win.webContents.setWindowOpenHandler(({ url }) => { if (!url.startsWith(URL)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(URL)) { e.preventDefault(); shell.openExternal(url); } });
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault(); win.hide(); // friends on your link stay connected; quit from the tray or File › Quit
    if (!toldAboutTray && Notification.isSupported()) { toldAboutTray = true; new Notification({ title: "Fatewright is still running", body: "It stays in the tray so friends can keep working. Right-click the tray icon to quit.", icon: ICON }).show(); }
  });
}

// ------------------------------------------------------------------ menu bar (every command, with its shortcut)
function buildMenu() {
  const ws = (id) => `window.goWorkspace ? goWorkspace(${JSON.stringify(id)}) : (location.hash = ${JSON.stringify(id === "home" ? "dashboard" : id)})`;
  const page = (hash) => `location.hash = ${JSON.stringify(hash)}`;
  const template = [
    { label: "File", submenu: [
      { label: "Games", accelerator: "CmdOrCtrl+Shift+G", click: () => go(page("games")) },
      { label: "Settings", accelerator: "CmdOrCtrl+,", click: () => go(page("settings")) },
      { type: "separator" },
      { label: "Open data folder", click: () => shell.openPath(process.env.FATE_DATA || dataFolder()) },
      { type: "separator" },
      { label: "Close window", accelerator: "CmdOrCtrl+W", click: () => win && win.close() },
      { label: "Quit Fatewright", accelerator: "CmdOrCtrl+Q", click: () => { quitting = true; app.quit(); } },
    ] },
    // the page handles Ctrl+Z / Ctrl+Y itself (undo of your last change), so these only show the shortcut
    { label: "Edit", submenu: [
      { label: "Undo", accelerator: "CmdOrCtrl+Z", registerAccelerator: false, click: () => go("window.undo && undo()") },
      { label: "Redo", accelerator: "CmdOrCtrl+Y", registerAccelerator: false, click: () => go("window.redo && redo()") },
      { type: "separator" },
      { role: "cut", registerAccelerator: false }, { role: "copy", registerAccelerator: false }, { role: "paste", registerAccelerator: false }, { role: "selectAll", registerAccelerator: false },
    ] },
    { label: "View", submenu: [
      { label: "Home", accelerator: "CmdOrCtrl+1", click: () => go(ws("home")) },
      { label: "Story", accelerator: "CmdOrCtrl+2", click: () => go(ws("story")) },
      { label: "World", accelerator: "CmdOrCtrl+3", click: () => go(ws("world")) },
      { label: "Balance", accelerator: "CmdOrCtrl+4", click: () => go(ws("balance")) },
      { label: "Design", accelerator: "CmdOrCtrl+5", click: () => go(ws("design")) },
      { type: "separator" },
      { role: "reload" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" },
      ...(app.isPackaged ? [] : [{ role: "toggleDevTools" }]),
    ] },
    { label: "Window", submenu: [{ role: "minimize" }, { label: "Bring Fatewright to front", click: show }] },
    { label: "Help", submenu: [
      { label: "Fatewright help", accelerator: "F1", click: () => go(page("help")) },
      { label: updates.ready ? `Restart to install ${updates.latest}` : "Check for updates", click: async () => {
        if (updates.ready) return global.fwElectron.install();
        const s = await global.fwElectron.check();
        dialog.showMessageBox(win, { type: "info", title: "Updates", message: s.error ? s.error : s.available ? `Version ${s.latest} is downloading. It installs when you restart.` : `You have the newest version (${app.getVersion()}).` });
      } },
      { label: `About Fatewright ${app.getVersion()}`, click: () => go(page("settings")) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  if (tray) tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Fatewright", click: show },
    ...(updates.ready ? [{ label: `Restart to install ${updates.latest}`, click: () => global.fwElectron.install() }] : []),
    { type: "separator" },
    { label: "Quit Fatewright", click: () => { quitting = true; app.quit(); } },
  ]));
}

app.on("second-instance", show); // opening Fatewright again brings this window to the front
app.on("before-quit", () => { quitting = true; });
app.whenReady().then(async () => {
  setupUpdates();
  if (!await startServer()) return;
  if (process.env.FATE_SMOKE) { // test run: is the server up inside the app? (no window, no tray)
    const up = await alreadyRunning();
    console.log(`FATE_SMOKE server=${up} data=${process.env.FATE_DATA} updates=${JSON.stringify(global.fwElectron.state())}`);
    quitting = true; app.exit(up ? 0 : 1); return;
  }
  tray = new Tray(nativeImage.createFromPath(ICON));
  tray.setToolTip("Fatewright");
  tray.on("click", show);
  buildMenu();
  createWindow();
});
app.on("window-all-closed", (e) => { /* stays in the tray */ });

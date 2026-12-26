// Auto-updates from GitHub Releases (free). The app checks <owner>/<repo>'s latest release; if it's newer
// than this copy, it can download the Fatewright-<version>.zip asset, keep a copy of the current app files
// (data/app-backups/<version>), copy the new files over (never the data folder), and restart itself.
// Publishing a release: tools/release.js.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

const ROOT = __dirname;
const current = () => JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const newer = (a, b) => { const x = String(a).replace(/^v/, "").split(".").map(Number), y = String(b).replace(/^v/, "").split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) > (y[i] || 0)) return true; if ((x[i] || 0) < (y[i] || 0)) return false; } return false; };
let state = { checked: 0, latest: "", current: current(), available: false, notes: "", url: "", error: "", installing: false };

async function check(repo) {
  state.current = current();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "")) return (state = { ...state, error: "set the GitHub repo first (owner/name)", available: false });
  try {
    const r = await fetch(`${process.env.FATE_UPDATE_API || "https://api.github.com"}/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Fatewright-updater" } });
    if (r.status === 404) return (state = { ...state, checked: Date.now(), error: "no releases yet (or the repo is private)", available: false });
    if (!r.ok) return (state = { ...state, checked: Date.now(), error: `GitHub answered ${r.status}`, available: false });
    const rel = await r.json();
    const asset = (rel.assets || []).find((a) => /^Fatewright-.*\.zip$/i.test(a.name));
    const latest = String(rel.tag_name || "").replace(/^v/, "");
    state = { ...state, checked: Date.now(), latest, notes: String(rel.body || "").slice(0, 4000), url: asset ? asset.browser_download_url : "", page: rel.html_url, error: asset ? "" : "the latest release has no Fatewright zip", available: !!asset && newer(latest, state.current) };
  } catch (e) { state = { ...state, checked: Date.now(), error: `couldn't reach GitHub (${e.message})`, available: false }; }
  return state;
}

const SKIP = new Set(["data", "bin", "dist", ".git", "node_modules"]);
function copyOver(from, to, { skipLocked = true } = {}) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { fs.mkdirSync(b, { recursive: true }); copyOver(a, b, { skipLocked }); }
    else { try { fs.copyFileSync(a, b); } catch (err) { if (!skipLocked) throw err; /* e.g. node.exe in use: keep the running one */ } }
  }
}

async function install(dataDir) {
  if (!state.available || !state.url) throw new Error("no update to install");
  state.installing = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-update-"));
  try {
    const r = await fetch(state.url, { headers: { "User-Agent": "Fatewright-updater" }, redirect: "follow" });
    if (!r.ok) throw new Error(`download failed (${r.status})`);
    const zip = path.join(tmp, "update.zip");
    fs.writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
    const out = path.join(tmp, "new");
    if (process.platform === "win32") execFileSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${out}' -Force`]);
    else execFileSync("unzip", ["-q", zip, "-d", out]);
    const pkgFile = path.join(out, "package.json");
    if (!fs.existsSync(pkgFile) || !fs.existsSync(path.join(out, "server.js"))) throw new Error("the download isn't a Fatewright release");
    const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
    if (!/fatewright/i.test(pkg.name || "")) throw new Error("the download isn't a Fatewright release");
    const backup = path.join(dataDir, "app-backups", state.current);
    fs.mkdirSync(backup, { recursive: true });
    copyOver(ROOT, backup);
    copyOver(out, ROOT);
    return { ok: true, from: state.current, to: pkg.version, backup };
  } finally {
    state.installing = false;
    setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 2000);
  }
}

// Starts a fresh copy of the server once this one has let go of the port, then exits.
function restart() {
  const relaunch = `setTimeout(() => { require("child_process").spawn(process.argv[1], [process.argv[2]], { cwd: process.argv[3], detached: true, stdio: "ignore", env: process.env }).unref(); }, 1500);`;
  spawn(process.execPath, ["-e", relaunch, process.execPath, path.join(ROOT, "server.js"), ROOT], { detached: true, stdio: "ignore", env: process.env }).unref();
  setTimeout(() => process.exit(0), 300);
}

// Inside the desktop app, updates come from GitHub through the app itself (electron-updater): same routes, its answers.
const E = () => global.fwElectron;
module.exports = {
  check: (repo) => (E() ? E().check() : check(repo)),
  install: (dataDir) => (E() ? E().install() : install(dataDir)),
  restart: () => (E() ? E().restart() : restart()),
  state: () => (E() ? E().state() : state),
  newer, current,
};

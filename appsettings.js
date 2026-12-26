// App-wide settings (this PC's host): data/settings.json. Personal look (theme, background...) lives in
// each browser's localStorage instead, so a friend's choices don't change yours.
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./core.js");

const FILE = path.join(DATA_DIR, "settings.json");
const DEFAULTS = {
  startScreen: "home",        // home | last (open the last project straight away)
  autoInstallPlugin: true,    // (old switch, kept for old settings files)
  pluginInstall: "always",    // always | ask | never: the Studio plugin on app start
  joinApproval: true,         // people with a code wait until the host lets them in
  backupFolder: "",           // extra copies of every game, e.g. on another drive (empty = off)
  backupEvery: "off",         // off | 1h | 6h | 24h
  backupCopies: 10,           // how many extra copies to keep there
  networkMode: "both",        // both (Wi-Fi + online link) | online (only the masked online link reaches this PC)
  updateRepo: "",             // GitHub owner/name whose Releases hold new versions (empty = no update checks)
  updateCheck: true,          // look for a new version on start and every 12 hours
  studioPath: "",             // empty = find Roblox Studio by itself
  testPlaceTemplate: "baseplate",
  backupsKept: 40,
  checkLinks: true,
};

let cache = null;
function get() {
  if (cache) return { ...cache };
  try { cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch { cache = { ...DEFAULTS }; }
  if (cache.autoInstallPlugin === false && !("pluginInstall" in JSON.parse(safeRead() || "{}"))) cache.pluginInstall = "never";
  return { ...cache };
}
function safeRead() { try { return fs.readFileSync(FILE, "utf8"); } catch { return ""; } }
function set(changes) {
  const next = { ...get() };
  for (const k of Object.keys(DEFAULTS)) if (k in changes) next[k] = typeof DEFAULTS[k] === "boolean" ? !!changes[k] : typeof DEFAULTS[k] === "number" ? Math.max(1, Math.min(500, Number(changes[k]) || DEFAULTS[k])) : String(changes[k]).slice(0, 400);
  if (!["always", "ask", "never"].includes(next.pluginInstall)) next.pluginInstall = "always";
  if (!["off", "1h", "6h", "24h"].includes(next.backupEvery)) next.backupEvery = "off";
  if (!["home", "last"].includes(next.startScreen)) next.startScreen = "home";
  if (!["both", "online"].includes(next.networkMode)) next.networkMode = "both";
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  cache = next;
  return { ...next };
}
module.exports = { get, set, DEFAULTS };

// Puts the Fatewright plugin into Roblox Studio's plugins folder every time the app starts (and updates
// it when the app has a newer one), so nobody installs anything by hand. Studio loads new plugins when it
// starts, so the first time it needs a restart. Removes the old "Karma Ledger" plugin (this app's old name).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const SOURCE = path.join(__dirname, "roblox", "Fatewright.rbxm");
const OLD = ["KarmaLedger.rbxm"];

function pluginsDir() {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Roblox", "Plugins");
  if (process.platform === "darwin") return path.join(os.homedir(), "Documents", "Roblox", "Plugins");
  return null; // no Roblox Studio on Linux
}

const hash = (f) => crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");
let last = { installed: false, updated: false, path: "", message: "not checked yet" };

function install() {
  if (process.env.FATE_NO_PLUGIN) return (last = { installed: false, updated: false, path: "", message: "skipped (test run)" });
  const dir = pluginsDir();
  if (!dir) return (last = { installed: false, updated: false, path: "", message: "Roblox Studio isn't available on this system" });
  if (!fs.existsSync(SOURCE)) return (last = { installed: false, updated: false, path: "", message: "the plugin file is missing from the app folder (roblox/Fatewright.rbxm)" });
  try {
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, "Fatewright.rbxm");
    for (const o of OLD) { const f = path.join(dir, o); if (fs.existsSync(f)) fs.unlinkSync(f); }
    const had = fs.existsSync(target);
    if (had && hash(target) === hash(SOURCE)) return (last = { installed: true, updated: false, path: target, message: "installed and up to date" });
    fs.copyFileSync(SOURCE, target);
    return (last = { installed: true, updated: true, path: target, message: had ? "updated (restart Roblox Studio to load the new version)" : "installed (restart Roblox Studio once to load it)" });
  } catch (e) {
    return (last = { installed: false, updated: false, path: "", message: `couldn't install: ${e.message}` });
  }
}

// Without installing: is the plugin in Studio, and is it the app's current one?
function check() {
  const dir = pluginsDir();
  const target = dir ? path.join(dir, "Fatewright.rbxm") : "";
  const installed = !!target && fs.existsSync(target);
  const upToDate = installed && fs.existsSync(SOURCE) && hash(target) === hash(SOURCE);
  return { installed, upToDate, path: target, updateReady: fs.existsSync(SOURCE) && !upToDate };
}
const VERSION = "1.6.1"; // the plugin build that ships with this app (the plugin reports its own in x-fate-plugin)

module.exports = { install, check, VERSION, state: () => ({ ...last, ...check() }), pluginsDir };

// Builds the portable release: dist/Fatewright/ (+ dist/Fatewright-<version>.zip).
// Includes node.exe, so people don't need to install anything: unzip, double-click "Start Fatewright".
// Your own world (data/) is NOT included: new users start with the example world.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const OUT = path.join(ROOT, "dist", "Fatewright");
const ZIP = path.join(ROOT, "dist", `Fatewright-${pkg.version}.zip`);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const copy = (rel) => {
  const from = path.join(ROOT, rel), to = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
};
for (const f of ["core.js", "server.js", "mcp.js", "history.js", "exports.js", "ai.js", "online.js", "seed.js", "scan.js", "luauparse.js", "plugin.js", "combat.js", "writeback.js", "appsettings.js", "studio.js", "gametemplates.js", "guests.js", "profiles.js", "updater.js", "shield.js", "package.json", "launcher.ps1", "public", "skill", "roblox/StoryRuntime.luau", "roblox/Fatewright.rbxm"]) copy(f);
fs.copyFileSync(process.execPath, path.join(OUT, "node.exe"));
fs.writeFileSync(path.join(OUT, "Start Fatewright.bat"), `@echo off
rem Fatewright: one window, like Discord. Starts the app if needed and brings the open window to the front.
cd /d "%~dp0"
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0launcher.ps1" -Node "%~dp0node.exe"
`);
fs.writeFileSync(path.join(OUT, "READ ME.txt"), `Fatewright ${pkg.version}
Plan a game story where the world remembers what the player did, what they didn't do, and what followed.

1. Double-click "Start Fatewright".
2. Roblox: the app installs its Studio plugin by itself. Restart Roblox Studio once, then open your game.
3. Friends: press Share in the app, then "Invite a friend online" and send them the link.

Your work is saved in the "data" folder next to this file. Keep it when you update.
`);
fs.rmSync(ZIP, { force: true });
execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${OUT}\\*' -DestinationPath '${ZIP}'`], { stdio: "inherit" });
console.log(`built ${OUT}\nzip   ${ZIP} (${(fs.statSync(ZIP).size / 1e6).toFixed(1)} MB)`);

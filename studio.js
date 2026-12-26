// Roblox Studio on this PC: finds it, and makes + opens a test place (a Baseplate .rbxlx) for a project.
// The place is unpublished, so the plugin finds its project by the file name (world.meta.testPlaces).
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

function find(custom) {
  if (custom && fs.existsSync(custom)) return custom;
  if (process.platform === "win32") {
    const dir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Roblox", "Versions");
    if (!fs.existsSync(dir)) return "";
    const found = fs.readdirSync(dir).map((v) => path.join(dir, v, "RobloxStudioBeta.exe")).filter((f) => fs.existsSync(f));
    found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return found[0] || "";
  }
  if (process.platform === "darwin") { const app = "/Applications/RobloxStudio.app"; return fs.existsSync(app) ? app : ""; }
  return "";
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
function cframe(x, y, z) { return `<CoordinateFrame name="CFrame"><X>${x}</X><Y>${y}</Y><Z>${z}</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame>`; }

// A Baseplate place: a 512x20x512 floor and a spawn. Studio fills in every other service itself.
function baseplate(note) {
  return `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">
<Item class="Workspace" referent="RBX0"><Properties><string name="Name">Workspace</string></Properties>
<Item class="Part" referent="RBX1"><Properties><string name="Name">Baseplate</string><bool name="Anchored">true</bool><bool name="Locked">true</bool>${cframe(0, -10, 0)}<Vector3 name="size"><X>512</X><Y>20</Y><Z>512</Z></Vector3><Color3uint8 name="Color3uint8">4284572001</Color3uint8></Properties></Item>
<Item class="SpawnLocation" referent="RBX2"><Properties><string name="Name">SpawnLocation</string><bool name="Anchored">true</bool>${cframe(0, 0.5, 0)}<Vector3 name="size"><X>12</X><Y>1</Y><Z>12</Z></Vector3></Properties></Item>
</Item>
<Item class="ReplicatedStorage" referent="RBX3"><Properties><string name="Name">ReplicatedStorage</string></Properties>
<Item class="StringValue" referent="RBX4"><Properties><string name="Name">FatewrightTestPlace</string><string name="Value">${esc(note)}</string></Properties></Item>
</Item>
</roblox>`;
}

// Makes <dir>/<name>.rbxlx and opens it in Studio. Returns { file, launched, studio }.
function newTestPlace(dir, name, { studioPath = "", note = "" } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(name).replace(/[^\w -]+/g, "").trim().slice(0, 60) || "Test place";
  let file = path.join(dir, `${safe}.rbxlx`), n = 2;
  while (fs.existsSync(file)) file = path.join(dir, `${safe} ${n++}.rbxlx`);
  fs.writeFileSync(file, baseplate(note));
  const exe = process.env.FATE_NO_STUDIO ? "" : find(studioPath);
  if (!exe) return { file, name: path.basename(file, ".rbxlx"), launched: false, studio: "" };
  const child = process.platform === "darwin" ? spawn("open", ["-a", exe, file], { detached: true, stdio: "ignore" }) : spawn(exe, [file], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
  return { file, name: path.basename(file, ".rbxlx"), launched: true, studio: exe };
}

function openFile(file, studioPath) {
  const exe = find(studioPath);
  if (!exe || !fs.existsSync(file)) return false;
  const child = process.platform === "darwin" ? spawn("open", ["-a", exe, file], { detached: true, stdio: "ignore" }) : spawn(exe, [file], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
  return true;
}

module.exports = { find, newTestPlace, openFile, baseplate };

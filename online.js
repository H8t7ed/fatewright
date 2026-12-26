// "Invite a friend online": one click gives an internet link to this app, with no account and no router
// setup. It uses Cloudflare's free Quick Tunnel (cloudflared), downloaded once into bin/ the first time
// the host presses the button. Guests coming through it still need the session code (the invite link
// carries it). Stops when the host presses Stop or closes the app.
"use strict";
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const BIN = process.env.FATE_BIN ? path.resolve(process.env.FATE_BIN) : path.join(__dirname, "bin"); // the desktop app keeps downloaded tools in its own folder
const EXE = path.join(BIN, process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
const DOWNLOAD = {
  win32: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
  linux: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
  darwin: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz",
};

const state = { status: "off", url: "", error: "", log: [] };
let child = null;

async function ensureTool() {
  if (fs.existsSync(EXE)) return;
  const url = DOWNLOAD[process.platform];
  if (!url || process.platform === "darwin") throw new Error("Automatic setup works on Windows and Linux. On a Mac, install cloudflared with Homebrew.");
  state.status = "downloading";
  fs.mkdirSync(BIN, { recursive: true });
  const r = await fetch(url, { redirect: "follow" });
  if (!r.ok) throw new Error(`couldn't download the connection tool (${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(EXE + ".part", buf);
  fs.renameSync(EXE + ".part", EXE);
  if (process.platform !== "win32") fs.chmodSync(EXE, 0o755);
}

async function start(port) {
  if (child) return state;
  state.error = "";
  state.url = "";
  try {
    await ensureTool();
  } catch (e) {
    state.status = "error";
    state.error = e.message;
    return state;
  }
  state.status = "starting";
  child = spawn(EXE, ["tunnel", "--url", `http://localhost:${port}`, "--no-autoupdate"], { windowsHide: true });
  const onData = (d) => {
    const text = d.toString();
    state.log = [...state.log, ...text.split("\n").filter(Boolean)].slice(-30);
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(text);
    if (m && !state.url) { state.url = m[0]; state.status = "on"; }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code) => {
    child = null;
    if (state.status !== "off") { state.status = code ? "error" : "off"; if (code) state.error = `the connection closed (code ${code})`; }
    state.url = "";
  });
  return state;
}

function stop() {
  state.status = "off";
  state.url = "";
  if (child) { child.kill(); child = null; }
  return state;
}

process.on("exit", stop);
process.on("SIGINT", () => { stop(); process.exit(0); });

module.exports = { start, stop, state };

// End-to-end test of auto-updates on copies of the app: a fake GitHub (on this PC) offers 1.0.1, the
// "installed" 1.0.0 copy checks, downloads, installs and restarts itself. Run after tools/package.js.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const { spawn, execFileSync } = require("child_process");
const assert = require("assert");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = path.join(__dirname, "..", "dist", "Fatewright");
if (!fs.existsSync(dist)) { console.log("build it first: node tools/package.js"); process.exit(2); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-upd-"));
const A = path.join(tmp, "installed"), B = path.join(tmp, "next"), data = path.join(tmp, "data");
fs.cpSync(dist, A, { recursive: true, filter: (s) => !/node\.exe$/.test(s) });
fs.cpSync(dist, B, { recursive: true, filter: (s) => !/node\.exe$/.test(s) });
const pkg = JSON.parse(fs.readFileSync(path.join(B, "package.json"), "utf8"));
const from = pkg.version, to = from.replace(/\d+$/, (n) => String(Number(n) + 1));
pkg.version = to; fs.writeFileSync(path.join(B, "package.json"), JSON.stringify(pkg, null, 2));
fs.writeFileSync(path.join(B, "public", "NEW.txt"), "new version");
const zip = path.join(tmp, `Fatewright-${to}.zip`);
execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${B}\\*' -DestinationPath '${zip}'`]);
const gh = http.createServer((req, res) => {
  if (req.url === "/repos/me/fw/releases/latest") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ tag_name: `v${to}`, body: "Test notes", html_url: "x", assets: [{ name: `Fatewright-${to}.zip`, browser_download_url: "http://127.0.0.1:7461/dl.zip" }] })); }
  if (req.url === "/dl.zip") { res.writeHead(200, { "Content-Type": "application/zip" }); return fs.createReadStream(zip).pipe(res); }
  res.writeHead(404); res.end();
}).listen(7461);
const APP = "http://127.0.0.1:7462";
const api = async (m, p, b) => (await fetch(APP + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json();
(async () => {
  const env = { ...process.env, FATE_PORT: "7462", FATE_HOST: "127.0.0.1", FATE_DATA: data, FATE_NO_PLUGIN: "1", FATE_UPDATE_API: "http://127.0.0.1:7461" };
  spawn(process.execPath, [path.join(A, "server.js")], { env, stdio: "ignore", detached: true }).unref();
  for (let i = 0; i < 40; i++) { try { await api("GET", "/api/version"); break; } catch { await sleep(250); } }
  await api("PUT", "/api/settings", { updateRepo: "me/fw" });
  const c = await api("POST", "/api/update/check", {});
  assert.ok(c.available && c.latest === to, `update found: ${JSON.stringify(c)}`);
  const before = fs.readdirSync(path.join(data, "projects"));
  const r = await api("POST", "/api/update/install", {});
  assert.ok(r.ok, `installed: ${JSON.stringify(r)}`);
  let v = "";
  for (let i = 0; i < 40 && v !== to; i++) { await sleep(500); try { v = (await api("GET", "/api/app")).version; } catch { /* restarting */ } }
  assert.strictEqual(v, to, "the app restarted on the new version");
  assert.ok(fs.existsSync(path.join(A, "public", "NEW.txt")), "new files are in");
  assert.deepStrictEqual(fs.readdirSync(path.join(data, "projects")), before, "games untouched");
  assert.ok(fs.existsSync(path.join(data, "app-backups", from, "server.js")), "the old version is kept");
  console.log(`update ${from} -> ${to}: found, downloaded, installed, restarted; data untouched; old version kept`);
  // stop the restarted server (it holds port 7462)
  try { if (process.platform === "win32") execFileSync("powershell", ["-NoProfile", "-Command", "Get-NetTCPConnection -LocalPort 7462 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"]); } catch { /* already stopped */ }
  gh.close();
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Windows still holds it: it is in the temp folder */ } }, 2000);
  console.log("update test passed");
})().catch((e) => { console.error("FAIL", e.message); try { execFileSync("powershell", ["-NoProfile", "-Command", "Get-NetTCPConnection -LocalPort 7462 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"]); } catch {} gh.close(); process.exitCode = 1; });

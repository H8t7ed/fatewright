// Local HTTP flow for first approval, account claim, and sign-in from a fresh device.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const port = 17520 + Math.floor(Math.random() * 300);
const data = fs.mkdtempSync(path.join(os.tmpdir(), "fatewright-account-api-"));
const root = path.join(__dirname, "..");
const packaged = process.env.FATE_TEST_DIST === "1";
const appRoot = packaged ? path.join(root, "dist", "Fatewright") : root;
const executable = packaged ? path.join(appRoot, "node.exe") : process.execPath;
const app = spawn(executable, [path.join(appRoot, "server.js")], { cwd: appRoot, env: { ...process.env, FATE_PORT: String(port), FATE_HOST: "127.0.0.1", FATE_DATA: data, FATE_CODE: "ABC123", FATE_VIEW_CODE: "DEF456", FATE_SUGGEST_CODE: "GHI789", FATE_NO_PLUGIN: "1" }, stdio: "ignore" });
const base = `http://127.0.0.1:${port}`;
const guest = "1234567890abcdef12345678";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const request = async (method, route, body, headers = {}) => {
  const response = await fetch(base + route, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
};
const guestHeaders = { "x-fate-code": "ABC123", "x-fate-guest": guest, "x-fate-name": "Tester", "x-forwarded-for": "203.0.113.7" };

(async () => {
  try {
    let hello;
    for (let i = 0; i < 60; i++) { try { hello = await request("GET", "/api/hello", undefined, guestHeaders); break; } catch { await sleep(200); } }
    assert.strictEqual(hello.status, 200);
    assert.strictEqual(hello.body.pending, true, "first use waits for host approval");
    const approved = await request("POST", "/api/guests/decide", { token: guest, role: "editor" });
    assert.strictEqual(approved.status, 200);
    const claim = await request("POST", "/api/account/claim", { username: "FateTester", password: "long-test-password" }, guestHeaders);
    assert.strictEqual(claim.status, 200, JSON.stringify(claim.body));
    const login = await request("POST", "/api/account/login", { username: "fatetester", password: "long-test-password" }, { "x-forwarded-for": "203.0.113.8" });
    assert.strictEqual(login.status, 200, JSON.stringify(login.body));
    assert.strictEqual(login.body.token, guest, "new device gets the existing approved identity");
    const sessionHeaders = { "x-fate-guest": login.body.token, "x-fate-name": "Tester", "x-forwarded-for": "203.0.113.8" };
    const restored = await request("GET", "/api/hello", undefined, sessionHeaders);
    assert.strictEqual(restored.body.role, "editor");
    const screenshotDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS5kAAAAASUVORK5CYII=";
    const filed = await request("POST", "/api/playtests", { title: "UI test", steps: "Open the menu, then click Save.", device: "Windows test", screenshotDataUrl }, sessionHeaders);
    assert.strictEqual(filed.status, 200, JSON.stringify(filed.body));
    assert.strictEqual(filed.body.report.version, "1.2.0");
    assert.ok(filed.body.report.screenshot);
    const listed = await request("GET", "/api/playtests", undefined, sessionHeaders);
    assert.strictEqual(listed.body[0].title, "UI test");
    const resolved = await request("POST", "/api/playtests/status", { id: filed.body.report.id, status: "resolved" }, sessionHeaders);
    assert.strictEqual(resolved.body.report.status, "resolved");
    console.log("account/playtest API test passed: password-only access restore, screenshot report and resolution");
  } finally {
    app.kill();
    await sleep(250);
    fs.rmSync(data, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });

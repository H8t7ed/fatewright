// Account identity checks: approval, password verification, username uniqueness and saved access.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fatewright-guests-"));
process.env.FATE_DATA = dir;
let guests = require("../guests.js");
try {
  const project = "test-game";
  const token = "1234567890abcdef12345678";
  assert.strictEqual(guests.resolve("editor", token, "Tester", true, project), "pending");
  guests.decide(token, "editor", project);
  assert.deepStrictEqual(guests.claimAccount(token, "Tester_One", "a-long-test-password", project, "editor"), { username: "tester_one" });
  assert.strictEqual(guests.loginAccount("tester_one", "wrong-password"), null);
  assert.strictEqual(guests.loginAccount("tester_one", "a-long-test-password").token, token);
  assert.throws(() => guests.claimAccount("1234567890abcdef12345679", "tester_one", "another-long-password", project, "editor"), /already taken/);

  // A new browser/device starts with a different token, then restores the saved approved identity.
  const saved = guests.loginAccount("tester_one", "a-long-test-password");
  assert.strictEqual(guests.resolve("editor", saved.token, saved.name, true, project), "editor");
  assert.strictEqual(guests.resolve(null, saved.token, saved.name, true, project), "editor", "signed-in accounts do not need a rotating invite code");
  delete require.cache[require.resolve("../guests.js")];
  guests = require("../guests.js");
  assert.strictEqual(guests.loginAccount("tester_one", "a-long-test-password").token, token, "account survives an app restart");
  guests.forget(token, project);
  assert.strictEqual(guests.loginAccount("tester_one", "a-long-test-password"), null, "host forgetting identity revokes account access");
  console.log("guest account test passed: approval, password, persistence and host revocation");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

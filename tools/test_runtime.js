// Runs roblox/StoryRuntime.luau outside Roblox (official Luau, bin/luau.exe) with a quest made of steps:
// defeat 3 bandits -> get the moveset the boss drops -> talk to Old Wen.  node tools/test_runtime.js
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const root = path.join(__dirname, "..");
const luau = [path.join(root, "bin", "luau.exe"), process.env.LUAU].find((p) => p && fs.existsSync(p));
if (!luau) { console.log("skipped: put the official luau.exe in bin/ (github.com/luau-lang/luau releases)"); process.exit(0); }
const stubs = `local HttpStub = { JSONEncode = function(_, t) return t end, JSONDecode = function(_, t) return t end }
game = { GetService = function(_, n) return HttpStub end }
script = { Parent = nil }
task = { spawn = function(f, ...) f(...) end, wait = function() end, defer = function(f, ...) f(...) end }
Random = { new = function() return { NextNumber = function() return math.random() end } end }
local StoryRuntime = (function()
`;
const runtime = fs.readFileSync(path.join(root, "roblox", "StoryRuntime.luau"), "utf8").replace(/^--!nocheck\r?\n/, "");
const file = path.join(os.tmpdir(), `fw_runtime_${process.pid}.luau`);
fs.writeFileSync(file, stubs + runtime + "\nend)()\n" + fs.readFileSync(path.join(__dirname, "test_runtime_body.luau"), "utf8"));
try { process.stdout.write(execFileSync(luau, [file]).toString()); } finally { fs.rmSync(file, { force: true }); }

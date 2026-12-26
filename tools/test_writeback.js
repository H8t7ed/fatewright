// Checks writing rebalance numbers back, on copies of real game files (the originals are never touched).
//   node tools/test_writeback.js [folder with Combat configs]   (defaults to the built-in sample)
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const C = require("../combat.js"), W = require("../writeback.js");

const sample = {
  "Moves.luau": `local Moves = {}
Moves.List = {
	Fireball = { Name = "Fireball", Damage = 20, Cooldown = 3, Range = 40 },
	Nova = {
		Name = "Nova", Cooldown = 9,
		Hits = { { Damage = 10 }, { Damage = 15 } },
		Inner = { Damage = 99 },
		Damage = 30,
	},
}
return Moves`,
  "Build.luau": `local Build = {}
function Build.Class(spec)
	for i, l in spec.Combo do
		local move = { Startup = l[1], Active = l[2], Damage = l[3] }
	end
end
return Build`,
  "Sword.luau": `return Build.Class({
	Combo = {
		{ 0.1, 0.05, 7, BOX },
		{ 0.12, 0.05, 8, { Size = 2 } },
	},
})`,
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-wb-"));
for (const [f, src] of Object.entries(sample)) fs.writeFileSync(path.join(dir, f), src);
const scripts = Object.keys(sample).map((f) => ({ path: f, source: fs.readFileSync(path.join(dir, f), "utf8") }));
const combat = C.analyse({ scripts });
const world = { meta: { combat } };
const find = (name) => combat.abilities.find((a) => (a.full || a.name) === name || a.name === name);
const key = (a) => `game:${a.path}#${a.container}#${a.id}`;
const fire = find("Fireball"), nova = find("Nova"), light2 = combat.abilities.find((a) => /Combo 2/.test(a.name));
assert.ok(fire && nova && light2, "found the moves: " + combat.abilities.map((a) => a.full || a.name).join(", "));
assert.strictEqual(nova.values.damage, 30, "Nova's own Damage = 30 is used, not its hits");
const pass = { changes: {
  [key(fire)]: { damage: 18, cooldown: 2.5, name: "Fireball" },
  [key(nova)]: { damage: 27, name: "Nova" },
  [key(light2)]: { damage: 6.5, name: "Combo 2" },
} };
const edits = W.plan(world, pass);
console.log(edits.map((e) => `${e.move} ${e.field} ${e.from}→${e.to} ${e.ok ? "ok" : e.reason}`).join("\n"));
const by = {};
for (const e of edits.filter((x) => x.ok)) (by[e.path] = by[e.path] || []).push(e);
const originals = {};
for (const [p, list] of Object.entries(by)) {
  const src = fs.readFileSync(path.join(dir, p), "utf8");
  originals[p] = src;
  const r = W.rewrite(src, list);
  for (const x of r.results) assert.ok(x.done, `${x.move} ${x.field}: ${x.reason}`);
  fs.writeFileSync(path.join(dir, p), r.source);
}
const moves = fs.readFileSync(path.join(dir, "Moves.luau"), "utf8");
assert.match(moves, /Fireball = \{ Name = "Fireball", Damage = 18, Cooldown = 2\.5, Range = 40 \}/);
assert.match(moves, /Inner = \{ Damage = 99 \}/, "a nested table's Damage is not touched");
assert.match(moves, /\t\tDamage = 27,/, "Nova's own Damage changed");
assert.match(moves, /\{ Damage = 10 \}, \{ Damage = 15 \}/, "hits untouched");
assert.match(fs.readFileSync(path.join(dir, "Sword.luau"), "utf8"), /\{ 0\.12, 0\.05, 6\.5, \{ Size = 2 \} \}/, "positional 3rd number changed");
// stale: the game changed since the scan -> refused
const stale = W.rewrite(fs.readFileSync(path.join(dir, "Moves.luau"), "utf8"), [{ ...edits.find((e) => e.move === "Fireball" && e.field === "damage") }]);
assert.ok(!stale.results[0].done && /changed since the scan/.test(stale.results[0].reason), "stale number is refused: " + stale.results[0].reason);
// undo: the reverse edits give back the original text exactly
for (const [p, list] of Object.entries(by)) {
  const r = W.rewrite(fs.readFileSync(path.join(dir, p), "utf8"), W.reverse(list));
  assert.strictEqual(r.source, originals[p], `undo restores ${p}`);
}
fs.rmSync(dir, { recursive: true, force: true });

// optional: real files (copied to a temp folder first)
const real = process.argv[2];
if (real && fs.existsSync(real)) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-wb-real-"));
  fs.cpSync(real, tmp, { recursive: true });
  const read = require("../scan.js").readFolder(tmp);
  const c2 = C.analyse(read);
  const w2 = { meta: { combat: c2 } };
  const changes = {};
  for (const a of c2.abilities) changes[`game:${a.path}#${a.container}#${a.id}`] = { damage: Math.round(a.values.damage * 0.9 * 100) / 100, cooldown: a.values.cooldown !== undefined ? a.values.cooldown + 1 : undefined, name: a.full || a.name };
  const ed = W.plan(w2, { changes });
  const groups = {};
  for (const e of ed.filter((x) => x.ok)) (groups[e.path] = groups[e.path] || []).push(e);
  let done = 0, failed = [];
  for (const [p, list] of Object.entries(groups)) {
    const file = path.join(tmp, p);
    const before = fs.readFileSync(file, "utf8");
    const r = W.rewrite(before, list);
    done += r.results.filter((x) => x.done).length;
    failed.push(...r.results.filter((x) => !x.done).map((x) => `${x.move} ${x.field}: ${x.reason}`));
    const back = W.rewrite(r.source, W.reverse(r.results.filter((x) => x.done)));
    assert.strictEqual(back.source, before, `undo restores ${p}`);
  }
  console.log(`real files: ${done} numbers changed and undone exactly, ${ed.filter((x) => !x.ok).length} skipped (${[...new Set(ed.filter((x) => !x.ok).map((x) => x.reason))].join("; ")}), ${failed.length} failed${failed.length ? ": " + failed.slice(0, 5).join(" | ") : ""}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.strictEqual(failed.length, 0);
}
console.log("write-back tests passed");

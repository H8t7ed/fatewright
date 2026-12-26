// Checks the game scanner against tools/scan_fixtures (quests written four different ways).
"use strict";
const assert = require("assert");
const path = require("path");
const scan = require("../scan.js");
const core = require("../core.js");

const input = scan.readFolder(path.join(__dirname, "scan_fixtures"));
const world = core.emptyWorld();
// off by default: nothing is added, everything waits
const d0 = scan.apply(world, input, { place: { placeId: "123", name: "Test" } });
assert.strictEqual(world.quests.length, 0, "no quests added while the setting is off");
assert.strictEqual(world.meta.scan.pending.length, 5, "5 quests waiting");
// add one by hand from the waiting list, then turn the setting on
scan.apply(world, null, { add: new Set([world.meta.scan.pending[0].key]), pendingOnly: true });
assert.strictEqual(world.quests.length, 1, "added one from the waiting list");
assert.strictEqual(world.meta.scan.pending.length, 4);
world.meta.scan.autoAdd = true;
const d = scan.apply(world, input, { place: { placeId: "123", name: "Test" } });
assert.strictEqual(world.meta.scan.pending.length, 0, "setting on: nothing waits");
const names = world.quests.map((q) => q.name).sort();
console.log(names, d.containers.map((c) => `${c.key} ${c.confident ? "auto" : "maybe"} ${c.quests}`));
assert.deepStrictEqual(names, ["Bandit Camp", "Herbs for the Healer", "The Lost Ring", "Trial of the Azure Sect", "Wolves at the Gate"]);
const wolf = world.quests.find((q) => q.name === "Wolves at the Gate");
assert.deepStrictEqual(wolf.objectives, ["Kill Wolf x5", "Talk Elder Mo"]);
assert.strictEqual(wolf.source.line, 8);
assert.match(wolf.notes, /Gold 100, XP 250/);
const herb = world.quests.find((q) => q.name === "Herbs for the Healer");
assert.strictEqual(herb.startCondition, `quest.wolf_hunt == "completed"`);
assert.strictEqual(world.npcs.find((n) => n.id === herb.giver).name, "Healer");
const trial = world.quests.find((q) => q.name === "Trial of the Azure Sect");
assert.deepStrictEqual(trial.objectives, ["Meditate at the shrine for 60 seconds", "Defeat the Trial Puppet"]);
assert.strictEqual(trial.startCondition, `quest.bandits == "completed"`);
assert.ok(!world.quests.some((q) => /sword|spear/i.test(q.name)), "weapons are not quests");

// rescan: app edits survive, game changes come through, removed quests are marked not deleted
wolf.summary = "My own summary";
wolf.deadlineDays = 3;
const f = input.scripts.find((s) => s.path === "QuestData.luau");
f.source = f.source.replace('Description = "Clear the wolves near " .. "the village."', 'Description = "Changed in game"').replace('Title = "Wolves at the Gate"', 'Title = "Wolves at the Wall"');
const qs = input.scripts.find((s) => s.path === "QuestService.luau");
qs.source = qs.source.replace(/table\.insert\(Quests, Quest\.new\(\{ Id = "bandits"[^\n]*\n/, "");
const d2 = scan.apply(world, input, { place: { placeId: "123" } });
assert.strictEqual(wolf.name, "Wolves at the Wall");
assert.strictEqual(wolf.summary, "My own summary");
assert.strictEqual(wolf.deadlineDays, 3);
assert.deepStrictEqual(d2.removed, ["bandits"]);
assert.ok(world.quests.find((q) => q.id === "bandits").source.missing);
assert.strictEqual(world.quests.length, 5);
console.log("rescan:", JSON.stringify({ added: d2.added, changed: d2.changed, removed: d2.removed }));
console.log("scan tests passed");

// the same game scanned another way (Studio paths instead of file paths) links up, no duplicates
const studio = { scripts: input.scripts.map((s) => ({ ...s, path: "ReplicatedStorage/" + s.path.replace(/\.luau$/, "") })) };
const before = world.quests.length;
const d3 = scan.apply(world, studio, { place: { placeId: "123" } });
assert.strictEqual(world.quests.length, before, `no duplicates (added ${d3.added})`);
console.log("cross-route scan: no duplicates");

// re-applying a scan (mapping change) must not double the waiting list, and "ignore" must empty it
{
  const w = core.emptyWorld();
  scan.apply(w, input, { place: { placeId: "777" } });
  const n = w.meta.scan.pending.length;
  scan.apply(w, input, {}); // old server: no place on a mapping re-apply
  scan.apply(w, input, { place: { placeId: "777" } });
  assert.strictEqual(w.meta.scan.pending.length, n, `waiting list stays ${n} after re-applies (got ${w.meta.scan.pending.length})`);
  const c = w.meta.scan.pending[0].container;
  w.meta.scan.mappings[c] = { ignore: true };
  scan.apply(w, input, { place: { placeId: "777" } });
  assert.ok(!w.meta.scan.pending.some((x) => x.container === c), "ignored source leaves the waiting list");
  console.log("re-apply: no duplicate waiting quests, ignore works");
}

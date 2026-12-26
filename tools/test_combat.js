// Checks the combat reader on a game written in a different style from Cult (attributes, a crit roll,
// items + buffs in one module). Run: node tools/test_combat.js
"use strict";
const assert = require("assert");
const C = require("../combat.js");

const Data = `
local Data = {}
Data.Items = {
	IronSword = { Name = "Iron Sword", Damage = 10, Cooldown = 0.5 },
	FireStaff = { Name = "Fire Staff", Damage = 18, Cooldown = 1.2, Range = 30, ManaCost = 15 },
}
Data.Buffs = {
	Blessing = { Stat = "DamageBonus", Multiplier = 1.2 },
	Weakened = { Stat = "DamageBonus", Multiplier = 0.8 },
}
Data.Defaults = { DamageBonus = 1, CritMultiplier = 2 }
return Data`;
const Combat = `
local Data = require(script.Parent.Data)
local Combat = {}
function Combat.Hit(player, target, item)
	local dmg = item.Damage
	if math.random() < 0.1 then
		dmg *= Data.Defaults.CritMultiplier
	end
	dmg = dmg * player:GetAttribute("DamageBonus")
	local armor = target:GetAttribute("Armor") or 0
	target.Humanoid:TakeDamage(math.max(0, dmg - armor))
end
function Combat.Trap(hum)
	hum:TakeDamage(25)
end
return Combat`;

const r = C.analyse({ scripts: [{ path: "ReplicatedStorage/Data", source: Data }, { path: "ServerScriptService/Combat", source: Combat }] });
const p = r.pipelines[0];
assert.ok(p && p.fn === "Combat.Hit", "found the damage function: " + (p && p.fn));
const f = p.branches[0].formula;
console.log("formula:", f);
assert.match(f, /item\.Damage/);
assert.match(f, /\[CritMultiplier \(2\) if math\.random/, "crit is conditional and its value is resolved");
assert.match(f, /DamageBonus/);
assert.ok(r.stats.some((s) => s.name === "DamageBonus" && s.sources.length === 2 && s.defaults[0].value === 1), "DamageBonus: default 1, 2 buffs change it");
assert.deepStrictEqual(r.abilities.map((a) => a.name).sort(), ["Fire Staff", "Iron Sword"]);
assert.strictEqual(r.abilities.find((a) => a.name === "Fire Staff").values.cost, 15);
assert.ok(r.fixed.some((x) => x.hits.some((h) => h.value === 25)), "the trap's fixed 25 damage is listed");
const calc = C.evaluate(p.branches[0], { base: 10, sources: { attacker: [{ stat: "DamageBonus", multiplier: 1.2, from: "Blessing" }] } }, r);
console.log("calc:", calc.lines.join(" "), "=", calc.damage);
assert.strictEqual(calc.damage, 12, "10 × 1.2, no crit, no armor");
const crit = p.branches[0].terms.find((t) => t.cond);
const calc2 = C.evaluate(p.branches[0], { base: 10, conds: { [C.condKey(crit)]: true }, stats: { target: { Armor: 4 } }, sources: { attacker: [{ stat: "DamageBonus", multiplier: 1.2, from: "Blessing" }] } }, r);
assert.strictEqual(calc2.damage, 20, "crit 10 × 2 × 1.2 − 4 armor = 20");
console.log("combat tests passed");

// ---------------------------------------------------------------- a game that works damage out in another function
// (hit -> CalculateDamage), with _G helpers, a stat registry, a reduction wrapper, feature checks and moves
// that hit several times.
{
  const Registry = `
local Registry = {}
local META = {
	Damage = { combine = RULE_MULTIPLICATIVE },
	Luck = { combine = RULE_ADDITIVE },
}
function Registry.GetMultiplier(player, stat, ctx) return 1 end
return Registry`;
  const Boot = `
local Registry = require(script.Parent.Registry)
Registry.Register("Race", "Damage", function(player, ctx)
	return _G.GetRaceDamageMultiplier(player) - 1
end)
Registry.Register("Clan", "Damage", multToPercent("GetClanDamageMultiplier"))`;
  const Race = `
local RaceConfig = require(script.Parent.RaceConfig)
_G.GetRaceDamageMultiplier = function(player)
	local raceName = _G.GetPlayerRace(player)
	return 1 + RaceConfig:GetBuff(raceName, "DamageMulti") / 100
end
_G.GetRaceExecuteBonus = function(player, target)
	return 1
end
_G.GetRaceExecuteBonus = function(player, target)
	return 1.25
end`;
  const Helper = `
local Helper = {}
local STAT_PER_POINT = 10
function Helper.Calculate(attacker, baseDamage, statType)
	local finalDamage = baseDamage
	if attacker then
		local statValue = _G.GetPlayerStat(attacker, statType) or 0
		local statMultiplier = math.max(1, statValue * STAT_PER_POINT)
		finalDamage = baseDamage * statMultiplier
		finalDamage = finalDamage * Registry.GetMultiplier(attacker, "Damage", {})
		if _G.GetRaceExecuteBonus then
			finalDamage = finalDamage * _G.GetRaceExecuteBonus(attacker, nil)
		end
		if _G.GetRaceExecuteBonus then
			finalDamage = finalDamage * _G.GetRaceExecuteBonus(attacker, nil)
		end
	end
	return math.max(10, math.floor(finalDamage)), false
end
_G.ApplyReduction = function(targetChar, damage)
	local reduction = targetChar:GetAttribute("DamageReduction") or 0
	return damage * (1 - reduction / 100)
end
function Helper.Apply(attacker, target, options)
	local finalDamage, isCrit = Helper.Calculate(attacker, options.BaseDamage or 10, "Melee")
	finalDamage = _G.ApplyReduction(target, finalDamage)
	finalDamage = math.max(10, finalDamage)
	target.Humanoid:TakeDamage(finalDamage)
end
return Helper`;
  const Moves = `
local Moves = { Sets = { Hero = { Abilities = {
	{ Name = "Spin", Cooldown = 8, Damage = 0.5, TickRate = 0.2, Duration = 2, MovementLockDuration = 0 },
	{ Name = "Ultimate", Cooldown = 30, Damage = 4, CutsceneDuration = 6, CutsceneHitboxDelay = 1, CutsceneHitbox2Delay = 2, CutsceneHitbox3Delay = 3 },
	{ Name = "Waves", Cooldown = 12, Phase1Damage = 2, Phase2Damage = 3, MovementLockDuration = 1.5 },
	{ Name = "Text", Cooldown = 5, Damage = 1, Description = "Deals 80% more damage", Multiplier = 1.75 },
} } } }
return Moves`;
  const rr = C.analyse({ scripts: [{ path: "RS/Registry", source: Registry }, { path: "SSS/Boot", source: Boot }, { path: "SSS/RaceServer", source: Race }, { path: "SS/Helper", source: Helper }, { path: "RS/Moves", source: Moves }] });
  const main = rr.pipelines[0];
  const terms = main.branches[0].terms;
  const kinds = terms.map((t) => t.kind);
  console.log("followed formula:", main.fn, "|", main.branches[0].formula);
  assert.ok(main.fn === "Helper.Apply", "the hit function is found: " + main.fn);
  assert.ok(terms.some((t) => t.inFn && t.inFn.name === "Helper.Calculate"), "it follows the hit into Helper.Calculate");
  const reg = terms.find((t) => t.kind === "registry");
  assert.ok(reg && reg.stat === "Damage" && reg.rule === "multiplicative" && reg.sources.length === 2, "the registry is expanded into its sources: " + JSON.stringify(reg && reg.sources));
  assert.ok(reg.sources.find((s) => s.source === "Race").reads.includes("RaceConfig DamageMulti"), "a registry source says what it reads");
  assert.ok(terms.some((t) => t.inFn && t.inFn.name === "_G.ApplyReduction" && (t.reads || []).includes("attribute DamageReduction")), "the reduction wrapper is followed and says what it reads: " + kinds.join(","));
  assert.ok(terms.filter((t) => /GetRaceExecuteBonus/.test(t.text)).length === 2, "both execute steps stay (the code has the block twice)");
  assert.ok(!terms.some((t) => /^_G\.GetRaceExecuteBonus$/.test(t.cond || "")), "'does this feature exist' checks aren't shown as conditions");
  assert.ok(terms.every((t) => ["observed", "inferred", "assumed", "unknown"].includes(t.ev)), "every step has an evidence mark");
  const mv = (n) => rr.abilities.find((a) => a.name === n);
  assert.strictEqual(mv("Spin").values.castDamage, 5, "ticks: 0.5 every 0.2 s for 2 s = 5");
  assert.strictEqual(mv("Ultimate").values.castDamage, 12, "3 cutscene hits of 4");
  assert.strictEqual(mv("Ultimate").values.castTime, 6, "busy for the cutscene");
  // Sailor Piece's real numbers: Strongest Shinobi Skill 5 hits every 0.3 s for 6.317 s (22 hits), Skill 1 every 0.12 s for 0.983 s (9)
  const sp = C.analyse({ scripts: [{ path: "RS/AbilityConfig", source: "return { Moves = { Abilities = {\n{ Name = \"Susanoo\", Type = \"Cutscene\", Cooldown = 53, Damage = 2.9, CutsceneDuration = 790/60, CutsceneHitboxDelay = 411/60, CutsceneHitboxDuration = (790 - 411)/60, TickRate = 0.3, DamageOnce = false },\n{ Name = \"Chidori\", Type = \"ContinuousDamage\", Cooldown = 8, Damage = 0.525, Duration = (90 - 31) / 60, TickRate = 0.12, DamageOnce = false },\n{ Name = \"Once\", Type = \"Cutscene\", Cooldown = 9, Damage = 5, CutsceneHitboxDelay = 1, CutsceneHitboxDuration = 3, TickRate = 0.3, DamageOnce = true } } } }" }] });
  const spm = (n) => sp.abilities.find((a) => a.name === n);
  assert.ok(spm("Susanoo") && Math.abs(spm("Susanoo").values.castDamage - 63.8) < 1e-6, "a cutscene hitbox ticks for its whole length: 22 x 2.9 = " + (spm("Susanoo") && spm("Susanoo").values.castDamage));
  assert.ok(spm("Chidori") && Math.abs(spm("Chidori").values.castDamage - 4.725) < 1e-6, "while elapsed < duration hits ceil(0.983 / 0.12) = 9 times: " + (spm("Chidori") && spm("Chidori").values.castDamage));
  assert.strictEqual(spm("Once").values.castDamage, 5, "DamageOnce: one hit per target");
  assert.strictEqual(mv("Waves").values.castDamage, 5, "phases add up");
  assert.ok(rr.report.some((x) => x.kind === "defined twice" && /GetRaceExecuteBonus/.test(x.text)), "code report: a global defined twice");
  assert.ok(rr.report.some((x) => x.kind === "pasted twice"), "code report: a block pasted twice");
  assert.ok(rr.report.some((x) => x.kind === "text vs number" && /80%/.test(x.text)), "code report: text that doesn't match its number");
  const ct = C.analyse({ scripts: [{ path: "SSS/Shop", source: "local R = game.ReplicatedStorage.Buy\nR.OnServerEvent:Connect(function(player, amount)\n\tplayer.leaderstats.Money.Value += amount\nend)\nlocal R2 = game.ReplicatedStorage.Safe\nR2.OnServerEvent:Connect(function(player, amount)\n\tamount = math.clamp(tonumber(amount) or 0, 0, 10)\n\tplayer.leaderstats.Money.Value += amount\nend)" }] });
  assert.strictEqual(ct.report.filter((x) => x.kind === "client trust").length, 1, "client trust: the unchecked handler is flagged, the checked one isn't");
  console.log("following reader tests passed");
}

// Fatewright: the balance desk. Loadout calculator (a moveset + everything the character has on + stats ->
// each hit worked out step by step), fight simulator (time to kill with real cooldowns, per-cast damage,
// time locked in moves, M1 filler), and the boss check (time to kill vs time to die for every boss).
// Every number says how Fatewright knows it: seen in the code, worked out, assumed (picked by you), unknown.
"use strict";

// ============================================================================ buff numbers
// "+25%" / "25" -> +25%, "x1.5" -> times 1.5, "15-30" -> the middle. Shared with the other balance pages.
function buffNum(v) {
  const s = String(v ?? "").replace(/,/g, "").trim();
  let m;
  if ((m = /^x\s*(-?\d+(?:\.\d+)?)/i.exec(s))) return { mult: Number(m[1]) };
  if ((m = /(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/.exec(s))) return { pct: (Number(m[1]) + Number(m[2])) / 2, range: true };
  if ((m = /(-?\d+(?:\.\d+)?)\s*%/.exec(s))) return { pct: Number(m[1]) };
  if ((m = /^\+?(-?\d+(?:\.\d+)?)$/.exec(s))) return { pct: Number(m[1]) };
  return null;
}
window.buffNum = buffNum;
// what a stat name means for a hit
function statKind(stat) {
  const s = String(stat || "").toLowerCase();
  if (/crit\s*chance/.test(s)) return "critChance";
  if (/crit\s*dam/.test(s)) return "critDamage";
  if (/reduction|resist/.test(s)) return "dr";
  if (/lifesteal|life steal/.test(s)) return "lifesteal";
  if (/max hp|health|^hp|defen[cs]e/.test(s)) return "hp";
  if (/below .*hp|execute/.test(s)) return "execute";
  if (/melee/.test(s)) return "melee";
  if (/sword/.test(s)) return "sword";
  if (/power|fruit/.test(s)) return "power";
  if (/damage \(|damage with/.test(s)) return "weapon";
  if (/damage|^dmg/.test(s)) return "damage";
  return "other";
}
// every buff an entry gives, as { stat, kind, pct?, mult?, weapon?, note }
function buffsOf(type, x) {
  const out = [];
  const add = (stat, value, note) => { const n = buffNum(value); if (!n) return; const kind = statKind(stat); const wm = /\(([^)]+)\)|with (.+)$/i.exec(stat); out.push({ stat, kind, ...n, weapon: kind === "weapon" && wm ? (wm[1] || wm[2]).trim() : undefined, note }); };
  for (const b of x.buffs || []) if (b && b.stat) add(b.stat, b.value, b.note);
  if (type === "races") for (const t of x.traits || []) { const m = /^([+-]?\d+(?:\.\d+)?%?)\s+(.+)$/.exec(String(t)); if (m) add(/damage with/i.test(m[2]) ? m[2].replace(/^damage with\s*/i, "Damage with ") : m[2], m[1]); }
  if (type === "items" && !(x.buffs || []).length) { const m = /Stats: (\{[^}]*\})/.exec(x.notes || ""); if (m) { try { const st = JSON.parse(m[1]); for (const [k, v] of Object.entries(st)) add(k === "Defense" ? "Max HP" : k === "DamageReduction" ? "Damage reduction" : k, `${v}%`); } catch {} } }
  return out;
}
window.buffsOf = buffsOf;

// ============================================================================ the loadout
// Slots: the moveset, race, an accessory (armor items), and one per tab of your own (Artifacts take 4).
function loadoutSlots() {
  const slots = [{ id: "race", name: "Race", type: "races", list: S.world.races || [] }, { id: "accessory", name: "Accessory", type: "items", list: (S.world.items || []).filter((x) => x.kind === "armor") }];
  for (const t of (S.world.meta.tabs || [])) if (S.world[t.id] && S.world[t.id].length && t.id !== "products") slots.push({ id: t.id, name: t.singular ? t.singular[0].toUpperCase() + t.singular.slice(1) : t.name, type: t.id, list: S.world[t.id], multi: /artifact/i.test(t.name) ? 4 : 1 });
  return slots;
}
S.calc = S.calc || { moveset: "", picks: {}, points: 1000, crit: "average", hp: "", targetLow: false, target: "", rotation: "auto", m1: true };
S.calc.stats = S.calc.stats || {}; S.calc.levels = S.calc.levels || {}; S.calc.art = S.calc.art || {};
const movesetsList = () => (S.world.items || []).filter((x) => ["moveset", "weapon", "fruit"].includes(x.kind));
const styleOf = (it) => (window.movesetGroup ? movesetGroup(it) : "Other");

// the stacking rule the game uses for damage (from the reader), else "multiply" marked as assumed
function damageRule() {
  const r = S.world.meta.combat && S.world.meta.combat.registries && S.world.meta.combat.registries.Damage;
  return r && r.rule ? { rule: r.rule, ev: "inferred" } : { rule: "multiplicative", ev: "assumed" };
}
const f2 = (x, d = 2) => (x === undefined || x === null || isNaN(x) ? "–" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d }));
const bigNum = (n) => (n >= 1e12 ? `${f2(n / 1e12)}T` : n >= 1e9 ? `${f2(n / 1e9)}B` : n >= 1e6 ? `${f2(n / 1e6)}M` : n >= 1e4 ? `${f2(n / 1e3, 1)}K` : f2(n, 1));
// stat scaling: a setting like STAT_MULTIPLIER_PER_POINT read from the damage code
function statScaling() {
  const c = S.world.meta.combat;
  for (const p of (c && c.pipelines) || []) for (const b of p.branches || []) for (const t of b.terms || []) if (t.kind === "config" && /per_?point|perpoint|stat_?mult/i.test(t.name)) return { perPoint: t.value, ev: "observed", where: `${t.where || p.path}${t.whereLine ? ` line ${t.whereLine}` : ""}`, name: t.name };
  const r = calcRules().statDamage;
  if (r && r.perPoint) return { perPoint: r.perPoint, ev: "observed", where: r.where || "", name: r.name || "" };
  return { perPoint: 0, ev: "unknown" };
}
// the game's own calculator rules, read from its code (meta.calcRules): which stat each style uses, HP per point,
// enchants, blessings, artifact sets. Empty for a game nobody has set up: the calculator then asks less and assumes less.
function calcRules() { return (S.world.meta && S.world.meta.calcRules) || {}; }
function statNames() { const r = calcRules(); return r.stats && r.stats.length ? r.stats : ["Melee", "Sword", "Power", "Defense"]; }
function statForStyle(style) { const r = calcRules(); return (r.statFor || { Melee: "Melee", Sword: "Sword", Fruit: "Power" })[style] || "Melee"; }
// "+25% +0.5102%/level" at level 40 -> 45.4 ; "+1%/level" at 35 -> 35
function levelPct(value, level) {
  const s = String(value || "");
  const per = /(-?\d+(?:\.\d+)?)\s*%?\s*\/\s*level/i.exec(s);
  if (!per) return null;
  const rest = s.slice(0, per.index).replace(/[+\s]+$/, "");
  const base = /(-?\d+(?:\.\d+)?)\s*%?/.exec(rest);
  return (base ? Number(base[1]) : 0) + Number(per[1]) * (Number(level) || 0);
}
const hasLevel = (x) => (x.buffs || []).some((b) => /\/\s*level/i.test(String(b.value)));
// a buff value that is odds, not a bonus ("12.5% chance")
const isOdds = (b) => /chance\s*$/i.test(String(b.value || "")) && !/crit/i.test(String(b.stat));

// One hit of a move, step by step. Returns { links: [{ what, factor, ev, src }], total, extra }
function hitChain(move, calc) {
  const it = (S.world.items || []).find((x) => x.id === calc.moveset);
  const style = it ? styleOf(it) : "Other";
  const internal = it ? (/(?:Internal id|tool) (\w+)/.exec(it.notes || "") || [])[1] || it.id : "";
  const R = calcRules();
  const links = [];
  const base = move ? (move.a.castDamage !== undefined ? move.a.castDamage : move.a.damage) : 0;
  links.push({ what: "Damage per use", factor: base, ev: move && move.a.castEv ? move.a.castEv : "observed", src: move ? `${move.nm}${move.a.castNote ? ` (${move.a.castNote})` : ""}` : "pick a move", base: true });
  // stat points: the stat this weapon uses (fist -> Melee, sword -> Sword, fruit -> Power)
  const stats = calc.stats || {};
  const statName = statForStyle(style);
  const pts = Number(stats[statName] ?? calc.points ?? 0);
  const sc = statScaling();
  if (sc.perPoint) links.push({ what: `${statName} points`, factor: Math.max(1, pts * sc.perPoint), ev: sc.ev, src: `max(1, ${f2(pts, 0)} ${statName} points x ${sc.perPoint})${sc.where ? `, ${sc.where}` : ""}` });
  else links.push({ what: `${statName} points`, factor: 1, ev: "unknown", src: "no stat scaling found in the damage code: use Read the damage code again" });
  const rule = damageRule();
  let critChance = Number(calc.critChance ?? (R.crit ? R.crit.chance : 5)), critDamage = Number(calc.critDamage ?? (R.crit ? R.crit.damage : 50)), dr = 0, hpPct = [], execute = 0, lifesteal = 0, flatHp = 0;
  const weaponHit = (b) => b.kind === "damage" || (b.kind === "melee" && style === "Melee") || (b.kind === "sword" && style === "Sword") || (b.kind === "power" && style === "Fruit") || (b.kind === "weapon" && b.weapon && internal && b.weapon.replace(/\s/g, "").toLowerCase() === internal.toLowerCase());
  const take = (b, scale, acc) => { // one buff into this source's total (damage) or the shared totals (crit, DR, HP...)
    const v = b.mult ? b.mult : b.pct * scale;
    if (weaponHit(b)) { if (b.mult) acc.mult *= b.mult; else acc.pct += v; }
    else if (b.kind === "critChance") critChance += b.pct || 0;
    else if (b.kind === "critDamage") critDamage += b.pct || 0;
    else if (b.kind === "dr") dr += b.pct || 0;
    else if (b.kind === "hp") { if (/flat/i.test(b.stat)) flatHp += b.pct || 0; else hpPct.push(b.mult ? (b.mult - 1) * 100 : v); }
    else if (b.kind === "execute") execute += b.pct || 0;
    else if (b.kind === "lifesteal") lifesteal += b.pct || 0;
  };
  for (const slot of loadoutSlots()) {
    if (slot.id === "enchants" && R.enchant) continue; // enchant is a level on the accessory (below)
    if (slot.id === "artifacts" && R.artifactSets) continue; // artifacts: sets by pieces + your rolled stats (below)
    if (slot.id === "blessings" && R.blessingStyles && !R.blessingStyles.includes(style)) continue; // blessings only work on these weapons
    const ids = [].concat(calc.picks[slot.id] || []).filter(Boolean);
    for (const id of ids) {
      const x = slot.list.find((y) => y.id === id);
      if (!x) continue;
      const acc = { pct: 0, mult: 1 };
      const lvl = (calc.levels || {})[`${slot.id}:${id}`];
      for (const b of buffsOf(slot.type, x)) {
        if (isOdds(b)) continue;
        const lp = hasLevel(x) ? levelPct(((x.buffs || []).find((y) => y.stat === b.stat) || {}).value, lvl) : null;
        take(lp !== null ? { ...b, pct: lp, mult: undefined } : b, 1, acc);
      }
      // the accessory's enchant: the game adds a fixed amount per level to the accessory's own numbers
      if (slot.id === "accessory" && R.enchant && Number(calc.enchant) > 0) {
        const e = R.enchant, n = Math.min(Number(calc.enchant), e.max || 10);
        acc.pct += (e.damagePerLevel || 0) * n;
        if (e.hpPerLevel) hpPct[hpPct.length - 1] !== undefined && buffsOf(slot.type, x).some((b) => b.kind === "hp") ? (hpPct[hpPct.length - 1] += e.hpPerLevel * n) : hpPct.push(e.hpPerLevel * n);
        if (e.drPerLevel && buffsOf(slot.type, x).some((b) => b.kind === "dr")) dr += e.drPerLevel * n;
      }
      const factor = acc.mult * (1 + acc.pct / 100);
      const lvlTxt = lvl && hasLevel(x) ? ` level ${lvl}` : "";
      const enchTxt = slot.id === "accessory" && R.enchant && Number(calc.enchant) > 0 ? `, enchant ${calc.enchant} (+${(R.enchant.damagePerLevel || 0) * Math.min(Number(calc.enchant), R.enchant.max || 10)}%)` : "";
      if (factor !== 1) links.push({ what: slot.name, factor, ev: /Code:/.test(x.notes || "") ? "observed" : "assumed", src: `${x.name}${lvlTxt}${acc.pct ? ` +${Math.round(acc.pct * 100) / 100}%` : ""}${acc.mult !== 1 ? ` x${acc.mult}` : ""}${enchTxt}`, slot: slot.id });
    }
  }
  // artifacts: every piece's main stat, substats and the set bonuses add up into ONE number, applied once
  if (R.artifactSets) {
    const a = calc.art || {};
    const sets = S.world.artifacts || [];
    const acc = { pct: 0, mult: 1 }, parts = [];
    for (const [sid, n] of [[a.set1, Number(a.set1n || 0)], [a.set2, Number(a.set2n || 0)]]) {
      const x = sets.find((y) => y.id === sid);
      if (!x || n < 2) continue;
      for (const b of buffsOf("artifacts", x)) { const need = Number((/(\d+) pieces/.exec(b.note || "") || [])[1] || 2); if (n >= need) take(b, 1, acc); }
      parts.push(`${x.name.replace(/\s*\(set\)$/, "")} ${n >= 4 ? 4 : 2}-piece`);
    }
    const own = a.stats || {};
    if (Number(own.damage)) { acc.pct += Number(own.damage); parts.push(`your rolls +${own.damage}% damage`); }
    if (Number(own.critChance)) critChance += Number(own.critChance);
    if (Number(own.critDamage)) critDamage += Number(own.critDamage);
    if (Number(own.hp)) hpPct.push(Number(own.hp));
    if (Number(own.dr)) dr += Number(own.dr);
    if (acc.pct) links.push({ what: "Artifacts (all add up)", factor: 1 + acc.pct / 100, ev: own.damage ? "assumed" : "observed", src: `+${Math.round(acc.pct * 100) / 100}%: ${parts.join(", ")}`, slot: "artifacts" });
  }
  if (rule.rule === "additive") { // sources add up: one link for all of them
    const srcs = links.filter((l) => l.slot);
    const sum = srcs.reduce((a, l) => a + (l.factor - 1), 0);
    for (const l of srcs) links.splice(links.indexOf(l), 1);
    if (srcs.length) links.push({ what: "All bonuses (they add up)", factor: 1 + sum, ev: rule.ev, src: srcs.map((l) => l.src).join(", ") });
  }
  if (execute && calc.targetLow) links.push({ what: "Target below 50% HP", factor: 1 + execute / 100, ev: "observed", src: `+${execute}%` });
  const crit = calc.crit === "never" ? 1 : calc.crit === "always" ? 1 + critDamage / 100 : 1 + Math.min(100, critChance) / 100 * critDamage / 100;
  links.push({ what: "Crit", factor: crit, ev: "assumed", src: calc.crit === "average" ? `${Math.round(critChance * 100) / 100}% chance of +${Math.round(critDamage * 100) / 100}%, as an average` : calc.crit === "always" ? `every hit crits (+${critDamage}%)` : "no crits" });
  const total = links.reduce((a, l) => a * l.factor, 1);
  const drCap = R.drCap || 50;
  // health: base + Defense points x HP per point, then every HP bonus (they multiply), then flat HP
  let maxHp = 0, hpSrc = "";
  if (R.hp && R.hp.perPoint) {
    const def = Number(stats[R.hp.stat || "Defense"] || 0);
    const mult = hpPct.reduce((a, p) => a * (1 + p / 100), 1);
    maxHp = ((R.hp.base || 0) + def * R.hp.perPoint) * mult + flatHp;
    hpSrc = `(${R.hp.base || 0} + ${f2(def, 0)} ${R.hp.stat || "Defense"} x ${R.hp.perPoint}) x${f2(mult, 3)} from HP bonuses${flatHp ? ` + ${bigNum(flatHp)} flat` : ""}`;
  }
  return { links, total, dr: Math.min(dr, drCap), drRaw: dr, hpPct, lifesteal, critChance, critDamage, rule, maxHp, hpSrc, statName, pts };
}
window.hitChain = hitChain;

const evDot = (ev) => { const t = EV_LABEL ? EV_LABEL[ev || "inferred"] : ev; return h("span", { class: `evdot ev-${ev || "inferred"}`, title: t, role: "img", "aria-label": t }); };

function loadoutForm(onChange) {
  const c = S.calc;
  const ms = movesetsList();
  if (!c.moveset && ms.length) c.moveset = (ms.find((x) => x.kind === "moveset") || ms[0]).id;
  const it = ms.find((x) => x.id === c.moveset);
  const moves = it && typeof movesOf === "function" ? movesOf(it, abilityList()).filter((m) => m.a) : [];
  if (c.move === undefined || c.move >= moves.length) c.move = Math.max(0, moves.findIndex((m) => (m.a.castDamage ?? m.a.damage) > 0));
  const set = (k, v) => { c[k] = v; onChange(); };
  const R = calcRules();
  const later = () => { clearTimeout(S._ct); S._ct = setTimeout(onChange, 250); };
  const num = (label, value, put, extra = {}) => h("label", {}, label, h("input", { type: "number", min: 0, value: value ?? "", ...extra, oninput: (e) => { put(e.target.value === "" ? "" : Number(e.target.value)); later(); } }));
  const pick = (slot) => {
    if (slot.id === "enchants" && R.enchant) return [num(`Accessory enchant level (0-${R.enchant.max || 10})`, c.enchant ?? 0, (v) => (c.enchant = v), { max: R.enchant.max || 10, title: `Each level adds +${R.enchant.damagePerLevel}% damage to the accessory's own bonus (read from the code)` })];
    if (slot.id === "artifacts" && R.artifactSets) {
      const a = c.art, sets = slot.list.filter((x) => /\(set\)/.test(x.name) || /^set_/.test(x.id));
      const setSel = (k) => h("select", { onchange: (e) => { a[k] = e.target.value; onChange(); } }, h("option", { value: "" }, "None"), sets.map((x) => h("option", { value: x.id, selected: a[k] === x.id }, x.name.replace(/\s*\(set\)$/, ""))));
      const nSel = (k, opts) => h("select", { onchange: (e) => { a[k] = Number(e.target.value); onChange(); } }, opts.map((n) => h("option", { value: n, selected: Number(a[k] || 0) === n }, `${n} pieces`)));
      const st = (a.stats = a.stats || {});
      return [h("label", {}, "Artifact set", h("div", { class: "pair" }, setSel("set1"), nSel("set1n", [0, 2, 4]))),
        Number(a.set1n) === 2 ? h("label", {}, "Second set", h("div", { class: "pair" }, setSel("set2"), nSel("set2n", [0, 2]))) : null,
        num("Artifact rolls: damage %", st.damage, (v) => (st.damage = v), { title: "Main stats + substats on your 4 pieces, added up (the game adds every artifact number together)" }),
        num("Artifact rolls: crit chance %", st.critChance, (v) => (st.critChance = v)),
        num("Artifact rolls: crit damage %", st.critDamage, (v) => (st.critDamage = v)),
        num("Artifact rolls: HP %", st.hp, (v) => (st.hp = v))];
    }
    const cur = [].concat(c.picks[slot.id] || []);
    const n = slot.multi || 1;
    const lv = (id) => { const x = slot.list.find((y) => y.id === id); return x && hasLevel(x) ? num(`${x.name} level`, c.levels[`${slot.id}:${id}`] ?? 0, (v) => (c.levels[`${slot.id}:${id}`] = v)) : null; };
    const blessOff = slot.id === "blessings" && R.blessingStyles && it && !R.blessingStyles.includes(styleOf(it));
    return Array.from({ length: n }, (_, i) => h("label", {}, n > 1 ? `${slot.name} ${i + 1}` : slot.name, h("select", { onchange: (e) => { const arr = [].concat(c.picks[slot.id] || []); arr[i] = e.target.value; c.picks[slot.id] = n > 1 ? arr : e.target.value; onChange(); } },
      h("option", { value: "" }, "None"), slot.list.slice().sort((a, b) => String(a.name).localeCompare(b.name)).map((x) => h("option", { value: x.id, selected: cur[i] === x.id }, `${x.name}${x.rarity || x.epithet || x.grade ? ` (${x.rarity || x.grade || String(x.epithet).split(" ")[0]})` : ""}`))),
      blessOff && i === 0 ? h("span", { class: "muted small" }, "not used: blessings only work on fist and sword weapons") : null)).concat(cur.filter(Boolean).map(lv));
  };
  const saved = S.world.loadouts || [];
  const el = h("div", { class: "card" },
    h("div", { class: "toolbar" },
      saved.length ? h("select", { onchange: (e) => { const l = saved.find((x) => x.id === e.target.value); if (l) { Object.assign(c, { moveset: l.moveset, picks: JSON.parse(JSON.stringify(l.picks || {})), points: l.points, stats: JSON.parse(JSON.stringify(l.stats || {})), levels: JSON.parse(JSON.stringify(l.levels || {})), enchant: l.enchant ?? 0, art: JSON.parse(JSON.stringify(l.art || {})), hp: l.hp, crit: l.crit || "average", critChance: l.critChance, critDamage: l.critDamage, targetLow: !!l.targetLow, rotation: l.rotation || "auto", order: JSON.parse(JSON.stringify(l.order || [])), m1: l.m1 !== false, loadoutId: l.id }); onChange(); } } }, h("option", { value: "" }, "Load a saved build..."), saved.map((l) => h("option", { value: l.id, selected: c.loadoutId === l.id }, l.name))) : null,
      S.role !== "viewer" ? h("button", { onclick: async () => {
        const name = prompt("Name this build", saved.find((x) => x.id === c.loadoutId)?.name || "My build");
        if (!name) return;
        const item = { id: c.loadoutId || slugify(name) + "_" + Date.now().toString(36).slice(-3), name, moveset: c.moveset, picks: JSON.parse(JSON.stringify(c.picks || {})), points: c.points, stats: JSON.parse(JSON.stringify(c.stats || {})), levels: JSON.parse(JSON.stringify(c.levels || {})), enchant: c.enchant ?? 0, art: JSON.parse(JSON.stringify(c.art || {})), hp: c.hp, crit: c.crit, critChance: c.critChance, critDamage: c.critDamage, targetLow: !!c.targetLow, rotation: c.rotation || "auto", order: JSON.parse(JSON.stringify(c.order || [])), m1: c.m1 !== false, notes: "" };
        const r = await api("PUT", "/api/item/loadouts", item);
        S.world.loadouts = (S.world.loadouts || []).filter((x) => x.id !== r.item.id).concat(r.item);
        if (window.pushUndo) window.pushUndo(r.history);
        c.loadoutId = r.item.id; toast(`Saved “${name}”`); onChange();
      } }, "Save build") : null,
      h("span", { class: "spacer" }), h("span", { class: "muted small" }, `Bonuses ${damageRule().rule === "additive" ? "add up" : "multiply each other"} (${damageRule().ev === "assumed" ? "assumed" : "read from the code"})`)),
    h("div", { class: "fhead" }, "Weapon"),
    h("div", { class: "grid2" },
      h("label", {}, "Moveset", h("select", { onchange: (e) => { c.moveset = e.target.value; c.move = undefined; onChange(); } }, ms.slice().sort((a, b) => a.name.localeCompare(b.name)).map((x) => h("option", { value: x.id, selected: x.id === c.moveset }, `${x.name} (${{ Melee: "fist", Sword: "sword", Fruit: "fruit" }[styleOf(x)] || x.kind})`)))),
      h("label", {}, "Move", h("select", { onchange: (e) => set("move", Number(e.target.value)) }, moves.map((m, i) => h("option", { value: i, selected: i === c.move }, `${m.nm.replace(/^.*?›\s*/, "")}: ${f2(m.a.castDamage ?? m.a.damage)} per use${m.a.cooldown ? `, ${m.a.cooldown}s` : ""}`)))),
    ),
    h("div", { class: "fhead" }, "Stat points"),
    h("div", { class: "grid4" },
      ...statNames().map((st) => num(`${st}${it && statForStyle(styleOf(it)) === st ? " (this weapon)" : ""}`, c.stats[st] ?? (st === "Defense" ? 0 : c.points), (v) => (c.stats[st] = v)))),
    h("div", { class: "fhead" }, "What they have on"),
    h("div", { class: "grid3" }, ...loadoutSlots().flatMap(pick)),
    h("div", { class: "fhead" }, "Hits"),
    h("div", { class: "grid3" },
      h("label", {}, "Crits", h("select", { onchange: (e) => set("crit", e.target.value) }, [["average", "Average them"], ["never", "Never"], ["always", "Every hit"]].map(([v, t]) => h("option", { value: v, selected: v === c.crit }, t)))),
      h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: !!c.targetLow, onchange: (e) => set("targetLow", e.target.checked) }), " Target below 50% HP")));
  return { el, moves, it };
}

// the rules the calculator follows for this game, each with where it was read
function rulesCard() {
  const R = calcRules(), sc = statScaling();
  const rows = [
    [`Stat points: damage x max(1, points x ${sc.perPoint || "?"})`, sc.where || "not found yet"],
    R.statFor ? [`Which stat a weapon uses: ${Object.entries(R.statFor).map(([k, v]) => `${k === "Melee" ? "fists" : k === "Sword" ? "swords" : k === "Fruit" ? "fruits" : k} use ${v}`).join(", ")}`, R.statForWhere || ""] : null,
    R.hp ? [`Max HP: ${R.hp.base} + ${R.hp.stat} points x ${R.hp.perPoint}, then every HP bonus multiplies`, R.hp.where || ""] : null,
    [`Damage bonuses ${damageRule().rule === "additive" ? "add up" : "multiply each other"}`, damageRule().ev === "assumed" ? "assumed" : "StatsRegistry rule read from the code"],
    R.artifactSets ? ["Artifacts: every piece and set bonus adds up into one bonus", R.artifactWhere || ""] : null,
    R.enchant ? [`Enchant: +${R.enchant.damagePerLevel}% damage, +${R.enchant.hpPerLevel}% HP per level on the accessory (+${R.enchant.drPerLevel}% DR if it has DR)`, R.enchant.where || ""] : null,
    R.blessingStyles ? [`Blessings only on: ${R.blessingStyles.join(", ")}`, R.blessingWhere || ""] : null,
    R.crit ? [`Base crit: ${R.crit.chance}% chance, +${R.crit.damage}% damage`, R.crit.where || ""] : null,
    R.drCap ? [`Damage reduction is capped at ${R.drCap}%`, R.drWhere || ""] : null,
  ].filter(Boolean);
  return h("details", { class: "card" }, h("summary", {}, `Rules this calculator uses (${rows.length})`),
    h("table", { class: "tbl" }, rows.map(([a, b]) => h("tr", {}, h("td", {}, a), h("td", { class: "muted small" }, b)))),
    R.notes ? h("div", { class: "muted small" }, R.notes) : null);
}

// ============================================================================ calculator page
V["d-loadout"] = () => {
  const main = $("#main");
  const draw = () => {
    main.innerHTML = "";
    const { el: card, moves } = loadoutForm(draw);
    const mv = moves[S.calc.move];
    const r = hitChain(mv, S.calc);
    const y = main.scrollTop;
    const result = h("div", { class: "card calc-result", id: "calc-result" }, h("h3", {}, mv ? `One use of ${mv.nm.replace(/^.*?›\s*/, "")}` : "Pick a move"),
        h("div", { class: "chainrow" }, r.links.map((l, i) => h("div", { class: `chainlink ev-${l.ev}` }, h("div", { class: "muted small" }, l.what), h("div", { class: "big" }, l.base ? f2(l.factor) : `x${f2(l.factor, 3)}`), h("div", { class: "small" }, l.src), i < r.links.length - 1 ? h("span", { class: "chainop" }, "×") : null))),
        h("div", { class: "toolbar", style: { marginTop: "10px" } }, h("div", {}, h("div", { class: "muted small" }, "Damage per use, against an enemy with no damage reduction"), h("div", { class: "bigresult" }, bigNum(r.total))),
          h("span", { class: "spacer" }), r.maxHp ? h("div", {}, h("div", { class: "muted small" }, "Your max HP"), h("div", { class: "bigresult" }, bigNum(r.maxHp)), h("div", { class: "muted small" }, r.hpSrc)) : null,
          r.dr ? h("div", { class: "muted small" }, `Your damage reduction from this build: ${f2(r.dr)}%${r.drRaw > r.dr ? ` (${f2(r.drRaw)}% before the ${f2(r.dr)}% cap)` : ""}`) : null),
        h("div", { class: "muted small evkey" }, h("span", {}, evDot("observed"), "seen in the code"), h("span", {}, evDot("inferred"), "worked out"), h("span", {}, evDot("assumed"), "picked or assumed"), h("span", {}, evDot("unknown"), "couldn't find")));
    main.append(page(h("h1", {}, "Damage calculator"),
      h("div", { class: "muted lede" }, "Pick a moveset, what the character has on and their stats. Every step shows where its number comes from."),
      h("div", { class: "calc-layout" }, card, result),
      h("button", { class: "calc-mini", onclick: () => document.getElementById("calc-result").scrollIntoView({ behavior: "smooth", block: "start" }) }, h("span", { class: "muted small" }, "Per use"), h("b", {}, bigNum(r.total)), r.maxHp ? [h("span", { class: "muted small" }, "HP"), h("b", {}, bigNum(r.maxHp))] : null),
      rulesCard(),
      h("div", { class: "toolbar" }, h("button", { class: "gold", onclick: () => go("d-fight") }, "Fight a boss with this build"),
        S.role !== "viewer" ? h("button", { title: "Reads the damage code again from the last Studio scan (after a Fatewright update). Nothing is asked of Studio.", onclick: async () => { const x = await api("POST", "/api/combat/reread", {}); if (x.error) return toast(x.error); await loadWorld(); toast(`Read the damage code again: ${x.scripts} scripts`); draw(); } }, "Read the damage code again") : null, h("button", { onclick: () => go("d-bosses") }, "Check it against every boss"))));
    main.scrollTop = y;
  };
  draw();
};

// ============================================================================ fight simulator
// Plays the fight in steps: the best move that's ready (or your order), the time each one keeps you busy,
// M1 hits in the gaps. Returns the time to kill and who did the damage.
function simulateFight({ moves, mult, hp, rotation, m1, maxTime = 900 }) {
  const ready = moves.map(() => 0), share = moves.map(() => 0), casts = moves.map(() => []), m1Hits = [];
  let t = 0, left = hp, m1dmg = 0, busy = 0;
  const order = rotation && rotation.length ? rotation : moves.map((_, i) => i).sort((a, b) => (moves[b].dmg / Math.max(0.5, moves[b].cd || 1, moves[b].busy || 0.5)) - (moves[a].dmg / Math.max(0.5, moves[a].cd || 1, moves[a].busy || 0.5)));
  while (left > 0 && t < maxTime) {
    const i = order.find((k) => moves[k] && moves[k].dmg > 0 && ready[k] <= t + 1e-9);
    if (i !== undefined) {
      const m = moves[i], d = m.dmg * mult, dur = Math.max(0.3, m.busy || 0);
      left -= d; share[i] += d; casts[i].push([t, dur]); ready[i] = t + (m.cd || 1); t += dur; busy += m.busy || 0; continue;
    }
    if (m1 && m1.dmg > 0) { const d = m1.dmg * mult; left -= d; m1dmg += d; m1Hits.push(t); t += m1.every; continue; }
    const next = Math.min(...ready.filter((x) => x > t)); t = isFinite(next) ? next : maxTime;
  }
  return { time: left <= 0 ? t : Infinity, share, casts, m1Hits, m1dmg, busy, end: Math.max(t, 1), dealt: hp - Math.max(0, left) };
}
window.simulateFight = simulateFight;
function m1Of(it) { // "M1 combo damage: 0.4 / 0.6 / 0.75; hit cooldown 0.45s"
  const m = /M1 combo damage: ([\d.\s/]+)/.exec((it && it.description) || "");
  const hits = m ? m[1].split("/").map((x) => Number(x.trim())).filter((x) => x > 0) : [];
  const cd = /hit cooldown ([\d.]+)s/.exec((it && it.description) || "");
  return hits.length ? { dmg: hits.reduce((a, b) => a + b, 0) / hits.length, every: cd ? Number(cd[1]) : 0.45, ev: cd ? "observed" : "assumed" } : null;
}
const bosses = () => (S.world.npcs || []).filter((n) => (n.kind === "boss" || n.kind === "enemy") && Number(n.health) > 0).sort((a, b) => Number(a.health) - Number(b.health));
const mmss = (s) => (!isFinite(s) ? "over 15 min" : s < 60 ? `${f2(s, 1)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);
function fightFor(calc, target) {
  const it = movesetsList().find((x) => x.id === calc.moveset);
  const ms = it && typeof movesOf === "function" ? movesOf(it, abilityList()).filter((m) => m.a) : [];
  const moves = ms.map((m) => ({ name: m.nm.replace(/^.*?›\s*/, ""), dmg: m.a.castDamage ?? m.a.damage ?? 0, cd: m.a.cooldown || 0, busy: m.a.castTime || 0, ev: m.a.castEv || "observed" }));
  const chain = hitChain(null, calc);
  const mult = chain.links.filter((l) => !l.base).reduce((a, l) => a * l.factor, 1);
  const m1 = calc.m1 === false ? null : m1Of(it);
  const sim = simulateFight({ moves, mult, hp: Number(target.health), rotation: calc.rotation === "auto" ? null : calc.order, m1 });
  return { it, moves, mult, m1, sim, chain };
}
// the boss's own attacks: its moves in the stat database (matched by its game id), per second of cooldown
function bossDps(n) {
  const id = (/Game id: (\w+)/.exec(n.notes || "") || [])[1] || n.name.replace(/\s/g, "");
  const mine = abilityList().filter((a) => a.fromGame && String(a.group || "").includes(`> ${id} >`));
  const perSec = mine.reduce((s, a) => s + ((a.castDamage ?? a.damage ?? 0) / Math.max(1, a.cooldown || 1)), 0);
  const m1 = /M1 damage ([\d.]+), every ([\d.]+)s/.exec(n.notes || "");
  const m1ps = m1 ? Number(m1[1]) / Number(m1[2]) : 0;
  return { perSec: perSec + m1ps, moves: mine.length, m1: !!m1, ev: mine.length || m1 ? "inferred" : "unknown" };
}

V["d-fight"] = () => {
  const main = $("#main");
  const draw = () => {
    main.innerHTML = "";
    const form = loadoutForm(draw).el;
    const list = bosses();
    if (!S.calc.target && list.length) S.calc.target = (list.find((n) => n.kind === "boss") || list[0]).id;
    const target = list.find((n) => n.id === S.calc.target);
    const extra = h("div", { class: "grid3" },
      h("label", {}, "Target", h("select", { onchange: (e) => { S.calc.target = e.target.value; draw(); } }, list.map((n) => h("option", { value: n.id, selected: n.id === S.calc.target }, `${n.name} (${bigNum(Number(n.health))} HP)`)))),
      h("label", {}, "Rotation", h("select", { onchange: (e) => { S.calc.rotation = e.target.value; draw(); } }, h("option", { value: "auto", selected: S.calc.rotation === "auto" }, "Best move that's ready"), h("option", { value: "order", selected: S.calc.rotation === "order" }, "My order (below)"))),
      calcRules().hp ? null : h("label", {}, "Your HP (for time to die)", h("input", { type: "number", value: S.calc.hp, placeholder: "type your max HP", oninput: (e) => { S.calc.hp = e.target.value; clearTimeout(S._hp); S._hp = setTimeout(draw, 300); } })),
      h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: S.calc.m1 !== false, onchange: (e) => { S.calc.m1 = e.target.checked; draw(); } }), " M1 hits between moves"));
    form.append(extra);
    if (!target) { main.append(page(h("h1", {}, "Fight simulator"), form, h("div", { class: "card muted" }, "No enemy with HP yet: scan the game, or give a character its HP."))); return; }
    const f = fightFor(S.calc, target);
    if (S.calc.rotation === "order") {
      S.calc.order = (S.calc.order || f.moves.map((_, i) => i)).filter((i) => i < f.moves.length);
      form.append(h("div", { class: "toolbar" }, h("span", { class: "muted" }, "Order:"), S.calc.order.map((i, k) => h("button", { class: "small", title: "Move it earlier", onclick: () => { if (k) { const o = S.calc.order; [o[k - 1], o[k]] = [o[k], o[k - 1]]; draw(); } } }, `${k + 1}. ${f.moves[i].name}`))));
    }
    const s = f.sim, end = s.end;
    const bd = bossDps(target);
    const hpBuff = f.chain.hpPct.reduce((a, p) => a * (1 + p / 100), 1);
    const myHp = f.chain.maxHp || (Number(S.calc.hp) > 0 ? Number(S.calc.hp) * hpBuff : 0);
    const ttd = myHp && bd.perSec ? myHp / (bd.perSec * (1 - Math.min(f.chain.dr, 50) / 100)) : 0;
    const lane = (name, spans, color) => h("div", { class: "lane" }, h("span", {}, name), h("div", { class: "track" }, spans.map(([a, len]) => h("i", { style: { left: `${(a / end) * 100}%`, width: `${Math.max(0.4, (len / end) * 100)}%`, background: color } }))));
    const total = s.share.reduce((a, b) => a + b, 0) + s.m1dmg;
    main.append(page(h("h1", {}, "Fight simulator"),
      h("div", { class: "muted" }, "Plays the fight over time: real cooldowns, damage per use (ticks, phases, several hits), the time each move keeps you busy (animation, cutscene), and M1 hits in the gaps."),
      form,
      h("div", { class: "stats" },
        h("div", { class: "stat" }, h("div", { class: "v" }, mmss(s.time)), h("div", { class: "l" }, `to kill ${target.name} (${bigNum(Number(target.health))} HP)`)),
        h("div", { class: "stat" }, h("div", { class: "v" }, ttd ? mmss(ttd) : "?"), h("div", { class: "l" }, ttd ? `rough time to die if its listed moves land continuously (${bd.moves} moves${bd.m1 ? " + M1" : ""}; boss AI/rotation not modeled)` : myHp ? "its attacks weren't found in the code" : "type your HP to see time to die")),
        h("div", { class: "stat" }, h("div", { class: "v" }, `${Math.round((s.busy / end) * 100)}%`), h("div", { class: "l" }, "of the fight locked in moves and cutscenes"))),
      h("div", { class: "card" }, h("h3", {}, "The fight"),
        f.moves.map((m, i) => (m.dmg > 0 ? lane(m.name, s.casts[i], "var(--gold)") : null)),
        s.m1Hits.length ? lane("M1", s.m1Hits.map((a) => [a, f.m1.every * 0.7]), "var(--jade)") : null,
        h("h3", { style: { marginTop: "14px" } }, "Who did the damage"),
        [...f.moves.map((m, i) => [m.name, s.share[i], m.ev]), ["M1", s.m1dmg, f.m1 ? f.m1.ev : "assumed"]].filter(([, d]) => d > 0).map(([n, d, ev]) => h("div", { class: "lane" }, h("span", {}, evDot(ev), n), h("div", { class: "barbox" }, h("i", { style: { width: `${(d / total) * 100}%` } })), h("span", { class: "muted small" }, `${Math.round((d / total) * 100)}%`))),
        f.moves.some((m) => !m.dmg) ? h("div", { class: "muted small" }, evDot("unknown"), `Not counted (no damage found in the code): ${f.moves.filter((m) => !m.dmg).map((m) => m.name).join(", ")}`) : null,
        h("div", { class: "muted small" }, `Every hit is multiplied by x${f2(f.mult, 3)} from this build (stat points, race, gear, your tabs, crits).`))));
  };
  draw();
};

// ============================================================================ boss check
V["d-bosses"] = () => {
  const main = $("#main");
  const draw = () => {
    main.innerHTML = "";
    const form = loadoutForm(draw).el;
    if (!calcRules().hp) form.append(h("div", { class: "grid3" }, h("label", {}, "Your HP (for time to die)", h("input", { type: "number", value: S.calc.hp, placeholder: "type your max HP", oninput: (e) => { S.calc.hp = e.target.value; clearTimeout(S._hp); S._hp = setTimeout(draw, 300); } }))));
    const rows = bosses().filter((n) => n.kind === "boss").map((n) => {
      const f = fightFor(S.calc, n), bd = bossDps(n);
      const myHp = f.chain.maxHp || (Number(S.calc.hp) > 0 ? Number(S.calc.hp) * f.chain.hpPct.reduce((a, p) => a * (1 + p / 100), 1) : 0);
      const ttd = myHp && bd.perSec ? myHp / (bd.perSec * (1 - Math.min(f.chain.dr, 50) / 100)) : 0;
      const ttk = f.sim.time;
      const verdict = !isFinite(ttk) ? ["can't kill it", "red"] : ttd && ttd < ttk ? ["dies first", "red"] : ttk < 5 ? ["too easy", "gold"] : ["beats it", "jade"];
      return { n, ttk, ttd, verdict, bd };
    });
    main.append(page(h("h1", {}, "Boss check"), h("div", { class: "muted" }, "This build against every boss: time to kill and a rough time to die. Incoming damage assumes listed attacks land as soon as their cooldowns allow; boss AI and attack rotation aren't modeled."),
      form,
      h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "Boss"), h("th", {}, "HP"), h("th", {}, "Time to kill"), h("th", {}, "Time to die"), h("th", {}, "")),
        rows.map((r) => h("tr", {}, h("td", {}, h("a", { href: `#npcs/${encodeURIComponent(r.n.id)}` }, r.n.name)), h("td", {}, bigNum(Number(r.n.health))), h("td", {}, mmss(r.ttk)), h("td", {}, r.ttd ? mmss(r.ttd) : h("span", { class: "muted" }, r.bd.perSec ? "type your HP" : "attacks not found")), h("td", {}, h("span", { class: `chip ${r.verdict[1]}` }, r.verdict[0]))))),
      rows.length ? null : h("div", { class: "card muted" }, "No bosses with HP yet.")));
  };
  draw();
};

// ============================================================================ Design menu: the balance desk
const baseDesignNav = window.renderDesignNav;
window.renderDesignNav = (nav) => {
  baseDesignNav(nav);
  const item = (view, text, n) => h("a", { class: S.view === view ? "on" : "", href: `#${view}` }, text, n ? h("span", { class: "n" }, n) : null);
  nav.append(h("div", { class: "group" }, "Balance"),
    item("d-loadout", "Damage calculator (builds)", (S.world.loadouts || []).length || undefined), item("d-fight", "Fight simulator"), item("d-bosses", "Boss check"),
    ...(window.extraBalanceNav ? window.extraBalanceNav(item) : []));
};

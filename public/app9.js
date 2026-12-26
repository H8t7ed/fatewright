// Fatewright: balance tools. Passes for any number (races, gear, your tabs), snapshots and what changed,
// targets with an outlier finder and the power curve, progression (levels, rewards, gaps), roll odds,
// the economy (where currencies come from and go) and the paid random items check (a Roblox rule).
"use strict";
const nf = (x, d = 2) => (x === undefined || x === null || isNaN(x) ? "–" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d }));
const tabName = (type) => (type === "races" ? "Races" : type === "items" ? "Items" : ((S.world.meta.tabs || []).find((t) => t.id === type) || {}).name || type);

// ============================================================================ passes for any number
// A change to a buff (a race's damage, an accessory's reduction, a trait's multiplier...) goes into a pass as
// entry:<type>:<id>:<row>, next to the move changes. Nothing is ever written into the game from these.
function buffRowsOf(type, d) {
  if (type === "races") return (d.traits || []).map((t, i) => { const m = /^([+-]?\d+(?:\.\d+)?%?)\s+(.+)$/.exec(String(t)); return m ? { i, stat: m[2], value: m[1] } : null; }).filter(Boolean);
  if (type === "items" && !(d.buffs || []).length) return window.buffsOf ? buffsOf("items", d).map((b, i) => ({ i, stat: b.stat, value: b.mult ? `x${b.mult}` : `${b.pct}%` })) : [];
  return (d.buffs || []).map((b, i) => ({ i, stat: b.stat, value: b.value })).filter((x) => x.stat);
}
function proposeCard(type, d) {
  const rows = buffRowsOf(type, d);
  if (!rows.length || S.role === "viewer") return null;
  const drafts = (S.world.passes || []).filter((p) => p.status !== "approved");
  const passSel = h("select", {}, drafts.map((p) => h("option", { value: p.id }, p.name)), h("option", { value: "__new" }, "+ New pass..."));
  const inputs = rows.map((r) => { const key = `entry:${type}:${d.__origId || d.id}:${r.i}`; const cur = drafts.map((p) => p.changes[key]).find(Boolean); return { r, key, input: h("input", { placeholder: r.value, value: cur ? cur.to : "", style: { maxWidth: "120px" } }) }; });
  const reason = h("input", { placeholder: "why (overtuned, undertuned...)" });
  return h("div", { class: "card" }, h("h3", {}, "Propose new numbers (into a rebalance pass)"),
    h("div", { class: "muted small" }, "Type a new value next to the ones you'd change. It goes into a pass with before and after; the game is never changed from here."),
    h("table", { class: "tbl" }, inputs.map(({ r, input }) => h("tr", {}, h("td", {}, r.stat), h("td", { class: "muted" }, r.value), h("td", {}, input)))),
    h("div", { class: "toolbar" }, passSel, reason, h("button", { class: "gold", onclick: async () => {
      let pass = drafts.find((p) => p.id === passSel.value);
      if (!pass) { const name = prompt("Name the new pass", "Balancing Update"); if (!name) return; pass = { id: `pass_${Date.now().toString(36)}`, name, status: "draft", changes: {}, notes: "", targetHealth: 100, created: Date.now(), createdBy: S.me.name }; }
      let n = 0;
      for (const { r, key, input } of inputs) {
        if (input.value.trim() === "") { if (pass.changes[key]) { delete pass.changes[key]; n++; } continue; }
        pass.changes[key] = { kind: "entry", type, id: d.__origId || d.id, index: r.i, name: `${d.name}: ${r.stat}`, stat: r.stat, from: r.value, to: input.value.trim(), reason: reason.value || undefined };
        n++;
      }
      const res = await api("PUT", "/api/item/passes", pass);
      S.world.passes = (S.world.passes || []).filter((p) => p.id !== res.item.id).concat(res.item);
      toast(`${n} change${n === 1 ? "" : "s"} in “${pass.name}”`);
    } }, "Put into the pass")));
}
const prevExtras9 = window.editorExtras;
window.editorExtras = (box, type, d) => {
  if (prevExtras9) prevExtras9(box, type, d);
  const custom = (S.world.meta.tabs || []).some((t) => t.id === type);
  if (type === "races" || custom || (type === "items" && d.kind === "armor")) { const c = proposeCard(type, d); if (c) box.append(c); }
};
// the pass page lists these too, and patch notes include them
const entryChanges = (pass) => Object.entries(pass.changes || {}).filter(([k]) => k.startsWith("entry:"));
const basePatchNotes = window.patchNotes;
window.patchNotes = patchNotes = (pass, all) => {
  let text = basePatchNotes(pass, all);
  const by = {};
  for (const [, ch] of entryChanges(pass)) (by[tabName(ch.type)] = by[tabName(ch.type)] || []).push(`• **${ch.name}**: ${ch.from} → ${ch.to}${ch.reason ? ` *(${ch.reason})*` : ""}`);
  const extra = Object.entries(by).map(([g, l]) => `__${g}__\n${l.join("\n")}\n`).join("\n");
  return extra ? text.replace(/\n?$/, `\n${extra}`) : text;
};
const baseRebalance = V["d-rebalance"];
V["d-rebalance"] = (...args) => {
  baseRebalance(...args);
  const pass = S.passSel && (S.world.passes || []).find((p) => p.id === (S.passSel.id || S.passSel));
  const ch = pass ? entryChanges(pass) : [];
  if (!pass || !ch.length) return;
  const pg = document.querySelector("#main .page");
  if (!pg) return;
  const locked = pass.status === "approved";
  pg.append(h("div", { class: "card" }, h("h3", {}, `Other numbers in this pass (${ch.length})`),
    h("div", { class: "muted small" }, "Races, gear and your tabs. These stay in Fatewright: change them in the game yourself (they're in the patch notes)."),
    h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "What"), h("th", {}, "Now"), h("th", {}, "New"), h("th", {}, "Why"), h("th", {}, "")),
      ch.map(([key, c]) => h("tr", {}, h("td", {}, h("a", { href: `#${c.type}/${encodeURIComponent(c.id)}` }, c.name)), h("td", { class: "muted" }, c.from), h("td", {}, c.to), h("td", { class: "muted" }, c.reason || ""),
        h("td", {}, locked ? null : h("button", { class: "ghost", onclick: async () => { delete pass.changes[key]; await api("PUT", "/api/item/passes", pass); V["d-rebalance"](...args); } }, "Remove")))))));
};

// ============================================================================ snapshots and what changed
// A snapshot keeps every entry's numbers and names at a version; comparing shows what changed since.
function snapshotData() {
  const keep = (x) => { const o = {}; for (const [k, v] of Object.entries(x)) if (["name", "kind", "grade", "rarity", "epithet", "health", "level", "type", "giver", "traits", "buffs", "moves", "steps", "location"].includes(k)) o[k] = v; return o; };
  const data = {};
  for (const type of ["quests", "npcs", "items", "races", "locations", ...(S.world.meta.tabs || []).map((t) => t.id)]) { data[type] = {}; for (const x of S.world[type] || []) data[type][x.id] = keep(x); }
  data.moves = {};
  for (const a of (typeof abilityList === "function" ? abilityList() : [])) data.moves[a.key] = { name: a.name, damage: a.damage, castDamage: a.castDamage, cooldown: a.cooldown, range: a.range };
  return data;
}
function diffSnapshots(oldD, newD) {
  const out = [];
  for (const type of new Set([...Object.keys(oldD || {}), ...Object.keys(newD || {})])) {
    const a = (oldD || {})[type] || {}, b = (newD || {})[type] || {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[id], y = b[id];
      const name = (y || x).name || id;
      if (!x) { out.push({ type, id, name, kind: "Added" }); continue; }
      if (!y) { out.push({ type, id, name, kind: "Removed" }); continue; }
      const fields = Object.keys({ ...x, ...y }).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
      if (fields.length) out.push({ type, id, name, kind: "Changed", fields: fields.map((f) => ({ f, from: x[f], to: y[f] })) });
    }
  }
  return out;
}
const showVal = (v) => (v === undefined ? "–" : typeof v === "object" ? (Array.isArray(v) ? `${v.length} entries` : "…") : String(v));
V["d-snapshots"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const snaps = (S.world.snapshots || []).slice().sort((a, b) => b.at - a.at);
  const sel = S.snapSel && snaps.find((s) => s.id === S.snapSel) || snaps[0];
  const changes = sel ? diffSnapshots(sel.data, snapshotData()) : [];
  const typeLabel = (t) => (t === "moves" ? "Moves" : tabName(t)[0].toUpperCase() + tabName(t).slice(1));
  const notes = () => [`**Changes since ${sel.name}**`, ...changes.slice(0, 200).map((c) => c.kind === "Changed" ? `• ${typeLabel(c.type)}: **${c.name}** ${c.fields.slice(0, 3).map((f) => `${f.f} ${showVal(f.from)} → ${showVal(f.to)}`).join(", ")}` : `• ${c.kind}: ${typeLabel(c.type)} **${c.name}**`)].join("\n");
  main.append(page(h("h1", {}, "Snapshots and changes"),
    h("div", { class: "muted" }, "Freeze the game's numbers at a version, then see everything that changed since: quests, characters, items, races, your tabs and moves."),
    h("div", { class: "toolbar" },
      S.role !== "viewer" ? h("button", { class: "gold", onclick: async () => {
        const name = prompt("Name this snapshot (for example the version)", `Version ${new Date().toLocaleDateString()}`);
        if (!name) return;
        const r = await api("PUT", "/api/item/snapshots", { id: `snap_${Date.now().toString(36)}`, name, version: name, at: Date.now(), data: snapshotData() });
        S.world.snapshots = (S.world.snapshots || []).concat(r.item); S.snapSel = r.item.id; V["d-snapshots"]();
      } }, "Take a snapshot") : null,
      snaps.length ? h("select", { onchange: (e) => { S.snapSel = e.target.value; V["d-snapshots"](); } }, snaps.map((s) => h("option", { value: s.id, selected: sel && s.id === sel.id }, `Since ${s.name} (${new Date(s.at).toLocaleDateString()})`))) : null,
      sel ? h("button", { onclick: () => { navigator.clipboard.writeText(notes()).then(() => toast("Copied for Discord")); } }, "Copy as patch notes") : null),
    !sel ? h("div", { class: "card muted" }, "No snapshot yet: take one now, and later this page shows everything that changed since.") :
      h("div", { class: "card" }, h("h3", {}, `${changes.length} changes since ${sel.name}`),
        changes.length ? h("table", { class: "tbl" }, h("tr", {}, h("th", {}, ""), h("th", {}, "What"), h("th", {}, "Change")),
          changes.slice(0, 400).map((c) => h("tr", {}, h("td", {}, h("span", { class: `chip ${c.kind === "Added" ? "jade" : c.kind === "Removed" ? "red" : "gold"}` }, c.kind)), h("td", {}, `${typeLabel(c.type)}: `, c.type === "moves" ? c.name : h("a", { href: `#${c.type}/${encodeURIComponent(c.id)}` }, c.name)),
            h("td", { class: "muted" }, c.fields ? c.fields.slice(0, 4).map((f) => `${f.f}: ${showVal(f.from)} → ${showVal(f.to)}`).join("; ") : "")))) : h("div", { class: "muted" }, "Nothing changed yet."))));
};

// ============================================================================ targets, outliers, power curve
const RARITY_RANK = ["Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythical", "Secret"];
const rarityOf = (x) => x.rarity || (x.epithet ? String(x.epithet).split(" ")[0] : "") || x.grade || "";
function damagePctOf(type, x) { // the entry's all-damage bonus as a percent (a multiplier counts as its percent)
  return (window.buffsOf ? buffsOf(type, x) : []).filter((b) => b.kind === "damage").reduce((a, b) => a + (b.mult ? (b.mult - 1) * 100 : b.pct), 0);
}
const DEFAULT_TARGETS = [
  { id: "kit_ratio", kind: "kit-ratio", text: "No moveset is more than 3x the middle one of its group", value: 3 },
  { id: "tier_step", kind: "tier-step", text: "Inside one rarity, damage bonuses are within 20 points of each other", value: 20 },
  { id: "dr_cap", kind: "cap", text: "No single item gives more than 20% damage reduction", value: 20 },
  { id: "gear_tier", kind: "gear", text: "No accessory is more than 1.5x the next strongest regular one", value: 1.5 },
];
function checkTargets() {
  const targets = (S.world.targets || []).length ? S.world.targets : DEFAULT_TARGETS;
  const all = typeof abilityList === "function" ? abilityList() : [];
  const out = [];
  for (const t of targets) {
    const v = Number(t.value);
    if (t.kind === "kit-ratio" && typeof movesOf === "function") {
      const groups = {};
      for (const it of (S.world.items || []).filter((x) => ["moveset", "weapon", "fruit"].includes(x.kind))) { const k = kitDps(movesOf(it, all)); if (k > 0) (groups[window.movesetGroup ? movesetGroup(it) : "Other"] = groups[window.movesetGroup ? movesetGroup(it) : "Other"] || []).push([it, k]); }
      for (const [g, list] of Object.entries(groups)) { const sorted = list.map(([, k]) => k).sort((a, b) => a - b); const med = sorted[Math.floor(sorted.length / 2)]; for (const [it, k] of list) if (med && k / med > v) out.push({ t, what: it.name, link: `#items/${encodeURIComponent(it.id)}`, detail: `${nf(k / med)}x the middle ${g.toLowerCase()} moveset (${nf(k, 1)} vs ${nf(med, 1)} damage per second of cooldown)` }); }
    }
    if (t.kind === "tier-step") for (const [type, list] of [["races", S.world.races || []], ...(S.world.meta.tabs || []).map((tb) => [tb.id, S.world[tb.id] || []])]) {
      const by = {};
      for (const x of list) { const r = rarityOf(x); const d = damagePctOf(type, x); if (r && d) (by[r] = by[r] || []).push([x, d]); }
      for (const [r, xs] of Object.entries(by)) { if (xs.length < 2) continue; const ds = xs.map(([, d]) => d); const lo = Math.min(...ds), hi = Math.max(...ds); if (hi - lo > v) out.push({ t, what: `${tabName(type)}: ${r}`, link: `#${type}`, detail: `damage bonuses from +${nf(lo)}% (${xs.find(([, d]) => d === lo)[0].name}) to +${nf(hi)}% (${xs.find(([, d]) => d === hi)[0].name}) for the same rarity` }); }
    }
    if (t.kind === "cap") for (const it of (S.world.items || []).filter((x) => x.kind === "armor")) { const dr = (window.buffsOf ? buffsOf("items", it) : []).filter((b) => b.kind === "dr").reduce((a, b) => a + (b.pct || 0), 0); if (dr > v) out.push({ t, what: it.name, link: `#items/${encodeURIComponent(it.id)}`, detail: `${nf(dr)}% damage reduction` }); }
    if (t.kind === "gear") {
      const gear = (S.world.items || []).filter((x) => x.kind === "armor").map((it) => [it, damagePctOf("items", it)]).filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]);
      const ds = gear.map(([, d]) => d), med = ds[Math.floor(ds.length / 2)] || 0;
      for (let i = 0; i < gear.length - 1; i++) { const [it, d] = gear[i]; const next = gear.slice(i + 1).find(([, d2]) => d2 < d); if (next && d > med && d / next[1] > v) out.push({ t, what: it.name, link: `#items/${encodeURIComponent(it.id)}`, detail: `+${nf(d)}% damage, the next one down is +${nf(next[1])}% (${next[0].name})` }); }
    }
  }
  return out;
}
window.checkTargets = checkTargets;
function powerCurve() { // the best total damage multiplier you can reach at each rarity (best race x best of every tab x best accessory)
  const pools = [["races", S.world.races || []], ["items", (S.world.items || []).filter((x) => x.kind === "armor")], ...(S.world.meta.tabs || []).map((t) => [t.id, S.world[t.id] || []])];
  return RARITY_RANK.map((r, ri) => {
    let mult = 1; const parts = [];
    for (const [type, list] of pools) {
      const ok = list.filter((x) => { const rr = RARITY_RANK.indexOf(rarityOf(x)); return rr >= 0 && rr <= ri; });
      let best = null, bestV = 0;
      for (const x of ok) { const v = damagePctOf(type, x); if (v > bestV) { bestV = v; best = x; } }
      if (best) { mult *= 1 + bestV / 100; parts.push(`${best.name} +${nf(bestV)}%`); }
    }
    return { r, mult, parts };
  });
}
V["d-targets"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const list = (S.world.targets || []).length ? S.world.targets : DEFAULT_TARGETS;
  const hits = checkTargets();
  const curve = powerCurve();
  const maxM = Math.max(...curve.map((c) => c.mult), 1);
  const editT = (t) => {
    const text = h("input", { value: t ? t.text : "" }), val = h("input", { type: "number", value: t ? t.value : "" });
    const kind = h("select", {}, [["kit-ratio", "Moveset vs the middle of its group (x)"], ["tier-step", "Spread inside one rarity (points)"], ["cap", "Damage reduction per item (%)"], ["gear", "Accessory vs the next one down (x)"]].map(([v, l]) => h("option", { value: v, selected: t && t.kind === v }, l)));
    modal(t ? "Edit target" : "New target", [h("label", {}, "What 'right' looks like", text), h("div", { class: "grid2" }, h("label", {}, "Check", kind), h("label", {}, "Value", val))], async () => {
      if (!(S.world.targets || []).length) for (const d of DEFAULT_TARGETS) await api("PUT", "/api/item/targets", d);
      const r = await api("PUT", "/api/item/targets", { id: t ? t.id : `target_${Date.now().toString(36)}`, text: text.value || "My target", kind: kind.value, value: Number(val.value) || 0 });
      await loadWorld(); V["d-targets"](); toast(`Saved “${r.item.text}”`);
    });
  };
  main.append(page(h("h1", {}, "Targets and outliers"),
    h("div", { class: "muted" }, "Write down what 'right' looks like for this game. Fatewright checks every moveset, race, tab entry and accessory against it."),
    h("div", { class: "card" }, h("h3", {}, "Your targets"), list.map((t) => h("div", { class: "row", onclick: () => S.role !== "viewer" && editT(t) }, h("div", { class: "t" }, t.text), h("div", { class: "s" }, `${hits.filter((x) => x.t.id === t.id).length} outside`))), S.role !== "viewer" ? h("button", { class: "small", onclick: () => editT(null) }, "+ Add a target") : null),
    h("div", { class: "card" }, h("h3", {}, `Outside your targets (${hits.length})`), hits.length ? h("table", { class: "tbl" }, hits.slice(0, 200).map((x) => h("tr", {}, h("td", {}, h("a", { href: x.link }, x.what)), h("td", { class: "muted" }, x.detail), h("td", { class: "muted small" }, x.t.text)))) : h("div", { class: "muted" }, "Everything is inside your targets.")),
    h("div", { class: "card" }, h("h3", {}, "Power curve"), h("div", { class: "muted small" }, "The best damage multiplier a player can stack at each rarity (best race, best of each tab, best accessory, all multiplied). A big jump means one tier outclasses everything before it."),
      curve.map((c) => h("div", { class: "lane" }, h("span", {}, c.r), h("div", { class: "barbox" }, h("i", { style: { width: `${(Math.log(c.mult) / Math.log(maxM || 2)) * 100}%` } })), h("span", { class: "muted small", title: c.parts.join(", ") }, `x${nf(c.mult, 1)}`))))));
};

// ============================================================================ progression: levels, rewards, gaps
function questLevel(q) { const m = /(?:Recommended level|Requires Level)\s*([\d,]+)/i.exec(`${q.notes || ""} ${q.summary || ""}`); return m ? Number(m[1].replace(/,/g, "")) : undefined; }
V["d-progress"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const qs = (S.world.quests || []).map((q) => ({ q, lvl: questLevel(q), money: rewardOf(q, "money"), xp: rewardOf(q, "xp"), gems: rewardOf(q, "gems") })).filter((x) => x.lvl !== undefined).sort((a, b) => a.lvl - b.lvl);
  const gaps = [];
  for (let i = 1; i < qs.length; i++) { const d = qs[i].lvl - qs[i - 1].lvl; if (d >= Math.max(1500, (qs[i - 1].lvl || 1) * 0.15)) gaps.push({ from: qs[i - 1], to: qs[i], d }); }
  const odd = qs.filter((x, i) => i > 0 && x.xp && qs[i - 1].xp && x.xp < qs[i - 1].xp * 0.5);
  const first = qs.length ? qs[0] : null;
  main.append(page(h("h1", {}, "Progression"),
    h("div", { class: "muted" }, "Quests in level order with what they pay, and the stretches with nothing new. Levels come from each quest's notes (recommended level or requirement)."),
    qs.length ? null : h("div", { class: "card muted" }, "No quest has a level yet (the notes say “Recommended level …” for quests read from the game)."),
    gaps.length ? h("div", { class: "card" }, h("h3", {}, `Gaps (${gaps.length})`), gaps.map((g) => h("div", { class: "row" }, h("div", { class: "t" }, `Levels ${nf(g.from.lvl)} to ${nf(g.to.lvl)}: no new quest for ${nf(g.d)} levels`), h("div", { class: "s" }, `${g.from.q.name} → ${g.to.q.name}`)))) : null,
    first && first.xp && first.lvl === 0 ? h("div", { class: "card" }, h("h3", {}, "Worth a look"), h("div", {}, `${first.q.name} (level 0) pays ${nf(first.xp)} XP.`), odd.slice(0, 10).map((x) => h("div", { class: "muted small" }, `${x.q.name} (level ${nf(x.lvl)}) pays less XP than the quest before it.`))) : null,
    h("div", { class: "card" }, h("h3", {}, "The route"), h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "Level"), h("th", {}, "Quest"), h("th", {}, "Island"), h("th", {}, "Money"), h("th", {}, "XP"), h("th", {}, "Gems")),
      qs.map((x) => h("tr", {}, h("td", {}, nf(x.lvl)), h("td", {}, h("a", { href: `#quests/${encodeURIComponent(x.q.id)}` }, x.q.name)), h("td", { class: "muted" }, x.q.location ? nameIn("locations", x.q.location) : ""), h("td", {}, nf(x.money)), h("td", {}, nf(x.xp)), h("td", {}, nf(x.gems))))))));
};
function rewardOf(q, varId) { const o = (q.outcomes || [])[0]; const e = o && (o.effects || []).find((x) => x.target === varId && x.op === "add"); return e ? Number(e.value) : undefined; }

// ============================================================================ rolls and the economy
// Rarity chances per tab (meta.tabs[].rarityChances, or races: meta.raceRolls): the chance of one entry =
// its rarity's chance / how many entries share it (the game picks one of them at random).
function rollTable(type) {
  const tab = (S.world.meta.tabs || []).find((t) => t.id === type);
  const conf = type === "races" ? S.world.meta.raceRolls : tab && tab.rolls;
  return conf || null;
}
V["d-economy"] = async () => {
  const main = $("#main");
  main.innerHTML = "";
  const types = [["races", "Races"], ...(S.world.meta.tabs || []).map((t) => [t.id, t.name])].filter(([t]) => rollTable(t));
  const rows = [];
  for (const [type, name] of types) {
    const conf = rollTable(type);
    const list = (S.world[type] || []).filter((x) => !(x.epithet || "").includes("questline only"));
    for (const [rarity, pct] of Object.entries(conf.chances || {})) {
      const inR = list.filter((x) => rarityOf(x) === rarity);
      if (!inR.length || !(pct > 0)) continue;
      const p = pct / 100 / inR.length;
      rows.push({ name, rarity, pct, count: inR.length, each: p, rolls: 1 / p, pity: conf.pity && conf.pity[rarity], item: conf.item });
    }
  }
  // currencies: quest rewards in (world values), costs out (quest notes "Costs: ...")
  const income = {}, costs = {};
  for (const q of S.world.quests || []) {
    for (const e of ((q.outcomes || [])[0] || {}).effects || []) if (e.op === "add" && Number(e.value) > 0) (income[e.target] = income[e.target] || []).push([q, Number(e.value)]);
    const m = /Costs?(?: to start)?: ([^.]+)\./.exec(q.notes || "");
    if (m) for (const part of m[1].split(",")) { const mm = /([\d,]+)\s+(.+)/.exec(part.trim()); if (mm) (costs[mm[2].trim()] = costs[mm[2].trim()] || []).push([q, Number(mm[1].replace(/,/g, ""))]); }
  }
  const sumOf = (l) => l.reduce((a, [, v]) => a + v, 0);
  let paid = null;
  try { paid = await api("GET", "/api/checks/paidrandom"); } catch {}
  main.innerHTML = "";
  main.append(page(h("h1", {}, "Rolls and economy"),
    h("div", { class: "muted" }, "What it costs to get things, where currencies come from and where they go, and the Roblox rule for paid random items."),
    h("div", { class: "card" }, h("h3", {}, "Rolls to get one specific entry"),
      rows.length ? h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "Tab"), h("th", {}, "Rarity"), h("th", {}, "Rarity chance"), h("th", {}, "Entries"), h("th", {}, "One of them"), h("th", {}, "Rolls on average"), h("th", {}, "Pity")),
        rows.map((r) => h("tr", {}, h("td", {}, r.name), h("td", {}, r.rarity), h("td", {}, `${nf(r.pct, 3)}%`), h("td", {}, r.count), h("td", {}, `${nf(r.each * 100, 4)}%`), h("td", {}, nf(r.rolls, 0)), h("td", { class: "muted" }, r.pity ? `guaranteed by ${nf(r.pity, 0)}` : "")))) : h("div", { class: "muted" }, "No roll chances yet: they come from the game's configs (a scan fills them for the tabs it understands) or Tab... settings.")),
    h("div", { class: "card" }, h("h3", {}, "Where currencies come from (quests)"),
      Object.keys(income).length ? h("table", { class: "tbl" }, Object.entries(income).map(([cur, l]) => h("tr", {}, h("td", {}, nameIn("variables", cur)), h("td", {}, `${l.length} quests`), h("td", {}, `${nf(sumOf(l), 0)} in total`), h("td", { class: "muted small" }, `most: ${l.sort((a, b) => b[1] - a[1]).slice(0, 2).map(([q, v]) => `${q.name} ${nf(v, 0)}`).join(", ")}`)))) : h("div", { class: "muted" }, "No quest rewards found."),
      h("h3", { style: { marginTop: "12px" } }, "Where they go (costs in quests and unlocks)"),
      Object.keys(costs).length ? h("table", { class: "tbl" }, Object.entries(costs).sort((a, b) => sumOf(b[1]) - sumOf(a[1])).slice(0, 30).map(([what, l]) => h("tr", {}, h("td", {}, what), h("td", {}, `${l.length} unlocks`), h("td", {}, `${nf(sumOf(l), 0)} in total`), h("td", { class: "muted small" }, l.slice(0, 3).map(([q, v]) => `${q.name} ${nf(v, 0)}`).join(", "))))) : h("div", { class: "muted" }, "No costs found in quest notes.")),
    h("div", { class: "card" }, h("h3", {}, "Paid random items (Roblox rule)"),
      h("div", { class: "muted small" }, "Roblox requires the odds of paid random items (crates, rerolls, chests sold for Robux) to be shown before buying, and a PolicyService check so players in places where they're restricted can't buy them."),
      !paid ? h("div", { class: "muted" }, "Couldn't check: scan the game first.") : [
        h("div", { class: "toolbar" }, h("span", { class: `chip ${paid.policy.length ? "jade" : "red"}` }, paid.policy.length ? `PolicyService check found (${paid.policy.length} places)` : "No PolicyService check found in the code"), h("span", { class: "muted small" }, `${paid.items.length} paid items look random`)),
        paid.policy.slice(0, 5).map((p) => h("div", { class: "muted small" }, `${p.path}:${p.line} ${p.text}`)),
        h("table", { class: "tbl" }, paid.items.slice(0, 80).map((x) => h("tr", {}, h("td", {}, x.name), h("td", {}, h("span", { class: `chip ${x.odds ? "jade" : "red"}` }, x.odds ? "odds text found" : "no odds text found")), h("td", { class: "muted small" }, x.odds ? `${x.odds.path}:${x.odds.line}` : "")))),
        h("div", { class: "muted small" }, "A finding here is a pointer, not proof: check the purchase screen in the game."),
      ])));
};

// ============================================================================ menu
const prevExtraNav = window.extraBalanceNav;
window.extraBalanceNav = (item) => [...(prevExtraNav ? prevExtraNav(item) : []), item("d-targets", "Targets and outliers", checkTargets().length || undefined), item("d-progress", "Progression"), item("d-economy", "Rolls and economy"), item("d-snapshots", "Snapshots and changes", (S.world.snapshots || []).length || undefined)];

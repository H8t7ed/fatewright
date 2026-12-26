// Combat reader: works out how a game's damage works by reading its code (never running it).
//   1. damage sinks: where damage is finally applied (Humanoid:TakeDamage(x), Health -= x, :Damage(x)...)
//   2. the formula: x traced back through its function: every `local m = ...`, `m *= ...`, stat read,
//      config value and the if-branch it sits in (blocked / guard broken / backstab...)
//   3. stats: which stats the formula reads, their default values, and every source that changes them
//      (races, bloodlines, items, traits, realms...: data like { Stat = "X", Multiplier = 0.85 } or
//      { DamageMultiplier = 1.25 }, and code like stats:SetModifier(src, "X", { Multiplier = ... }))
//   4. the stacking rule, read from the stats code (flat bonuses add, multipliers multiply...)
//   5. moves / abilities: data entries with damage + cooldown/range/etc. (the stat database)
//   6. hard-coded damage: TakeDamage(75) style hits that skip the formula
// Everything carries its file and line, and how sure the reader is. Used by server.js for plugin and
// folder scans; the app shows it under Design > How damage works.
"use strict";
const L = require("./luauparse.js");

const isObj = (v) => v && typeof v === "object" && !(v instanceof L.Expr);
const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, "");

// ------------------------------------------------------------------------------------------ structure

// Function ranges and the if-conditions around each line, from the token stream.
function structure(src) {
  const T = L.tokenize(src);
  const fns = []; // { name, start, end }
  const conds = new Map(); // line -> [condition text...]
  const stack = []; // { kind, name?, start, cond? }
  const owned = new Set();
  const text = (a, b) => {
    let out = "";
    for (let k = a; k < b; k++) {
      const x = T[k], v = x.t === "str" ? JSON.stringify(x.v) : x.v;
      const tight = x.t === "sym" && [".", ":", "(", ")", "[", "]", ","].includes(v);
      const prevTight = k > a && T[k - 1].t === "sym" && [".", ":", "(", "["].includes(T[k - 1].v);
      out += (out && !tight && !prevTight ? " " : "") + v + (v === "," ? " " : "");
    }
    return out.replace(/\s+/g, " ").trim();
  };
  const condsNow = () => stack.filter((s) => s.kind === "if" && s.cond).map((s) => s.cond);
  let lastLine = 0;
  for (let i = 0; i < T.length; i++) {
    const x = T[i];
    if (x.line !== lastLine) { for (let l = lastLine + 1; l <= x.line; l++) conds.set(l, condsNow()); lastLine = x.line; }
    if (x.t !== "kw") continue;
    if (x.v === "function") {
      // name: tokens between `function` and `(`; or `local name = function`
      let j = i + 1, name = "";
      while (j < T.length && T[j].v !== "(" && j - i < 12) { name += T[j].v; j++; }
      if (!name && T[i - 1] && T[i - 1].v === "=") { let k = i - 2; const parts = []; while (k >= 0 && (T[k].t === "name" || T[k].v === ".") && parts.length < 8) { parts.unshift(T[k].v); k--; } name = parts.join(""); }
      const params = [];
      if (T[j] && T[j].v === "(") for (let k = j + 1; k < T.length && T[k].v !== ")" && k - j < 40; k++) if (T[k].t === "name" && (T[k - 1].v === "(" || T[k - 1].v === ",")) params.push(T[k].v);
      stack.push({ kind: "function", name: name || "(anonymous)", start: x.line, params });
    } else if (x.v === "if") {
      let j = i + 1; while (j < T.length && !(T[j].t === "kw" && T[j].v === "then")) j++;
      stack.push({ kind: "if", start: x.line, cond: text(i + 1, j) });
    } else if (x.v === "elseif") {
      let j = i + 1; while (j < T.length && !(T[j].t === "kw" && T[j].v === "then")) j++;
      const top = stack[stack.length - 1]; if (top && top.kind === "if") top.cond = `elseif ${text(i + 1, j)}`;
    } else if (x.v === "else") {
      const top = stack[stack.length - 1]; if (top && top.kind === "if") top.cond = top.cond ? `not (${top.cond.replace(/^elseif /, "")})` : "else";
    } else if (x.v === "while" || x.v === "for") {
      stack.push({ kind: "loop", start: x.line });
      let d = 0;
      for (let k = i + 1; k < T.length; k++) {
        const y = T[k];
        if (y.t === "sym" && "({[".includes(y.v)) d++; else if (y.t === "sym" && ")}]".includes(y.v)) d--;
        else if (d === 0 && y.t === "kw" && y.v === "do") { owned.add(k); break; }
      }
    } else if (x.v === "do") { if (!owned.has(i)) stack.push({ kind: "do", start: x.line }); }
    else if (x.v === "repeat") stack.push({ kind: "repeat", start: x.line });
    else if (x.v === "end" || x.v === "until") {
      const top = stack.pop();
      if (top && top.kind === "function") fns.push({ name: top.name, start: top.start, end: x.line, params: top.params || [] });
    }
  }
  return { fns, conds };
}

// ------------------------------------------------------------------------------------------ formula tracing

const SINK_RES = [
  { re: /([\w.:"'\[\]()]+?)\s*:\s*TakeDamage\s*\(/, kind: "TakeDamage" },
  { re: /([\w.:"'\[\]()]+?)\s*:\s*(?:Damage|DealDamage|ApplyDamage|InflictDamage|Hurt)\s*\(/, kind: "Damage call" },
  { re: /\.Health\s*-=\s*/, kind: "Health -=" },
  { re: /\.Health\s*=\s*[\w.:]*\.Health\s*-\s*/, kind: "Health = Health -" },
];

// The argument of a call starting at `open` (index of "(") in a line: balanced parentheses.
function callArg(line, open) {
  let d = 0;
  for (let i = open; i < line.length; i++) {
    if (line[i] === "(") d++;
    else if (line[i] === ")") { d--; if (d === 0) return line.slice(open + 1, i); }
  }
  return line.slice(open + 1);
}
function splitTop(s, sep) { // split on a separator at bracket depth 0
  const out = []; let d = 0, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--;
    if (d === 0 && s.startsWith(sep, i)) { out.push(cur); cur = ""; i += sep.length - 1; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
const stripMax = (e) => { // math.max(0, x) / math.clamp(x, a, b) / (x) -> x
  let s = e.trim();
  for (let k = 0; k < 4; k++) {
    let m = /^math\.max\(\s*0\s*,\s*([\s\S]+)\)$/.exec(s); if (m && splitTop(m[1], ",").length === 1) { s = m[1].trim(); continue; }
    m = /^math\.clamp\(([\s\S]+)\)$/.exec(s); if (m) { const parts = splitTop(m[1], ","); if (parts.length === 3) { s = parts[0]; continue; } }
    m = /^math\.(max|min)\(([\s\S]+)\)$/.exec(s); if (m && callArg(s, s.indexOf("(")).length === s.length - s.indexOf("(") - 2) { const parts = splitTop(m[2], ","); if (parts.length === 2) { const num = parts.findIndex((x) => /^-?\d+(\.\d+)?$/.test(x.trim())); if (num >= 0) { s = parts[1 - num].trim(); continue; } } }
    m = /^math\.(floor|ceil|round)\(([\s\S]+)\)$/.exec(s); if (m && callArg(s, s.indexOf("(")).length === s.length - s.indexOf("(") - 2) { s = m[2].trim(); continue; }
    if (s.startsWith("(") && s.endsWith(")") && callArg(s, 0).length === s.length - 2) { s = s.slice(1, -1).trim(); continue; }
    m = /^([\s\S]+?)\s+or\s+-?\d+(\.\d+)?$/.exec(s); if (m && splitTop(m[1], ",").length === 1) { s = m[1].trim(); continue; }
    break;
  }
  return s;
};

// Describes one multiplicative / additive term of a damage expression.
function describeTerm(term, ctx) {
  const t = stripMax(term);
  let m = /(\w+)\s*(?::|\.)\s*GetComponent\(\s*["']Stats["']\s*\)\s*:\s*Get\(\s*["'](\w+)["']\s*\)/.exec(t)
    || /(\w+)?[\w.:()"']*?:\s*(?:Get|GetStat|GetValue)\(\s*["'](\w+)["']\s*\)/.exec(t);
  if (m) return { kind: "stat", stat: m[2], owner: ownerOf(m[1] || t), text: t };
  m = /(\w+)?[\w.:()"']*?:\s*GetAttribute\(\s*["'](\w+)["']\s*\)/.exec(t);
  if (m) return { kind: "stat", stat: m[2], owner: ownerOf(m[1] || t), text: t, attribute: true };
  m = /^(\w+)\.(?:Stats|Attributes|Data)\.(\w+)$/.exec(t);
  if (m) return { kind: "stat", stat: m[2], owner: ownerOf(m[1]), text: t };
  if (/^-?\d+(\.\d+)?$/.test(t)) return { kind: "number", value: Number(t), text: t };
  m = /^([A-Za-z_][\w]*(?:\.[A-Za-z_]\w*)+)$/.exec(t);
  if (m) {
    const root = m[1].split(".")[0];
    const moduleLike = /^[A-Z]/.test(root) || /config|rules|settings|constants|tuning|balance/i.test(root);
    const val = moduleLike ? ctx.config(m[1]) : undefined;
    if (val !== undefined) return { kind: "config", name: m[1], value: val.value, where: val.path, text: t };
    return { kind: "field", name: m[1], text: t };
  }
  m = /^([\w.:]+)\s*\(/.exec(t);
  if (m) return { kind: "call", name: m[1].replace(/^.*[.:]/, ""), text: t };
  if (/^\w+$/.test(t)) return { kind: "name", name: t, text: t };
  return { kind: "expr", text: t };
}
function ownerOf(s) {
  const t = String(s || "").toLowerCase();
  if (/attacker|caster|source|self|owner|player|user|dealer|killer/.test(t)) return "attacker";
  if (/target|victim|enemy|hit|defender|other|humanoid|hum/.test(t)) return "target";
  return "";
}

// Splits on top-level binary + and - : "a * b - c + d" -> [{sign:"+",text:"a * b"}, {sign:"-",text:"c"}, {sign:"+",text:"d"}]
function splitAddSub(s) {
  const out = []; let d = 0, cur = "", sign = "+", quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { cur += c; if (c === quote && s[i - 1] !== "\\") quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if ("([{".includes(c)) d++; else if (")]}".includes(c)) d--;
    if (d === 0 && (c === "+" || c === "-") && s[i + 1] !== "=" && !(c === "-" && s[i + 1] === "-")) {
      const prev = cur.trimEnd().slice(-1);
      const binary = prev && /[\w)\]"']/.test(prev) && !/\d[eE]$/.test(cur.trimEnd());
      if (binary) { out.push({ sign, text: cur.trim() }); cur = ""; sign = c; continue; }
    }
    cur += c;
  }
  out.push({ sign, text: cur.trim() });
  return out.filter((x) => x.text);
}

// Follows the assignments before `upto` in order (x = ..., x *= ..., x = x * ..., x -= ...) and
// expands the damage expression into multiplicative factors and +/- terms.
function trace(expr, fnLines, upto, condAt = () => []) {
  const defs = [];
  for (const [n, raw] of fnLines) {
    if (n >= upto) break;
    const line = raw.replace(/--.*$/, "");
    let m = /^\s*local\s+(\w+)(?:\s*,\s*\w+)*\s*(?::\s*[\w?<>{}, ]+)?\s*=\s*(.+)$/.exec(line);
    if (m) { defs.push({ name: m[1], op: "=", rhs: m[2].trim(), line: n }); continue; }
    m = /^\s*(\w+)\s*([*+\-/])=\s*(.+)$/.exec(line);
    if (m) { defs.push({ name: m[1], op: m[2], rhs: m[3].trim(), line: n }); continue; }
    m = /^\s*(\w+)\s*=\s*(.+)$/.exec(line);
    if (m && !/^(if|for|while|return|local|elseif|until)$/.test(m[1])) defs.push({ name: m[1], op: "=", rhs: m[2].trim(), line: n });
  }
  const value = {}; // name -> { mult: [factor], add: [factor] }  factor = { term, line, via, sign?, cond? }
  const sinkConds = condAt(upto).length;
  const condOf = (line) => { const c = condAt(line); return c.length > sinkConds ? c[c.length - 1] : ""; }; // set inside an if the hit isn't in
  const mulOf = (text, line, via) => {
    const out = { mult: [], add: [] };
    for (const f of splitTop(stripMax(text), "*")) {
      const t = stripMax(f);
      if (/^\w+$/.test(t) && value[t]) {
        const v = value[t];
        if (v.add.length && splitTop(stripMax(text), "*").length > 1) out.mult.push({ term: `(${t})`, line, via: t, group: v }); // (a + b) * c: keep it grouped
        else { out.mult.push(...v.mult); out.add.push(...v.add); }
      } else out.mult.push({ term: t, line, via });
    }
    return out;
  };
  const exprOf = (text, line, via) => {
    const parts = splitAddSub(stripMax(text));
    const first = mulOf(parts[0] ? parts[0].text : text, line, via);
    const res = { mult: first.mult, add: [...first.add] };
    for (const p of parts.slice(1)) {
      const t = stripMax(p.text);
      if (/^\w+$/.test(t) && value[t] && !value[t].add.length && value[t].mult.length === 1) res.add.push({ ...value[t].mult[0], sign: p.sign });
      else res.add.push({ term: t, line, via, sign: p.sign });
    }
    return res;
  };
  const steps = [];
  for (const d of defs) {
    const cur = value[d.name];
    const cond = condOf(d.line);
    const isCall = /^[A-Za-z_][\w.:]*\s*\(/.test(stripMax(d.rhs)) && !/^math\./.test(stripMax(d.rhs));
    if (d.op === "=" && cur && isCall && new RegExp(`\\b${d.name}\\b`).test(callArg(stripMax(d.rhs), stripMax(d.rhs).indexOf("(")))) {
      value[d.name] = { mult: [...cur.mult, { term: stripMax(d.rhs), line: d.line, via: d.name, transform: true, cond: cond || undefined }], add: cur.add }; // x = F(..., x, ...): F changes x
    } else if (d.op === "=") value[d.name] = exprOf(d.rhs, d.line, d.name);
    else if (d.op === "*") { const v = cur || { mult: [{ term: d.name, line: d.line }], add: [] }; const m = mulOf(d.rhs, d.line, d.name); if (cond) m.mult.forEach((f) => (f.cond = cond)); value[d.name] = { mult: [...v.mult, ...m.mult], add: [...v.add, ...m.add] }; }
    else if (d.op === "/") { const v = cur || { mult: [{ term: d.name, line: d.line }], add: [] }; value[d.name] = { mult: [...v.mult, { term: `1 / (${d.rhs})`, line: d.line, via: d.name }], add: v.add }; }
    else { const v = cur || { mult: [{ term: d.name, line: d.line }], add: [] }; value[d.name] = { mult: v.mult, add: [...v.add, { term: stripMax(d.rhs), line: d.line, via: d.name, sign: d.op, cond: cond || undefined }] }; }
  }
  const res = exprOf(expr, upto, "");
  // the code lines that fed the result
  const used = new Set();
  const mark = (list) => { for (const f of list) if (f.via) used.add(f.via); };
  mark(res.mult); mark(res.add);
  for (const d of defs) if (used.has(d.name)) steps.push({ line: d.line, text: `${d.name} ${d.op === "=" ? "=" : d.op + "="} ${d.rhs}` });
  return { factors: [...res.mult, ...res.add.map((f) => ({ ...f, additive: true }))], steps };
}

// ------------------------------------------------------------------------------------------ data: stats, sources, moves

const MOD_KEYS = ["multiplier", "mult", "mul", "scale", "factor", "percent", "pct", "flat", "add", "bonus", "amount", "value"];
function modifierOf(o) {
  // { Stat = "X", Multiplier = 0.85 } / { Type = "Stat", Stat = "X", Flat = 5 }
  const keys = Object.keys(o);
  const statKey = keys.find((k) => ["stat", "statname", "attribute", "target"].includes(norm(k)) && typeof o[k] === "string");
  if (!statKey) return null;
  const mods = {};
  for (const k of keys) {
    const n = norm(k);
    if (typeof o[k] !== "number") continue;
    if (["multiplier", "mult", "mul", "scale", "factor"].includes(n)) mods.multiplier = o[k];
    else if (["flat", "add", "bonus", "amount", "value"].includes(n)) mods.flat = o[k];
    else if (["percent", "pct"].includes(n)) mods.multiplier = 1 + o[k] / (Math.abs(o[k]) > 2 ? 100 : 1);
  }
  if (mods.multiplier === undefined && mods.flat === undefined) return null;
  return { stat: o[statKey], ...mods };
}

const ABILITY = {
  damage: ["damage", "dmg", "basedamage", "power", "attack", "atk", "hitdamage"],
  cooldown: ["cooldown", "cd", "cooldowntime", "recharge"],
  range: ["range", "distance", "reach", "radius", "hitbox", "size", "hitboxsize", "aoe"],
  cost: ["cost", "manacost", "energycost", "qicost", "staminacost", "mana", "energy", "chakra", "stamina", "qi", "ki", "sp", "mp"],
  duration: ["duration", "time", "casttime", "windup", "startup", "active", "recovery", "stun", "stunduration", "knockback", "hits", "hitcount"],
};
const ABILITY_OF = {};
for (const [f, list] of Object.entries(ABILITY)) for (const a of list) ABILITY_OF[a] = f;

const HIT_LISTS = ["hits", "projectiles", "strikes", "waves", "ticks", "attacks", "bullets", "parts"];
// A move's hit list: { Hits = { { Damage = 10 }, { Damage = 16, Count = 3 } } } -> total damage and hit count
function hitsOf(o) {
  for (const [k, v] of Object.entries(o)) {
    if (!HIT_LISTS.includes(norm(k)) || !isObj(v)) continue;
    const list = Object.values(v).filter((x) => isObj(x) && !Array.isArray(x));
    let total = 0, count = 0;
    for (const x of list) {
      const dk = Object.keys(x).find((y) => ABILITY.damage.includes(norm(y)) && typeof x[y] === "number");
      if (!dk) continue;
      const times = Object.keys(x).find((y) => ["count", "times", "repeat", "amount", "number"].includes(norm(y)) && typeof x[y] === "number");
      const n = times ? x[times] : 1;
      total += x[dk] * n; count += n;
    }
    if (count) return { total, count };
  }
  return null;
}
function abilityScore(o) {
  if (!isObj(o) || Array.isArray(o)) return 0;
  const seen = new Set();
  for (const [k, v] of Object.entries(o)) { const f = ABILITY_OF[norm(k)]; if (f && typeof v === "number") seen.add(f); }
  if (!seen.has("damage") && hitsOf(o)) seen.add("damage");
  if (!seen.has("damage") && Object.entries(o).some(([k, v]) => /^(Phase\d+|Slash\d+|Explosion|Finisher|Projectile|Domain|Aura|DOT)Damage(PerTick)?$/.test(k) && typeof v === "number")) seen.add("damage"); // damage only in phases / extra hits
  if (!seen.has("damage")) return 0;
  return seen.size; // damage + at least one more = 2+
}

// Walks parsed data, calling visit(value, keyPath) for every table.
function walk(v, keyPath, visit, seen = new Set(), depth = 0) {
  if (!isObj(v) || seen.has(v) || depth > 9) return;
  seen.add(v);
  if (visit(v, keyPath) === false) return;
  const entries = Array.isArray(v) ? Object.keys(v).slice(0, 4000).map((k) => [/^\d+$/.test(k) ? String(Number(k) + 1) : k, v[k]]) : Object.entries(v).slice(0, 4000);
  for (const [k, x] of entries) {
    const named = isObj(x) && !Array.isArray(x) ? [x.Id, x.id, x.Name, x.name, x.DisplayName].find((n) => typeof n === "string" && n) : null;
    walk(x, [...keyPath, /^\d+$/.test(k) && named ? named : k], visit, seen, depth + 1);
  }
}

// Real damage of one use of a move (ticks, phases, several hitboxes, cutscene hits, extra hits) and how long
// the player is busy with it (lock / cutscene / charge). Reads field names, so it works for any game that
// names them in a similar way; anything it can't find is marked unknown, never guessed.
function castOf(o) {
  const keys = Object.keys(o);
  const n = (k) => { const key = keys.find((x) => norm(x) === norm(k)); return key !== undefined && typeof o[key] === "number" ? o[key] : undefined; };
  const notes = [];
  let total = 0, hits = 0, inferred = false;
  const hasPhases = keys.some((k) => /^Phase\d+Damage$/.test(k) && typeof o[k] === "number");
  const base = n("Damage") ?? n("BaseDamage") ?? n("DamagePerHit");
  // a TickRate deals damage every tick; a HitboxTickRate only checks the hitbox (each target is hit once)
  // unless the move says ContinuousDamage = true
  const tick = n("TickRate") ?? n("DamageInterval") ?? (o.ContinuousDamage === true ? n("HitboxTickRate") : undefined);
  const dur = n("HitboxDuration") ?? n("DamageDuration") ?? n("Duration");
  // a damage loop "while elapsed < duration do ... wait(tick)" hits ceil(duration / tick) times
  const ticksIn = (d, t) => Math.max(1, Math.ceil(d / t - 1e-9));
  // cutscene hitbox windows (CutsceneHitboxDelay + CutsceneHitboxDuration, then 2, 3...): each one hits every
  // TickRate (0.3s when it isn't set) for its whole length, or once per target when DamageOnce is on
  // (a window with a delay but no length counts as one hit)
  const windows = keys.filter((k) => /^CutsceneHitbox\d*Delay$/.test(k) && typeof o[k] === "number").map((k) => k.replace(/Delay$/, "Duration"));
  const cutTick = n("TickRate") ?? 0.3;
  const cutK = windows.reduce((a, k) => a + (o.DamageOnce === true || !(typeof o[k] === "number" && o[k] > 0) ? 1 : ticksIn(o[k], cutTick)), 0);
  if (base !== undefined && base > 0 && !hasPhases) {
    let k = 1;
    const cnt = n("HitCount") ?? n("SlashCount") ?? n("ProjectileCount") ?? n("SwordCount");
    if (cnt && cnt > 1) { k = cnt; inferred = true; notes.push(`${cnt} hits`); }
    else if (cutK > 1 || windows.length > 1) { k = cutK; inferred = true; notes.push(o.DamageOnce === true ? `${windows.length} cutscene hits` : `${cutK} hits (every ${cutTick}s across ${windows.length > 1 ? `${windows.length} cutscene windows` : `a ${Math.round((o[windows[0]] || 0) * 1000) / 1000}s cutscene hitbox`})`); }
    else if (tick && dur && o.DamageOnce !== true && dur > tick) { k = ticksIn(dur, tick); inferred = true; notes.push(`${k} ticks (every ${tick}s for ${Math.round(dur * 1000) / 1000}s)`); }
    const hb = Object.entries(o).find(([key, v]) => norm(key) === "hitboxes" && isObj(v));
    if (hb) {
      const list = Object.values(hb[1]).filter(isObj);
      const per = list.map((x) => (typeof x.Damage === "number" ? x.Damage : base));
      total += per.reduce((a, b) => a + b, 0) * k; hits += Math.max(1, list.length) * k;
      if (list.length > 1) { inferred = true; notes.push(`${list.length} hitboxes`); }
    } else { total += base * k; hits += k; }
  }
  for (const [key, v] of Object.entries(o)) {
    if (typeof v !== "number" || v <= 0) continue;
    const m = /^(Phase\d+|Slash\d+|Explosion|Finisher|SecondFinisher|EndSlash|Dash|SlashSweep|InstantAOE|GunShot|Projectile|Aura|Domain|DOT|ContinuousDamage)(Damage|DamagePerTick|Amount)$/.exec(key);
    if (!m) continue;
    const pre = m[1];
    let k = 1;
    const ptick = n(`${pre}TickRate`) ?? (m[2] === "DamagePerTick" ? tick : undefined) ?? n(`${pre}Interval`) ?? (pre === "Aura" && n("AuraDamageEnd") !== undefined ? 0.2 : undefined);
    // an aura deals damage from AuraDamageStart to AuraDamageEnd
    const pdur = n(`${pre}Duration`) ?? (n(`${pre}DamageEnd`) !== undefined && n(`${pre}DamageStart`) !== undefined ? n(`${pre}DamageEnd`) - n(`${pre}DamageStart`) : undefined);
    if (ptick && pdur && pdur > ptick) k = ticksIn(pdur, ptick);
    total += v * k; hits += k; inferred = true; notes.push(`${humanize(pre)} ${v}${k > 1 ? ` x${k}` : ""}`);
  }
  const tier = n("Tier3Multiplier");
  if (tier && total) { total *= tier; inferred = true; notes.push(`fully charged x${tier}`); }
  const busy = Math.max(n("MovementLockDuration") || 0, n("AbilityLockDuration") || 0, o.DisableCutscene === true ? 0 : n("CutsceneDuration") || 0, n("ChargeTime") || 0, n("TotalDuration") || 0);
  if (!total) return { castDamage: undefined, castTime: busy || undefined, castEv: "unknown", castNote: "no damage number found: it may be dealt by code the reader doesn't follow yet" };
  return { castDamage: Math.round(total * 1000) / 1000, hits, castTime: busy || undefined, castEv: inferred ? "inferred" : "observed", castNote: notes.join(", ") };
}

// Things in the code that matter for balance: the same global defined twice, a block pasted twice, a script
// marked as a backup that is still used, and text that doesn't match its numbers.
function codeReport(scripts, textChecks) {
  const report = [];
  const gdefs = {};
  for (const s of scripts) s.source.split(/\r?\n/).forEach((l, i) => { const m = /^\s*_G\.(\w+)\s*=\s*function\b/.exec(l); if (m) (gdefs[m[1]] = gdefs[m[1]] || []).push({ path: s.path, line: i + 1 }); });
  for (const [name, list] of Object.entries(gdefs)) if (list.length > 1) report.push({ kind: "defined twice", text: `_G.${name} is defined ${list.length} times: whichever runs last wins`, where: list.slice(0, 4) });
  for (const s of scripts) {
    const L = s.source.split(/\r?\n/).map((l) => l.replace(/--.*$/, "").trim());
    const seen = new Map();
    for (let i = 0; i + 2 < L.length; i++) {
      const w = L.slice(i, i + 3);
      if (w.filter((x) => x.length >= 8).length < 2 || w.join("").length < 40 || !/[=(]/.test(w.join("")) || w.some((x) => /,\s*$/.test(x) || /^[\[{}]/.test(x))) continue; // code, not table fields
      const key = w.join("\n");
      const at = seen.get(key);
      if (at !== undefined && i - at >= 3 && i - at <= 12) { report.push({ kind: "pasted twice", text: `The same lines appear twice in a row: ${w[0].slice(0, 90)}`, where: [{ path: s.path, line: at + 1 }, { path: s.path, line: i + 1 }] }); seen.delete(key); i += 2; continue; }
      if (at === undefined) seen.set(key, i);
    }
  }
  for (const s of scripts) {
    const head = s.source.split(/\r?\n/).slice(0, 3).join(" ");
    const mark = /BACKUP|DISABLED|DEPRECATED|DO NOT USE/i.exec(head);
    if (!mark) continue;
    const nm = s.path.split("/").pop().replace(/[^\w]/g, "");
    if (nm && scripts.some((o) => o !== s && new RegExp(`require\\([^)]*${nm}\\b`).test(o.source))) report.push({ kind: "marked unused but used", text: `${s.path.split("/").pop()} says "${mark[0]}" at the top, but other scripts require it`, where: [{ path: s.path, line: 1 }] });
  }
  // client trust: a RemoteEvent / RemoteFunction handler that changes money, items, damage or stats using a
  // value the client sent, with no visible check. A pointer to look at, never proof of a hole.
  for (const s of scripts) {
    if (!/OnServerEvent|OnServerInvoke/.test(s.source)) continue;
    const L = s.source.split(/\r?\n/);
    for (let i = 0; i < L.length; i++) {
      const m = /(\w+)\s*[.:]\s*(OnServerEvent\s*:\s*Connect|OnServerInvoke\s*=)\s*\(?\s*function\s*\(\s*(\w+)\s*(?:,\s*([^)]*))?\)/.exec(L[i]);
      if (!m) continue;
      const args = (m[4] || "").split(",").map((x) => x.trim().replace(/:.*$/, "")).filter((x) => x && x !== "..." && /^\w+$/.test(x));
      if (!args.length) continue;
      const indent = /^\s*/.exec(L[i])[0];
      const body = [];
      for (let j = i + 1; j < L.length && j < i + 150; j++) { if (new RegExp(`^${indent}end\\)?\\s*$`).test(L[j])) break; body.push(L[j]); }
      const text = body.join("\n");
      if (/RemoteSecurity|typeof\s*\(|\btype\s*\(|tonumber|math\.clamp|:IsA\(|validat|sanity|assert\s*\(/i.test(text)) continue;
      for (const a of args) {
        const re = new RegExp(`\\b${a}\\b`);
        const k = body.findIndex((l) => re.test(l) && !/^\s*--/.test(l) && /(Money|Gems|Coins|Cash|Currency|Exp\b|XP|Level|Damage|Health|Inventory|AddItem|GiveItem|Reward|Stats?\b|SetAttribute|TakeDamage)/i.test(l));
        if (k >= 0) { report.push({ kind: "client trust", text: `${m[1]} handler uses “${a}” from the client in: ${body[k].trim().slice(0, 80)} (no visible check)`, where: [{ path: s.path, line: i + 1 }, { path: s.path, line: i + 2 + k }] }); break; }
      }
    }
  }
  for (const t of textChecks.slice(0, 60)) report.push(t);
  return report.slice(0, 150);
}

// ------------------------------------------------------------------------------------------ the analysis

function analyse(input) {
  const scripts = (input.scripts || []).filter((s) => typeof s.source === "string" && s.source.length < 2e6);
  const parsed = new Map(); // path -> parse result
  const parse = (s) => { if (!parsed.has(s.path)) { try { parsed.set(s.path, L.parse(s.source)); } catch { parsed.set(s.path, null); } } return parsed.get(s.path); };

  // config values: "Rules.GuardBreakDamage" -> look for a parsed table with that key path ending
  const configIndex = new Map(); // last two segments "Rules.GuardBreakDamage" and last "GuardBreakDamage" -> { value, path }
  const statDefaults = {}; // stat -> [{ value, path, line }]
  const sources = []; // { stat, multiplier?, flat?, from (label), path, line }
  const abilities = []; // { id, name, container, path, line, values: { damage, cooldown, ... }, raw }
  const textChecks = []; // descriptions that don't match their numbers
  // positional lists: code like `for i, l in spec.Lights do ... Damage = l[4], Startup = l[1]` says what
  // each number in the Lights lists means
  const positional = {}; // list key -> { index (1-based) -> field name in the game's code }
  for (const s of scripts) {
    const src = s.source;
    if (!/for\s+\w+\s*,\s*\w+\s+in\s+/.test(src)) continue;
    const lines = src.split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = /for\s+\w+\s*,\s*(\w+)\s+in\s+(?:i?pairs\()?[\w.:]*?\.?(\w+)\)?\s+do/.exec(line);
      if (!m) return;
      const v = m[1], key = m[2];
      const map = {};
      for (const l of lines.slice(i + 1, i + 40)) {
        const re = new RegExp(`(\\w+)\\s*=\\s*${v}\\[(\\d+)\\]`, "g");
        let x; while ((x = re.exec(l))) map[Number(x[2])] = x[1];
      }
      if (Object.values(map).some((f) => ABILITY_OF[norm(f)] === "damage")) positional[key] = { ...(positional[key] || {}), ...map };
    });
  }
  const listKeys = Object.keys(positional);
  const listRe = listKeys.length ? new RegExp(`\\b(${listKeys.join("|")})\\s*=`) : null;
  const dataScripts = scripts.filter((s) => /[{=]/.test(s.source) && (/damage|dmg|multiplier|cooldown|stat|attack|health|defen|crit|buff|item|weapon|race|trait|skill|move|abilit/i.test(s.source) || (listRe && listRe.test(s.source))));
  for (const s of dataScripts) {
    const r = parse(s);
    if (!r) continue;
    const roots = [];
    if (isObj(r.returned)) roots.push([r.returned, [s.path.split("/").pop().replace(/\.luau?$/, "")]]);
    for (const [k, v] of Object.entries(r.env)) if (isObj(v) && v !== r.returned) roots.push([v, [k]]);
    else if (typeof v === "number") configIndex.set(k, { value: v, path: s.path });
    const seen = new Set();
    for (const [root, base] of roots) {
      walk(root, base, (o, keyPath) => {
        const line = o[L.LINE] || 1;
        if (!Array.isArray(o)) {
          const dk = Object.keys(o).find((k) => /^(description|desc|text|summary)$/i.test(k) && typeof o[k] === "string");
          if (dk) {
            const d = o[dk];
            const nums = [...d.matchAll(/(\d[\d,]*\.?\d*)\s*(%)?/g)].map((m) => ({ v: Number(m[1].replace(/,/g, "")), pct: !!m[2] }));
            const num = (names) => { const k = Object.keys(o).find((x) => names.includes(norm(x)) && typeof o[x] === "number"); return k === undefined ? undefined : o[k]; };
            const goal = num(["goal", "amount", "required", "count"]), mult = num(["multiplier"]);
            const where = [{ path: s.path, line }];
            if (nums.length && goal !== undefined && goal > 1 && !nums.some((x) => x.v === goal)) textChecks.push({ kind: "text vs number", text: `"${d.slice(0, 80)}" but the goal is ${goal}`, where });
            if (mult !== undefined && nums.some((x) => x.pct) && !nums.some((x) => x.pct && Math.abs(x.v - (mult - 1) * 100) < 0.6)) textChecks.push({ kind: "text vs number", text: `"${d.slice(0, 80)}" but the multiplier is x${mult} (+${Math.round((mult - 1) * 1000) / 10}%)`, where });
          }
        }
        if (!Array.isArray(o)) for (const [k, v] of Object.entries(o)) {
          if (typeof v === "number") {
            const key2 = `${keyPath[keyPath.length - 1]}.${k}`;
            if (!configIndex.has(key2)) configIndex.set(key2, { value: v, path: s.path, line });
            if (!configIndex.has(k)) configIndex.set(k, { value: v, path: s.path, line });
            const list = statDefaults[k] || (statDefaults[k] = []);
            if (list.length < 5) list.push({ value: v, path: s.path, line, at: keyPath.join(" > ") });
          }
        }
        // a positional list (Lights = { {0.14, 0.08, 0.18, 7, BOX}, ... }) whose meaning the code told us
        const listKey = keyPath[keyPath.length - 1];
        if (Array.isArray(o) && positional[listKey]) {
          const map = positional[listKey];
          Object.keys(o).forEach((k, idx) => {
            const raw = o[k];
            if (!isObj(raw)) return;
            const row = Array.isArray(raw) ? raw : Object.keys(raw).filter((x) => /^\d+$/.test(x)).sort((a, b) => a - b).map((x) => raw[x]);
            const rowLine = raw[L.LINE];
            const values = {}, keys = {};
            for (const [pos, field] of Object.entries(map)) { const f = ABILITY_OF[norm(field)]; const val = row[Number(pos) - 1]; if (f && typeof val === "number" && f !== "duration") { values[f] = val; keys[f] = `[${pos}]`; } }
            const ph = Object.entries(map).filter(([, f]) => ["startup", "active", "recovery", "windup", "endlag"].includes(norm(f))).map(([pos]) => row[Number(pos) - 1]).filter((x) => typeof x === "number");
            if (ph.length) values.duration = Math.round(ph.reduce((a, b) => a + b, 0) * 1000) / 1000;
            if (values.damage === undefined) return;
            const parentKey = [...keyPath.slice(0, -1)].reverse().find((x) => !/^(list|data|\d+)$/i.test(x)) || "";
            const own = `${humanize(listKey).replace(/s$/, "")} ${idx + 1}`;
            abilities.push({ id: `${listKey}_${idx + 1}`, name: own, full: parentKey ? `${humanize(parentKey)} › ${own}` : own, container: keyPath.join(" > "), path: s.path, line: (rowLine || o[L.LINE] || 1), values, keys, positional: Number(Object.keys(map).find((pos) => ABILITY_OF[norm(map[pos])] === "damage")), fields: {} });
          });
          return false;
        }
        const mod = modifierOf(o);
        if (mod) sources.push({ ...mod, from: labelOf(keyPath), path: s.path, line });
        const score = abilityScore(o);
        if (score >= 2 && keyPath.length > 1) {
          const values = {}, keys = {};
          for (const [k, v] of Object.entries(o)) { const f = ABILITY_OF[norm(k)]; if (f && typeof v === "number" && values[f] === undefined && f !== "duration") { values[f] = v; keys[f] = k; } }
          const hits = hitsOf(o);
          if (hits && values.damage === undefined) { values.damage = hits.total; values.hits = hits.count; keys.damage = null; } // several hits: no single number to change
          // timing: startup + active + recovery when the move has them, else its duration
          const ph = ["startup", "windup", "active", "recovery", "endlag"].map((n) => Object.keys(o).find((k) => norm(k) === n)).filter((k) => k && typeof o[k] === "number");
          if (ph.length) values.duration = Math.round(ph.reduce((a, k) => a + o[k], 0) * 1000) / 1000;
          else { const dk = Object.keys(o).find((k) => ABILITY_OF[norm(k)] === "duration" && typeof o[k] === "number"); if (dk) values.duration = o[dk]; }
          Object.assign(values, (({ castDamage, castTime, hits }) => ({ castDamage, castTime, hits }))(castOf(o)));
          const cast = castOf(o);
          const id = String(o.Id || o.id || o.Name || o.name || keyPath[keyPath.length - 1]);
          const own = String(o.Name || o.DisplayName || o.Title || o.name || humanize(keyPath[keyPath.length - 1]));
          const generic = /^(list|data|all|entries|moves|skills|abilities|table|items|defs|definitions|config|\d+)$/i;
          const parentKey = [...keyPath.slice(0, -1)].reverse().find((k) => !generic.test(k)) || "";
          const parent = parentKey ? humanize(parentKey) : "";
          abilities.push({ id, keys, name: own, cast: { ev: cast.castEv, note: cast.castNote }, full: parent && parent !== own ? `${parent} › ${own}` : own, container: keyPath.slice(0, -1).join(" > "),
            path: s.path, line, values, fields: Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "number" || typeof v === "string" || typeof v === "boolean")) });
          return false; // its hits / parts aren't separate moves
        }
      }, seen);
    }
  }
  // flat stat tables: { DamageMultiplier = 1.25 } inside something with a name (an NPC tier, an item...)
  const config = (name) => configIndex.get(name) || configIndex.get(name.split(".").slice(-2).join(".")) || configIndex.get(name.split(".").pop());
  // ---------------------------------------------------------------- following damage through the code
  // Functions anywhere in the game (to follow calls into them), registries (X.Register("Race", "Damage", ...)),
  // and what each helper reads (configs, buffs, attributes), so a step like _G.GetRaceDamageMultiplier(p)
  // becomes "RaceConfig DamageMulti" instead of a black box.
  const fnIndex = new Map(), fnStruct = new Map(), srcLines = new Map();
  for (const s of scripts) {
    if (!/function/.test(s.source)) continue;
    let st; try { st = structure(s.source); } catch { continue; }
    fnStruct.set(s.path, st);
    for (const f of st.fns) for (const k of new Set([f.name, f.name.replace(/:/g, "."), f.name.split(/[.:]/).pop()])) {
      if (!k || k === "(anonymous)") continue;
      if (!fnIndex.has(k)) fnIndex.set(k, []);
      fnIndex.get(k).push({ ...f, path: s.path });
    }
  }
  const linesOf = (p) => { if (!srcLines.has(p)) { const s = scripts.find((x) => x.path === p); srcLines.set(p, s ? s.source.split(/\r?\n/) : []); } return srcLines.get(p); };
  const findFn = (name, fromPath) => {
    const n = String(name).replace(/:/g, ".");
    const list = fnIndex.get(n) || fnIndex.get(n.replace(/^_G\./, "")) || fnIndex.get(n.split(".").pop()) || [];
    return list.find((f) => f.path === fromPath && f.name.replace(/:/g, ".") === n) || list.find((f) => f.name.replace(/:/g, ".") === n) || list.find((f) => f.path === fromPath) || list[0];
  };
  const returnOf = (fn) => { // the richest return in the function (the one that isn't just a parameter)
    const L = linesOf(fn.path);
    let best = null;
    for (let n = fn.start; n <= fn.end; n++) {
      const m = /^\s*return\s+(.+?)\s*$/.exec((L[n - 1] || "").replace(/--.*$/, ""));
      if (!m) continue;
      const expr = splitTop(m[1], ",")[0] || "";
      if (!expr || /^(nil|true|false|end)$/.test(expr)) continue;
      if (!best || expr.length > best.expr.length) best = { expr, line: n };
    }
    return best;
  };
  const readsOf = (fn, depth = 0) => {
    const out = new Set();
    const L = linesOf(fn.path).slice(fn.start - 1, fn.end);
    for (const raw of L) {
      const l = raw.replace(/--.*$/, "");
      for (const m of l.matchAll(/(\w*Config)\s*:\s*\w+\(\s*[^,()]+,\s*"(\w+)"/g)) out.add(`${m[1]} ${m[2]}`);
      for (const m of l.matchAll(/(\w*Config)\.(\w+)/g)) if (!/^(Get|Is|Has|Set|Roll|Should)/.test(m[2])) out.add(`${m[1]}.${m[2]}`);
      for (const m of l.matchAll(/\.buffs\.(\w+)/g)) out.add(`buffs.${m[1]}`);
      for (const m of l.matchAll(/GetAttribute\(\s*"(\w+)"\s*\)/g)) out.add(`attribute ${m[1]}`);
      for (const m of l.matchAll(/RolledBuffs\.(\w+)/g)) out.add(`rolled ${m[1]}`);
    }
    if (!out.size && depth < 2) for (const raw of L) for (const m of raw.matchAll(/_G\.(\w+)\s*\(/g)) { const f = findFn(`_G.${m[1]}`, fn.path); if (f && f !== fn) for (const r of readsOf(f, depth + 1)) out.add(r); }
    return [...out].slice(0, 8);
  };
  const registry = {}, statRule = {};
  for (const s of scripts) {
    if (!/\.Register\s*\(/.test(s.source) && !/combine\s*=/.test(s.source)) continue;
    const L = s.source.split(/\r?\n/);
    L.forEach((line, i) => {
      let m = /(\w+)\s*[.:]\s*Register\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*,\s*(.*)$/.exec(line);
      if (m) {
        const body = [m[4], ...L.slice(i + 1, i + 6)].join(" ");
        const helpers = [...new Set([...body.matchAll(/_G\.(\w+)|"(Get\w+)"|Provider\(\s*"(\w+)"\s*\)/g)].map((x) => x[1] || x[2] || `attribute ${x[3]}`))].slice(0, 3);
        (registry[m[3]] = registry[m[3]] || []).push({ source: m[2], module: m[1], path: s.path, line: i + 1, helpers });
      }
      m = /^\s*(\w+)\s*=\s*\{\s*combine\s*=\s*RULE_(\w+)/.exec(line);
      if (m) statRule[m[1]] = m[2].toLowerCase();
    });
  }
  const registrySources = (stat) => (registry[stat] || []).map((r) => {
    const reads = new Set();
    for (const hlp of r.helpers) { if (hlp.startsWith("attribute ")) { reads.add(hlp); continue; } const f = findFn(`_G.${hlp}`, r.path) || findFn(hlp, r.path); if (f) for (const x of readsOf(f)) reads.add(x); }
    return { source: r.source, path: r.path, line: r.line, reads: [...reads].slice(0, 6) };
  });
  // x = F(..., x, ...) and x = F(...): follow F and bring its steps here (parameters swapped for the arguments)
  const expand = (factors, path, depth, seen) => {
    if (depth > 3) return factors;
    const out = [];
    for (const [idx, f] of factors.entries()) {
      const t = stripMax(f.term);
      const m = /^([A-Za-z_][\w.:]*)\s*\(([\s\S]*)\)$/.exec(t);
      // follow only where the damage comes from (the first value) or what changes it (x = F(x)); a helper in
      // the middle (x = x * GetBonus(p)) stays a step and says what it reads
      if (!m || f.additive || /^math\./.test(m[1]) || /Get(Multiplier|Breakdown)$/.test(m[1]) || (idx > 0 && !f.transform)) { out.push(f); continue; }
      const fn = findFn(m[1], path);
      if (!fn || seen.has(`${fn.path}#${fn.start}`)) { out.push(f); continue; }
      const ret = returnOf(fn);
      if (!ret) { out.push(f); continue; }
      const args = splitTop(m[2], ",");
      const sub = (txt) => (fn.params || []).reduce((acc, p, i) => (args[i] && args[i] !== p ? acc.replace(new RegExp(`\\b${p}\\b`, "g"), args[i]) : acc), txt);
      const st = fnStruct.get(fn.path);
      const fLines = linesOf(fn.path).slice(fn.start - 1, ret.line).map((l, k) => [fn.start + k, l]);
      const tr = trace(ret.expr, fLines, ret.line, (l) => ((st && st.conds.get(l)) || []).filter(Boolean));
      const inner = expand(tr.factors, fn.path, depth + 1, new Set([...seen, `${fn.path}#${fn.start}`]));
      const at = { name: fn.name, path: fn.path, line: fn.start };
      if (f.transform) {
        const pi = args.findIndex((a) => new RegExp(`\\b${f.via}\\b`).test(a));
        const pname = (fn.params || [])[pi];
        const rest = inner.filter((g) => !(pname && stripMax(g.term) === pname));
        if (rest.length === inner.length) { out.push({ ...f, unresolved: true, inFn: at }); continue; }
        out.push(...rest.map((g) => ({ ...g, term: sub(g.term), inFn: g.inFn || at, cond: g.cond || f.cond })));
      } else out.push(...inner.map((g) => ({ ...g, term: sub(g.term), inFn: g.inFn || at, cond: g.cond || f.cond })));
    }
    return out;
  };
  // "if _G.GetX then x = x * _G.GetX(p) end": the check is only "does this feature exist", not a condition
  const dropGuard = (cond, text) => {
    if (!cond) return cond;
    const keep = cond.split(/\s+and\s+/).filter((part) => {
      const id = part.trim().replace(/^\(+|\)+$/g, "");
      if (!/^[\w.]+$/.test(id)) return true;
      if (/^_G\./.test(id)) return false;
      return !text.includes(id.split(".").pop());
    });
    return keep.join(" and ") || undefined;
  };
  const evOf = (t) => t.kind === "number" || t.kind === "config" || t.kind === "stat" ? "observed" : t.kind === "registry" ? "inferred" : t.kind === "call" ? (t.reads && t.reads.length ? "inferred" : "unknown") : t.unresolved ? "unknown" : "inferred";
  const describeAll = (factors) => factors.map((f) => {
    const t = { ...describeTerm(f.term, { config }), additive: !!f.additive, sign: f.sign || "+", via: f.via, line: f.line, cond: dropGuard(f.cond ? f.cond.replace(/\s+/g, " ") : undefined, f.term) };
    if (f.inFn) t.inFn = f.inFn;
    if (f.inFn && ["expr", "name", "field"].includes(t.kind)) { const fn = findFn(f.inFn.name, f.inFn.path); if (fn) t.reads = readsOf(fn); }
    if (f.unresolved) t.unresolved = true;
    // a script's own setting: "local STAT_MULTIPLIER_PER_POINT = 10" at the top of the file
    if (t.kind === "name") {
      const sp = (f.inFn && f.inFn.path) || "";
      const s = scripts.find((x) => x.path === sp);
      const lm = s && new RegExp(`^local\\s+${t.name}\\s*(?::\\s*\\w+\\s*)?=\\s*(-?\\d+(?:\\.\\d+)?)\\s*(?:--.*)?$`, "m").exec(s.source);
      if (lm) { t.kind = "config"; t.value = Number(lm[1]); t.where = sp; t.whereLine = s.source.slice(0, lm.index).split("\n").length; }
    }
    const reg = /(\w+)\s*\.\s*(GetMultiplier|Get|GetBreakdown)\(\s*[^,]+,\s*"(\w+)"/.exec(f.term);
    if (reg && registry[reg[3]]) { t.kind = "registry"; t.stat = reg[3]; t.rule = statRule[reg[3]] || ""; t.sources = registrySources(reg[3]); }
    else if (t.kind === "call") {
      const cm = /^([A-Za-z_][\w.:]*)\s*\(/.exec(stripMax(f.term));
      const fn = cm && findFn(cm[1], (f.inFn && f.inFn.path) || "");
      if (fn) { t.reads = readsOf(fn); t.fnAt = { path: fn.path, line: fn.start }; }
    }
    t.ev = evOf(t);
    return t;
  });

  // code modifiers: stats:SetModifier(source, "Stat", { Multiplier = expr })  /  :AddModifier("Stat", n)
  const sinks = [];
  const stackingRules = [];
  const dynamic = []; // SetModifier(source, statVariable, {...}): which stat is decided at run time
  for (const s of scripts) {
    const src = s.source;
    if (!/TakeDamage|Health\s*-|SetModifier|AddModifier|:Damage\(|DealDamage|ApplyDamage|flat\s*\+=|multiplier\s*\*=/i.test(src)) continue;
    const lines = src.split(/\r?\n/);
    let st = null;
    const getSt = () => (st = st || structure(src));
    lines.forEach((raw, i) => {
      const n = i + 1;
      const line = raw.replace(/--.*$/, "");
      const dyn = /:\s*(SetModifier|AddModifier|ApplyModifier)\s*\(\s*([^,]+),\s*([A-Za-z_][\w.\[\]]*)\s*,\s*\{([^}]*)\}/.exec(line);
      if (dyn) dynamic.push({ from: dyn[2].trim().replace(/^.*\./, ""), statVar: dyn[3], expr: dyn[4].trim(), path: s.path, line: n });
      let m = /:\s*(SetModifier|AddModifier|ApplyModifier)\s*\(\s*([^,]+),\s*["'](\w+)["']\s*,\s*\{([^}]*)\}/.exec(line);
      if (m) {
        const body = m[4];
        const mult = /Multiplier\s*=\s*([^,}]+)/.exec(body), flat = /Flat\s*=\s*([^,}]+)/.exec(body);
        const num = (x) => (x && /^-?\d+(\.\d+)?$/.test(x[1].trim()) ? Number(x[1].trim()) : undefined);
        sources.push({ stat: m[3], multiplier: num(mult), flat: num(flat), expr: (mult || flat) ? (mult || flat)[1].trim() : "", from: m[2].trim().replace(/^.*\./, ""), path: s.path, line: n, code: true });
      }
      for (const sink of SINK_RES) {
        const sm = sink.re.exec(line);
        if (!sm) continue;
        let arg;
        if (/^\s*(local\s+)?function\b/.test(line)) break; // the definition of TakeDamage itself, not a hit
        if (sink.kind === "TakeDamage") arg = splitTop(callArg(line, sm.index + sm[0].length - 1), ",")[0] || "";
        else if (sink.kind === "Damage call") arg = callArg(line, sm.index + sm[0].length - 1);
        else arg = line.slice(sm.index + sm[0].length).trim();
        if (sink.kind === "Damage call") { const parts = splitTop(arg, ","); arg = parts.find((p) => /damage|amount|dmg|\*/i.test(p)) || parts[parts.length - 1] || ""; }
        arg = arg.trim();
        if (!arg) continue;
        const fn = getSt().fns.filter((f) => f.start <= n && f.end >= n).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
        const fnLines = fn ? lines.slice(fn.start - 1, n).map((l, k) => [fn.start + k, l]) : lines.slice(Math.max(0, n - 40), n).map((l, k) => [Math.max(1, n - 39) + k, l]);
        const { factors, steps } = trace(arg, fnLines, n, (l) => (getSt().conds.get(l) || []).filter(Boolean));
        const terms = describeAll(expand(factors, s.path, 0, new Set())).filter((t) => !(t.kind === "number" && t.value === 1 && !t.additive));
        const hardcoded = /^-?\d+(\.\d+)?$/.test(stripMax(arg));
        const healing = hardcoded && Number(stripMax(arg)) < 0;
        sinks.push({ path: s.path, line: n, kind: sink.kind, fn: fn ? fn.name : "", fnStart: fn ? fn.start : 0, arg, terms, steps,
          when: (getSt().conds.get(n) || []).filter(Boolean), hardcoded, healing, value: hardcoded ? Number(stripMax(arg)) : undefined, code: raw.trim().slice(0, 200) });
        break;
      }
    });
    // stacking rule: a stats getter that adds flats and multiplies multipliers
    if (/flat\s*\+=/i.test(src) && /multiplier\s*\*=/i.test(src)) {
      const ret = /return\s*\(([^)]*\+\s*flat)\)\s*\*\s*multiplier/i.exec(src) || /return\s*\(?\s*(.+?)\s*\)?\s*\*\s*mult/i.exec(src);
      const line = src.slice(0, src.search(/flat\s*\+=/i)).split("\n").length;
      stackingRules.push({ path: s.path, line, rule: ret && /\+\s*flat/i.test(ret[0]) ? "(base + all flat bonuses) × every multiplier" : "flat bonuses add, multipliers multiply", formula: "(base + Σflat) × Πmultiplier" });
    }
  }

  // group sinks into pipelines (a function with real factors), the rest are fixed hits
  const formulaSinks = sinks.filter((x) => !x.hardcoded && x.terms.length);
  const byFn = new Map();
  for (const x of formulaSinks) {
    const key = `${x.path}#${x.fn}#${x.fnStart}`;
    if (!byFn.has(key)) byFn.set(key, { path: x.path, fn: x.fn, line: x.fnStart, branches: [] });
    byFn.get(key).branches.push(x);
  }
  const pipelines = [...byFn.values()].map((p) => {
    const stats = new Set(), configs = new Set();
    for (const b of p.branches) for (const t of b.terms) { if (t.kind === "stat") stats.add(t.stat); if (t.kind === "config") configs.add(t.name); }
    const richness = p.branches.reduce((a, b) => a + b.terms.length, 0) + stats.size * 2;
    return { ...p, stats: [...stats], configs: [...configs], score: richness, branches: p.branches.map((b) => ({ ...b, formula: formulaText(b.terms), label: branchLabel(b) })) };
  }).sort((a, b) => b.score - a.score);

  // every stat the formulas read, with defaults and sources
  const statNames = new Set(pipelines.flatMap((p) => p.stats));
  const rankDefault = (x) => (/default|base|config|stat|character|player/i.test(`${x.at} ${x.path}`) ? 0 : 1);
  const stats = [...statNames].map((name) => ({
    name, defaults: (statDefaults[name] || []).slice().sort((a, b) => rankDefault(a) - rankDefault(b)).slice(0, 5),
    sources: sources.filter((x) => x.stat === name).slice(0, 200),
  }));
  // sources for stats that look like damage even if no formula read them (helps games we couldn't trace)
  for (const name of Object.keys(statDefaults)) if (!statNames.has(name) && /damage|attack|power|crit|defen|armor|resist/i.test(name) && sources.some((x) => x.stat === name)) stats.push({ name, defaults: statDefaults[name].slice(0, 5), sources: sources.filter((x) => x.stat === name).slice(0, 200), unused: true });

  const fixed = sinks.filter((x) => x.hardcoded);
  const confidence = pipelines.length ? (pipelines[0].stats.length ? "high" : "medium") : fixed.length ? "low" : "none";
  return {
    scanned: Date.now(), scripts: scripts.length, confidence,
    main: pipelines[0] ? { path: pipelines[0].path, fn: pipelines[0].fn, line: pipelines[0].line } : null,
    pipelines: pipelines.slice(0, 25), stats, stacking: stackingRules.slice(0, 5),
    fixed: summariseFixed(fixed), abilities: dedupeAbilities(abilities).slice(0, 2000),
    sourcesTotal: sources.length, dynamic: dynamic.slice(0, 100),
    registries: Object.fromEntries(Object.entries(registry).map(([k, v]) => [k, { rule: statRule[k] || "", sources: v.length }])),
    report: codeReport(scripts, textChecks),
    evidence: (() => { const c = { observed: 0, inferred: 0, assumed: 0, unknown: 0 }; for (const t of (pipelines[0] ? pipelines[0].branches.flatMap((b) => b.terms) : [])) c[t.ev || "inferred"]++; return c; })(),
  };
}

function formulaText(terms) {
  if (!terms.length) return "";
  const mult = terms.filter((t) => !t.additive), add = terms.filter((t) => t.additive);
  const name = (t) => t.kind === "stat" ? `${t.stat}${t.owner ? ` (${t.owner})` : ""}` : t.kind === "config" ? `${t.name.split(".").pop()} (${t.value})` : t.kind === "number" ? String(t.value) : t.kind === "call" ? `${t.name}()` : t.kind === "field" ? t.name.split(".").slice(-2).join(".") : t.text;
  const show = (t) => (t.cond ? `[${name(t)} if ${t.cond.slice(0, 40)}]` : name(t));
  return mult.map(show).join(" × ") + add.map((t) => ` ${t.sign || "+"} ${show(t)}`).join("");
}
function branchLabel(b) {
  const c = (b.when || []).map((x) => x.replace(/\s+/g, " ").replace(/ ([.:,)]) ?/g, "$1").replace(/\( /g, "(").replace(/ \(/g, "(")).filter((x) => x !== "else");
  return c.length ? c.slice(-2).join(" → ") : "always";
}
function summariseFixed(fixed) {
  const by = {};
  for (const f of fixed) { const k = f.path; (by[k] = by[k] || { path: k, hits: [] }).hits.push({ line: f.line, value: f.value, healing: f.healing }); }
  return Object.values(by).sort((a, b) => b.hits.length - a.hits.length).slice(0, 200);
}
function dedupeAbilities(list) {
  const seen = new Set();
  return list.filter((a) => { const k = `${a.path}#${a.container}#${a.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
function labelOf(keyPath) {
  // RaceDefinitions > List > 3 > Passive > Effects > 1  ->  "RaceDefinitions > 3 > Passive"
  const clean = keyPath.filter((k) => !/^(effects|modifiers|list|stats|bonuses|passive|data|\d+)$/i.test(k));
  return (clean.length ? clean : keyPath).slice(0, 4).join(" > ");
}
function humanize(id) { return String(id).replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\b\w/g, (c) => c.toUpperCase()); }

// ------------------------------------------------------------------------------------------ calculator

// Evaluates a branch's formula for a calculator setup:
//   setup = { base, stats: { attacker: {Stat: value}, target: {...} }, sources: { attacker: [source...], target: [...] }, values: { termText: n } }
function statValue(name, owner, setup, combat, fallback = 1) {
  const defaults = ((combat.stats.find((s) => s.name === name) || {}).defaults || []);
  let base = setup.stats && setup.stats[owner] && setup.stats[owner][name] !== undefined ? Number(setup.stats[owner][name]) : defaults.length ? defaults[0].value : fallback;
  let flat = 0, mult = 1;
  const parts = [];
  for (const src of (setup.sources && setup.sources[owner]) || []) {
    if (src.stat !== name) continue;
    if (src.flat !== undefined) { flat += src.flat; parts.push(`+${src.flat} (${src.from})`); }
    if (src.multiplier !== undefined) { mult *= src.multiplier; parts.push(`×${src.multiplier} (${src.from})`); }
  }
  return { value: (base + flat) * mult, base, parts };
}

function evaluate(branch, setup, combat) {
  const lines = [];
  let total = 0, first = true;
  const valueOf = (t, isFirst) => {
    if (t.cond && !(setup.conds && setup.conds[condKey(t)])) return [t.additive ? 0 : 1, `${t.text} (only if ${t.cond.slice(0, 50)}: off)`];
    if (t.kind === "stat") { const r = statValue(t.stat, t.owner || (t.additive ? "target" : "attacker"), setup, combat, t.additive ? 0 : 1); return [r.value, `${t.stat}${t.owner ? ` (${t.owner})` : ""} = ${round(r.base)}${r.parts.length ? " " + r.parts.join(" ") : ""} → ${round(r.value)}`]; }
    if (t.kind === "number" || t.kind === "config") return [t.value, `${t.kind === "config" ? t.name.split(".").pop() : "constant"} ${t.value}`];
    const v = setup.values && setup.values[t.text] !== undefined ? Number(setup.values[t.text]) : isFirst ? Number(setup.base || 0) : t.additive ? 0 : 1;
    return [v, `${isFirst ? "base damage" : t.text} = ${v}`];
  };
  for (const t of branch.terms) {
    if (t.additive) continue;
    const [v, label] = valueOf(t, first);
    total = first ? v : total * v;
    lines.push((first ? "" : "× ") + label);
    first = false;
  }
  for (const t of branch.terms) {
    if (!t.additive) continue;
    const [v, label] = valueOf(t, false);
    total = t.sign === "-" ? total - v : total + v;
    lines.push(`${t.sign === "-" ? "−" : "+"} ${label}`);
  }
  return { damage: round(Math.max(0, total)), lines };
}
const condKey = (t) => `${t.text}|${t.cond}`;
const round = (x) => Math.round(x * 1000) / 1000;

module.exports = { condKey, analyse, evaluate, statValue, structure, trace, describeTerm, formulaText };

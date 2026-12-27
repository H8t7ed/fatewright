// Fatewright core: the world database, the condition language, the simulator, the validator and
// the exports. Used by server.js (the app) and mcp.js (so Claude can talk to the app). No dependencies.
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const DATA_DIR = process.env.FATE_DATA ? path.resolve(process.env.FATE_DATA) : path.join(ROOT, "data"); // app-wide: projects.json, ai.json (FATE_DATA: another folder, for tests)
const PROJECTS_DIR = path.join(DATA_DIR, "projects"); // one folder per game: world.json, history, backups, maps, scans
const INDEX_FILE = path.join(DATA_DIR, "projects.json");
const BACKUPS_KEPT = 40;

// Collections and what each entry looks like (also used by the UI forms and the MCP tool docs).
const COLLECTIONS = {
  variables: "World-state values: { id, name, type: number|bool|enum|text, initial, min?, max?, options?, category, description }",
  quests: "Quests: { id, name, type: main|side|timed|world|sect, region, location, giver (npc id), summary, startDay, startCondition (expr), locked (needs an unlock), deadlineDays (0 = none), appearDays: [days it (re)appears], repeatEvery (days, 0 = no), objectives: [text], steps: [{ kind: kill|talk|drop|collect|reach|use|custom, target (npc / item / location id), count, item (drop: the item), chance (drop: 0-1), text }], completeWith (outcome id when the last step is done), outcomes: [Outcome], tags: [text], notes }",
  events: "Timeline events: { id, name, description, trigger: { kind: day|condition|scheduled, day?, condition? }, once, outcome: Outcome-like effects (effects, memories, attitude, schedule, unlocks, blocks), notes }",
  npcs: "Characters: { id, name, kind: ''|enemy|boss|quest giver|vendor|trainer, level, health, drops: [{ item, chance (0-1), quest (only while this quest is active) }], race (race id), faction, location, role, description, attitude (-100..100), items: [item ids they carry], dialogue: [{ condition, line }], notes }",
  races: "Races: { id, name, epithet, description, passive, limitation, traits: [text], notes }",
  items: "Items: { id, name, kind (pill|weapon|armor|material|treasure|technique|moveset|fruit|key|food|other), grade, moves: [move names from the Design stat database], description, notes }",
  lore: "Lore pages: { id, title, body (text; [[Name]] or [[type:id]] makes a link), tags: [text] }",
  dialogues: "Dialogue trees: { id, name, npc, startCondition, priority, once, start (node id), nodes: [{ id, speaker: 'npc'|'player'|<npc id>, text, x, y, next (node id), outcome (effects...), choices: [{ id, text, condition, next, outcome: Outcome-like + resolve: { quest, outcome } + startQuest }] }], notes }",
  comments: "Comments: { id, target: '<type>:<id>', author, text, at (ms), resolved }",
  maps: "World maps: { id, name, image (file name in data/maps), pins: [{ id, type, ref, x, y }] (x/y = 0..1 of the image) }",
  factions: "Factions: { id, name, description, attitude (-100..100 towards the player), notes }",
  locations: "Places: { id, name, region, description, notes }",
  notes: "Free notes: { id, title, body, tags: [text] }",
  cards: "Design board cards: { id, title, template (template id), column, labels: [text], priority: low|normal|high|urgent, size: S|M|L|XL, assignee, due (YYYY-MM-DD), update (version), values: { '<section>.<key>.<field>': value }, links: ['<type>:<id>'], createdBy, created (ms) }",
  templates: "Card templates (custom; built-ins live in the app): { id, name, sections: [{ id, title, repeat: [keys], fields: [{ id, label, kind: text|long|number|check|link|select|ability, required, options }] }] }",
  passes: "Rebalance passes: { id, name, status: draft|approved, notes, changes: { '<ability key>': { damage?, cooldown?, range?, cost?, reason? } }, targetHealth, created, approvedBy, approvedAt }",
  abilities: "Stat database entries added by hand (scanned ones come from the game): { id, name, group, damage, cooldown, range, cost, duration, notes }",
  loadouts: "Saved builds for the calculator and fight simulator: { id, name, moveset (item id), picks: { <slot>: id | [ids] }, points (stat points), hp, crit: average|never|always, notes }",
  decisions: "Decisions: { id, title, decision, alternatives, why, approvedBy, at (ms), links: ['<type>:<id>'], status: proposed|decided|replaced }",
  snapshots: "Snapshots of the game's numbers at a version: { id, name, version, at (ms), data: { <type>: { <id>: { <field>: value } } } }",
  targets: "Balance targets: { id, text, kind: tier-step|kill-time|kit-ratio|cap, group, value, tolerance, notes }",
  playtests: "Local playtest reports: { id, title, steps, device, version (Fatewright app), projectVersion?, screenshot?, status: open|resolved, by, byToken, created, resolvedBy? }",
};
const OUTCOME_KINDS = ["completed", "failed", "ignored", "expired", "alternative"];
// Outcome: { id, label, kind, description, effects: [{ target, op: set|add, value }], memories: [{ npc, key, text }],
//   attitude: [{ who: "npc.<id>"|"faction.<id>", delta }], schedule: [{ event, delay }], unlocks: [questId], blocks: [questId],
//   items: [{ item, count }] (given to the player; negative takes), rewards }

function emptyWorld() {
  return {
    meta: { name: "New game", dayName: "day", version: 1, places: [], gameId: "" },
    variables: [], quests: [], events: [], npcs: [], factions: [], locations: [], races: [], items: [], lore: [], dialogues: [], comments: [], notes: [],
    maps: [], cards: [], templates: [], passes: [], abilities: [], suggestions: [], loadouts: [], decisions: [], snapshots: [], targets: [], playtests: [],
    board: { cards: [], links: [] },
    plans: [],
  };
}

// Tabs the game adds itself (Bloodlines, Clans, Products...): meta.tabs = [{ id, name, singular, group, fields: [{ id, label, kind, options }] }].
// Each one is a real collection world[<id>] (lowercase letters only, so it fits /api/item/<type>).
const RESERVED_TABS = new Set(["meta", "board", "plans", "suggestions", "version", "world", "item", "design", "scan", "roblox", "map", "maps", "home", "projects", "settings"]);
function customTabs(world) {
  const seen = new Set();
  return ((world && world.meta && world.meta.tabs) || []).filter((t) => t && /^[a-z]{2,30}$/.test(t.id) && !COLLECTIONS[t.id] && !RESERVED_TABS.has(t.id) && !seen.has(t.id) && seen.add(t.id));
}
function collectionsOf(world) {
  const out = { ...COLLECTIONS };
  for (const t of customTabs(world)) out[t.id] = `Your own tab "${t.name}": { id, name, rarity, description, buffs: [{ stat, value, note }], ${(t.fields || []).map((f) => f.id).concat("notes").join(", ")} }`;
  return out;
}

function ensureShape(world) {
  const base = emptyWorld();
  for (const k of Object.keys(base)) if (world[k] === undefined) world[k] = base[k];
  for (const t of customTabs(world)) if (!Array.isArray(world[t.id])) world[t.id] = [];
  if (!world.board.cards) world.board.cards = [];
  if (!world.board.links) world.board.links = [];
  return world;
}

// ------------------------------------------------------------------------------------------ projects
// A project is one game (it can hold many places). data/projects.json remembers which one is open.

function readIndex() {
  try { return JSON.parse(fs.readFileSync(INDEX_FILE, "utf8")); } catch { return { current: null }; }
}
function writeIndex(ix) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(INDEX_FILE, JSON.stringify(ix, null, 2));
}
function projectDir(id) {
  if (!/^[a-z0-9_]+$/.test(id || "")) throw new Error(`bad project id "${id}"`);
  return path.join(PROJECTS_DIR, id);
}
function worldFile(id) { return path.join(projectDir(id), "world.json"); }

// First start after the update: the old single world (data/world.json) becomes the first project.
function migrate() {
  const old = path.join(DATA_DIR, "world.json");
  if (!fs.existsSync(old)) return;
  const w = JSON.parse(fs.readFileSync(old, "utf8"));
  const id = uniqueId(slug(w.meta && w.meta.name) || "game");
  const dir = projectDir(id);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["world.json", "history.jsonl", "telemetry.jsonl", "backups", "maps"]) {
    const from = path.join(DATA_DIR, f);
    if (fs.existsSync(from)) fs.renameSync(from, path.join(dir, f));
  }
  writeIndex({ ...readIndex(), current: id });
}

function uniqueId(base) {
  let id = base, n = 2;
  while (fs.existsSync(path.join(PROJECTS_DIR, id))) id = `${base}_${n++}`;
  return id;
}

function listProjects() {
  migrate();
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const out = [];
  for (const id of fs.readdirSync(PROJECTS_DIR)) {
    const f = path.join(PROJECTS_DIR, id, "world.json");
    if (!fs.existsSync(f)) continue;
    try {
      const w = JSON.parse(fs.readFileSync(f, "utf8"));
      const m = w.meta || {};
      out.push({ id, name: m.name || id, archived: !!m.archived, places: m.places || [], gameId: m.gameId || "",
        quests: (w.quests || []).length, cards: (w.cards || []).length, npcs: (w.npcs || []).length, moves: ((m.combat && m.combat.abilities) || []).length + (w.abilities || []).length,
        cover: m.cover || "", coverColor: m.coverColor || "", template: m.template || "", lastOpened: m.lastOpened || 0, testPlaces: m.testPlaces || [], changed: fs.statSync(f).mtimeMs });
    } catch { /* unreadable project: skip */ }
  }
  return out.sort((a, b) => b.changed - a.changed);
}

function currentProject() {
  migrate();
  const ix = readIndex();
  if (ix.current && fs.existsSync(worldFile(ix.current))) return ix.current;
  const list = listProjects().filter((p) => !p.archived);
  if (list.length) { setCurrent(list[0].id); return list[0].id; }
  return createProject("Transcendence", { example: true }); // brand-new install: the example world
}

function setCurrent(id) {
  if (!fs.existsSync(worldFile(id))) throw new Error(`no project "${id}"`);
  writeIndex({ ...readIndex(), current: id });
}

// from: "example" (the example world), "blank", or a project id to copy.
function createProject(name, { example = false, copyOf = null, template = "" } = {}) {
  const id = uniqueId(slug(name) || "game");
  let w;
  if (copyOf) w = load(copyOf);
  else if (template) w = ensureShape(require("./gametemplates.js").make(template, emptyWorld));
  else if (example) w = require("./seed.js")();
  else w = emptyWorld();
  w.meta = { ...w.meta, name, places: copyOf ? [] : (w.meta.places || []), gameId: copyOf ? "" : (w.meta.gameId || ""), archived: false, created: Date.now(), template: template || (example ? "story" : copyOf ? "copy" : "blank"), testPlaces: [] };
  delete w.meta.cover; delete w.meta.combat; delete w.meta.combatByPlace; delete w.meta.lastOpened;
  fs.mkdirSync(projectDir(id), { recursive: true });
  save(w, id);
  return id;
}

// Finds the project a Roblox place belongs to: by place id first, then by the game (universe) id, then
// (unpublished test places made from the app) by the place's file name.
function projectForPlace(placeId, gameId, placeName) {
  const list = listProjects();
  const pid = String(placeId || ""), gid = String(gameId || "");
  const nm = String(placeName || "").replace(/\.rbxlx?$/i, "").toLowerCase();
  if ((!pid || pid === "0") && nm) { const p = list.find((x) => x.testPlaces.some((t) => String(t.name).toLowerCase() === nm)); if (p) return p.id; }
  if (pid && pid !== "0") { const p = list.find((x) => x.places.some((pl) => String(pl.placeId) === pid)); if (p) return p.id; }
  if (gid && gid !== "0") { const p = list.find((x) => String(x.gameId) === gid); if (p) return p.id; }
  return null;
}

function load(id = currentProject()) {
  const f = worldFile(id);
  if (!fs.existsSync(f)) throw new Error(`no project "${id}"`);
  const w = ensureShape(JSON.parse(fs.readFileSync(f, "utf8")));
  if (!w.meta.places) w.meta.places = [];
  return w;
}

function save(world, id = currentProject()) {
  const dir = projectDir(id), file = worldFile(id), backups = path.join(dir, "backups");
  fs.mkdirSync(backups, { recursive: true });
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.copyFileSync(file, path.join(backups, `world-${stamp}.json`));
    const old = fs.readdirSync(backups).filter((f) => f.startsWith("world-")).sort();
    const kept = (() => { try { return Number(JSON.parse(fs.readFileSync(path.join(DATA_DIR, "settings.json"), "utf8")).backupsKept) || BACKUPS_KEPT; } catch { return BACKUPS_KEPT; } })();
    while (old.length > kept) fs.unlinkSync(path.join(backups, old.shift()));
  }
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(world, null, 2));
  replaceFile(tmp, file);
}

// Windows: OneDrive, antivirus or the indexer can hold world.json for a moment, and rename then fails with
// EPERM / EBUSY / EACCES. Wait a little and try again; as a last resort copy over it (still all-or-nothing
// for readers of the .tmp, and the backup above was already taken).
function replaceFile(tmp, file) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 12; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      Atomics.wait(pause, 0, 0, 25 + i * 25);
    }
  }
  fs.copyFileSync(tmp, file);
  try { fs.unlinkSync(tmp); } catch {}
}

function slug(text) {
  return String(text || "item").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "item";
}

function upsert(world, type, item) {
  if (!collectionsOf(world)[type]) throw new Error(`unknown collection "${type}" (use: ${Object.keys(collectionsOf(world)).join(", ")})`);
  if (!item || typeof item !== "object") throw new Error("item must be an object");
  if (!Array.isArray(world[type])) world[type] = [];
  if (!item.id) item.id = slug(item.name || item.title);
  const list = world[type];
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = { ...list[i], ...item };
  else list.push(item);
  return list[i >= 0 ? i : list.length - 1];
}

// Field-level merge for live editing: only the fields this editor changed (compared with the version
// they started from, `base`) replace the server's. Outcomes / nodes / dialogue lines merge by their id.
function merge(current, mine, base) {
  if (!current || !base) return mine;
  const out = { ...current };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of new Set([...Object.keys(mine), ...Object.keys(base)])) {
    if (same(mine[k], base[k])) continue; // I didn't touch it: keep theirs
    const a = mine[k], b = base[k], c = current[k];
    if (Array.isArray(a) && Array.isArray(b) && Array.isArray(c) && a.every((x) => x && x.id) && c.every((x) => x && x.id)) {
      const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));
      const A = byId(a), B = byId(b), C = byId(c);
      const ids = [...a.map((x) => x.id), ...c.map((x) => x.id).filter((id) => !(id in A) && !(id in B))];
      const res = [];
      for (const id of ids) {
        if (id in A && !(id in B)) res.push(A[id]); // I added it
        else if (id in A && id in C) res.push(same(A[id], B[id]) ? C[id] : merge(C[id], A[id], B[id]));
        else if (id in A && !(id in C)) { if (!same(A[id], B[id])) res.push(A[id]); } // they deleted it; keep only if I changed it
        else if (!(id in A) && id in C && !(id in B)) res.push(C[id]); // they added it
      }
      out[k] = res;
    } else out[k] = a;
  }
  return out;
}

function remove(world, type, id) {
  if (!collectionsOf(world)[type]) throw new Error(`unknown collection "${type}"`);
  if (!Array.isArray(world[type])) world[type] = [];
  const before = world[type].length;
  world[type] = world[type].filter((x) => x.id !== id);
  return before !== world[type].length;
}

// ---------------------------------------------------------------------------------------------------
// Condition language. Examples:
//   village_safety < 3 && quest.missing_caravan == "ignored"
//   npc.elder_mo.attitude >= 20 || memory.elder_mo.saved_caravan
//   faction.azure_sect.attitude > 0 && !event.bandit_raid && day >= 10
// Values: numbers, "strings", true/false. Ops: == != < <= > >= && || ! ( )
// ---------------------------------------------------------------------------------------------------

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) { tokens.push({ t: "op", v: two }); i += 2; continue; }
    if ("<>!()".includes(c)) { tokens.push({ t: "op", v: c }); i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j++;
      if (j >= src.length) throw new Error("unclosed string");
      tokens.push({ t: "str", v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num && (c !== "-" || tokens.length === 0 || tokens[tokens.length - 1].t === "op")) {
      tokens.push({ t: "num", v: parseFloat(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (id) {
      const v = id[0];
      if (v === "true" || v === "false") tokens.push({ t: "bool", v: v === "true" });
      else if (v === "and") tokens.push({ t: "op", v: "&&" });
      else if (v === "or") tokens.push({ t: "op", v: "||" });
      else if (v === "not") tokens.push({ t: "op", v: "!" });
      else tokens.push({ t: "id", v });
      i += v.length;
      continue;
    }
    throw new Error(`unexpected "${c}"`);
  }
  return tokens;
}

function parseCondition(src) {
  if (src === undefined || src === null || String(src).trim() === "") return null;
  const tokens = tokenize(String(src));
  let p = 0;
  const peek = () => tokens[p];
  const eat = (v) => {
    const tk = tokens[p];
    if (!tk || tk.v !== v) throw new Error(`expected "${v}"`);
    p++;
  };
  function primary() {
    const tk = tokens[p++];
    if (!tk) throw new Error("unexpected end");
    if (tk.t === "op" && tk.v === "(") { const e = or(); eat(")"); return e; }
    if (tk.t === "op" && tk.v === "!") return { k: "not", e: primary() };
    if (tk.t === "num" || tk.t === "str" || tk.t === "bool") return { k: "lit", v: tk.v };
    if (tk.t === "id") return { k: "ref", v: tk.v };
    throw new Error(`unexpected "${tk.v}"`);
  }
  function cmp() {
    let l = primary();
    const tk = peek();
    if (tk && tk.t === "op" && ["==", "!=", "<", "<=", ">", ">="].includes(tk.v)) {
      p++;
      return { k: "cmp", op: tk.v, l, r: primary() };
    }
    return l;
  }
  function and() {
    let l = cmp();
    while (peek() && peek().v === "&&") { p++; l = { k: "and", l, r: cmp() }; }
    return l;
  }
  function or() {
    let l = and();
    while (peek() && peek().v === "||") { p++; l = { k: "or", l, r: and() }; }
    return l;
  }
  const ast = or();
  if (p !== tokens.length) throw new Error(`unexpected "${tokens[p].v}"`);
  return ast;
}

function refsOf(ast, out = []) {
  if (!ast) return out;
  if (ast.k === "ref") out.push(ast.v);
  for (const key of ["e", "l", "r"]) if (ast[key]) refsOf(ast[key], out);
  return out;
}

function evalAst(ast, read) {
  if (!ast) return true;
  switch (ast.k) {
    case "lit": return ast.v;
    case "ref": return read(ast.v);
    case "not": return !evalAst(ast.e, read);
    case "and": return !!evalAst(ast.l, read) && !!evalAst(ast.r, read);
    case "or": return !!evalAst(ast.l, read) || !!evalAst(ast.r, read);
    case "cmp": {
      const a = evalAst(ast.l, read), b = evalAst(ast.r, read);
      switch (ast.op) {
        case "==": return a == b; // eslint-disable-line eqeqeq
        case "!=": return a != b; // eslint-disable-line eqeqeq
        case "<": return a < b;
        case "<=": return a <= b;
        case ">": return a > b;
        case ">=": return a >= b;
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------
// Simulation. plan = { days, choices: { questId: { outcome: outcomeId, day } } }
// A quest not in choices is left alone: when its deadline passes it resolves with its "expired"
// (or "ignored") outcome. Everything is recorded: what the player did, what they didn't do, and
// what the world did because of it.
// ---------------------------------------------------------------------------------------------------

function makeState(world) {
  const s = { day: 0, vars: {}, quests: {}, available: {}, npcs: {}, memories: {}, factions: {}, events: {}, scheduled: [], blocked: {}, unlocked: {}, inventory: {}, times: {} };
  for (const v of world.variables) s.vars[v.id] = v.initial ?? (v.type === "bool" ? false : v.type === "number" ? 0 : "");
  for (const q of world.quests) s.quests[q.id] = "not_started";
  for (const n of world.npcs) { s.npcs[n.id] = Number(n.attitude) || 0; s.memories[n.id] = {}; }
  for (const f of world.factions) s.factions[f.id] = Number(f.attitude) || 0;
  for (const e of world.events) s.events[e.id] = false;
  return s;
}

function reader(s) {
  return (name) => {
    if (name === "day") return s.day;
    const parts = name.split(".");
    if (parts[0] === "quest") return s.quests[parts[1]] ?? "unknown";
    if (parts[0] === "event") return !!s.events[parts[1]];
    if (parts[0] === "npc") return s.npcs[parts[1]] ?? 0;
    if (parts[0] === "faction") return s.factions[parts[1]] ?? 0;
    if (parts[0] === "memory") return !!(s.memories[parts[1]] && s.memories[parts[1]][parts[2]]);
    if (parts[0] === "item") return s.inventory[parts[1]] || 0;
    if (parts[0] === "times") return s.times[parts[1]] || 0; // how many times a quest has been resolved
    return s.vars[name];
  };
}

function cond(src, s) {
  try { return !!evalAst(parseCondition(src), reader(s)); } catch { return false; }
}

function applyOutcome(world, s, o, source, log) {
  const changes = [];
  for (const e of o.effects || []) {
    const t = e.target;
    const parts = String(t).split(".");
    const v = typeof e.value === "string" && e.value.trim() !== "" && !isNaN(Number(e.value)) ? Number(e.value) : e.value;
    const apply = (get, set, label) => {
      const before = get();
      const after = e.op === "add" ? (Number(before) || 0) + (Number(v) || 0) : v;
      set(after);
      changes.push(`${label}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
    };
    if (parts[0] === "npc") apply(() => s.npcs[parts[1]], (x) => (s.npcs[parts[1]] = x), `${parts[1]} attitude`);
    else if (parts[0] === "faction") apply(() => s.factions[parts[1]], (x) => (s.factions[parts[1]] = x), `${parts[1]} attitude`);
    else apply(() => s.vars[t], (x) => {
      const def = world.variables.find((d) => d.id === t);
      if (def && def.type === "number") {
        if (def.min !== undefined && def.min !== "" && x < Number(def.min)) x = Number(def.min);
        if (def.max !== undefined && def.max !== "" && x > Number(def.max)) x = Number(def.max);
      }
      s.vars[t] = x;
    }, t);
  }
  for (const a of o.attitude || []) {
    const [kind, id] = String(a.who).split(".");
    const bag = kind === "faction" ? s.factions : s.npcs;
    const before = bag[id] ?? 0;
    bag[id] = before + (Number(a.delta) || 0);
    changes.push(`${id} attitude: ${before} → ${bag[id]}`);
  }
  for (const m of o.memories || []) {
    if (!s.memories[m.npc]) s.memories[m.npc] = {};
    s.memories[m.npc][m.key] = m.text || true;
    changes.push(`${m.npc} remembers: ${m.text || m.key}`);
  }
  for (const sc of o.schedule || []) {
    s.scheduled.push({ event: sc.event, day: s.day + (Number(sc.delay) || 0), from: source });
    changes.push(`schedules "${sc.event}" for ${world.meta.dayName || "day"} ${s.day + (Number(sc.delay) || 0)}`);
  }
  for (const q of o.unlocks || []) { s.unlocked[q] = true; changes.push(`unlocks quest "${q}"`); }
  for (const q of o.blocks || []) {
    s.blocked[q] = true;
    if (s.quests[q] === "not_started" || s.quests[q] === "active") s.quests[q] = "blocked";
    changes.push(`blocks quest "${q}"`);
  }
  for (const it of o.items || []) {
    if (!it.item) continue;
    const n = Number(it.count) || 1;
    s.inventory[it.item] = (s.inventory[it.item] || 0) + n;
    const def = world.items.find((x) => x.id === it.item);
    changes.push(`${n >= 0 ? "gets" : "loses"} ${Math.abs(n)}× ${def ? def.name : it.item}`);
  }
  if (o.rewards) changes.push(`rewards: ${o.rewards}`);
  return changes;
}

// Walks a dialogue tree along the chosen choice ids, applying every node and choice outcome.
function runDialogue(world, s, d, path, push) {
  const nodes = Object.fromEntries((d.nodes || []).map((n) => [n.id, n]));
  let node = nodes[d.start] || (d.nodes || [])[0];
  let step = 0;
  const seen = new Set();
  while (node && step < 200) {
    if (seen.has(node.id) && !(node.choices || []).length) break;
    seen.add(node.id);
    step++;
    const changes = applyOutcome(world, s, node.outcome || {}, `dialogue:${d.id}`);
    push("dialogue", `${d.name}: ${node.speaker === "player" ? "You" : (world.npcs.find((n) => n.id === (node.speaker === "npc" ? d.npc : node.speaker)) || {}).name || "?"}: “${String(node.text || "").slice(0, 80)}”`, changes, { type: "dialogues", id: d.id });
    const choices = (node.choices || []).filter((c) => !c.condition || cond(c.condition, s));
    if (choices.length) {
      const wanted = path.shift();
      const c = choices.find((x) => x.id === wanted) || null;
      if (!c) { push("dialogue", `${d.name}: conversation stops (no choice "${wanted || ""}" here)`); break; }
      const ch = applyOutcome(world, s, c.outcome || {}, `dialogue:${d.id}`);
      const o = c.outcome || {};
      if (o.startQuest && s.quests[o.startQuest] === "not_started") { s.quests[o.startQuest] = "active"; s.available[o.startQuest] = s.day; ch.push(`starts quest "${o.startQuest}"`); }
      if (o.resolve && o.resolve.quest && s.quests[o.resolve.quest] === "active") {
        const q = world.quests.find((x) => x.id === o.resolve.quest);
        const out = q && (q.outcomes || []).find((x) => x.id === o.resolve.outcome);
        if (out) {
          s.quests[q.id] = out.id;
          s.times[q.id] = (s.times[q.id] || 0) + 1;
          (s.resolvedAt = s.resolvedAt || {})[q.id] = s.day;
          ch.push(`${q.name} → ${out.label || out.id}`, ...applyOutcome(world, s, out, `quest:${q.id}`));
        }
      }
      push("action", `${d.name}: You choose “${c.text}”`, ch, { type: "dialogues", id: d.id });
      node = nodes[c.next];
    } else node = nodes[node.next];
  }
  s.events[`dialogue:${d.id}`] = true;
}

function simulate(world, plan = {}) {
  const wanted = plan.days === undefined || plan.days === null || plan.days === "" ? 30 : Number(plan.days);
  const days = Math.max(0, Math.min(3650, isNaN(wanted) ? 30 : wanted)); // 0 is a real answer (Play mode, day 0)
  const choices = plan.choices || {};
  const talks = plan.dialogues || []; // [{ day, dialogue, path: [choice ids] }]
  const s = makeState(world);
  const log = [];
  const push = (kind, text, changes = [], ref = null) => log.push({ day: s.day, kind, text, changes, ref });
  const firedOnce = {};

  for (s.day = 0; s.day <= days; s.day++) {
    // 1. events: fixed days, scheduled consequences, conditions
    for (const e of world.events) {
      const tr = e.trigger || {};
      let fire = false, why = "";
      if (tr.kind === "day" && Number(tr.day) === s.day) { fire = true; why = `${world.meta.dayName || "day"} ${s.day}`; }
      if (tr.kind === "condition" && tr.condition && cond(tr.condition, s) && !(e.once !== false && firedOnce[e.id])) { fire = true; why = `condition: ${tr.condition}`; }
      if (fire && !(e.once !== false && firedOnce[e.id])) {
        firedOnce[e.id] = true;
        s.events[e.id] = true;
        push("event", `${e.name} (${why})`, applyOutcome(world, s, e.outcome || {}, `event:${e.id}`, log), { type: "events", id: e.id });
      }
    }
    const due = s.scheduled.filter((x) => x.day === s.day);
    s.scheduled = s.scheduled.filter((x) => x.day !== s.day);
    for (const d of due) {
      const e = world.events.find((x) => x.id === d.event);
      if (!e) { push("warning", `scheduled event "${d.event}" doesn't exist (from ${d.from})`); continue; }
      if (e.once !== false && firedOnce[e.id]) continue;
      firedOnce[e.id] = true;
      s.events[e.id] = true;
      push("event", `${e.name} (consequence of ${d.from.replace(":", " ")})`, applyOutcome(world, s, e.outcome || {}, `event:${e.id}`, log), { type: "events", id: e.id });
    }
    // 2. quests become available (again, for quests that pop up at set days or repeat)
    for (const q of world.quests) {
      if (s.blocked[q.id] || s.quests[q.id] === "active" || s.quests[q.id] === "blocked") continue;
      if (q.locked && !s.unlocked[q.id]) continue;
      const appear = (q.appearDays || []).map(Number).filter((x) => !isNaN(x));
      const every = Number(q.repeatEvery) || 0;
      const last = s.resolvedAt ? s.resolvedAt[q.id] : undefined;
      if (s.quests[q.id] !== "not_started") {
        // resolved already: only a set appearance day, or the repeat, brings it back
        if (!(appear.includes(s.day) || (every > 0 && last !== undefined && s.day === last + every))) continue;
      } else if (appear.length) {
        if (!appear.includes(s.day)) continue; // pops up only on its set days
      } else if (s.day < (Number(q.startDay) || 0)) continue;
      if (q.startCondition && !cond(q.startCondition, s)) continue;
      s.quests[q.id] = "active";
      s.available[q.id] = s.day;
      push("quest", `Quest available: ${q.name}${Number(q.deadlineDays) > 0 ? ` (must be done within ${q.deadlineDays} ${world.meta.dayName || "day"}s)` : ""}`, [], { type: "quests", id: q.id });
    }
    // 3. what the player does today
    for (const q of world.quests) {
      const c = choices[q.id];
      if (!c || !c.outcome || s.quests[q.id] !== "active") continue;
      // first time: on the chosen day (or as soon as it's available); later times: only with "every time"
      if ((s.times[q.id] || 0) > 0 && !c.every) continue;
      const when = (s.times[q.id] || 0) > 0 ? s.available[q.id] : Math.max(Number(c.day) || 0, s.available[q.id]);
      if (when !== s.day) continue;
      const o = (q.outcomes || []).find((x) => x.id === c.outcome);
      if (!o) { push("warning", `${q.name}: outcome "${c.outcome}" doesn't exist`); continue; }
      const deadline = Number(q.deadlineDays) > 0 ? s.available[q.id] + Number(q.deadlineDays) : Infinity;
      if (s.day > deadline) continue; // too late: the deadline step resolves it
      s.quests[q.id] = o.id;
      s.times[q.id] = (s.times[q.id] || 0) + 1;
      (s.resolvedAt = s.resolvedAt || {})[q.id] = s.day;
      push("action", `Player: ${q.name} → ${o.label || o.id}`, applyOutcome(world, s, o, `quest:${q.id}`, log), { type: "quests", id: q.id });
    }
    // 3b. conversations the player has today
    for (const t of talks) {
      if (t.day !== "auto" && (Number(t.day) || 0) !== s.day) continue;
      const d = (world.dialogues || []).find((x) => x.id === t.dialogue);
      if (!d) { push("warning", `dialogue "${t.dialogue}" doesn't exist`); continue; }
      if ((d.once !== false || t.day === "auto") && s.events[`dialogue:${d.id}`]) continue;
      if (d.startCondition && !cond(d.startCondition, s)) { push("warning", `${d.name}: can't start yet (${d.startCondition})`); continue; }
      runDialogue(world, s, d, [...(t.path || [])], push);
    }
    // 4. deadlines: what the player did NOT do
    for (const q of world.quests) {
      if (s.quests[q.id] !== "active" || !(Number(q.deadlineDays) > 0)) continue;
      if (s.day < s.available[q.id] + Number(q.deadlineDays)) continue;
      const o = (q.outcomes || []).find((x) => x.kind === "expired") || (q.outcomes || []).find((x) => x.kind === "ignored");
      s.quests[q.id] = o ? o.id : "expired";
      s.times[q.id] = (s.times[q.id] || 0) + 1;
      (s.resolvedAt = s.resolvedAt || {})[q.id] = s.day;
      push("inaction", `Not done in time: ${q.name}${o ? ` → ${o.label || o.id}` : " (no expired outcome written!)"}`, o ? applyOutcome(world, s, o, `quest:${q.id}`, log) : [], { type: "quests", id: q.id });
    }
  }
  s.day = days;
  for (const q of world.quests) {
    if (s.quests[q.id] === "active") push("open", `Still open at the end: ${q.name}`, [], { type: "quests", id: q.id });
  }
  return { days, log, final: { vars: s.vars, quests: s.quests, npcs: s.npcs, factions: s.factions, memories: s.memories, events: s.events, inventory: s.inventory, times: s.times } };
}

// Compares a plan with the "player does nothing" run.
function compare(world, plan) {
  const run = simulate(world, plan);
  const base = simulate(world, { days: plan.days, choices: {} });
  const diff = [];
  const sections = ["vars", "quests", "npcs", "factions", "events", "inventory"];
  for (const sec of sections) {
    for (const k of new Set([...Object.keys(run.final[sec]), ...Object.keys(base.final[sec])])) {
      const a = run.final[sec][k], b = base.final[sec][k];
      if (JSON.stringify(a) !== JSON.stringify(b)) diff.push({ section: sec, key: k, plan: a, nothing: b });
    }
  }
  return { run, base, diff };
}

// Auto-explore: tries every combination of player choices (or a random sample when there are too many)
// and reports what can never happen and what endings exist.
function explore(world, opts = {}) {
  const days = Number(opts.days) || 60;
  const max = Math.min(5000, Number(opts.max) || 1500);
  const quests = world.quests || [];
  const dialogues = world.dialogues || [];
  const options = quests.map((q) => ["", ...(q.outcomes || []).filter((o) => o.kind !== "expired" && o.kind !== "ignored").map((o) => o.id)]);
  const dialoguePaths = (d) => {
    const nodes = Object.fromEntries((d.nodes || []).map((n) => [n.id, n]));
    const paths = [[]], seenPaths = new Set(["[]"]), budget = 256;
    const walk = (nodeId, path, visited, depth) => {
      if (depth >= 30 || !nodes[nodeId]) return;
      const node = nodes[nodeId];
      if (visited.has(nodeId)) return;
      const nextVisited = new Set(visited).add(nodeId);
      for (const choice of node.choices || []) {
        const nextPath = [...path, choice.id], key = JSON.stringify(nextPath);
        if (!seenPaths.has(key)) { seenPaths.add(key); paths.push(nextPath); }
        walk(choice.next, nextPath, nextVisited, depth + 1);
        if (paths.length >= budget) return;
      }
      if (node.next) walk(node.next, path, nextVisited, depth + 1);
    };
    walk(d.start || (d.nodes || [])[0]?.id, [], new Set(), 0);
    return paths;
  };
  const talkOptions = dialogues.map((d) => [null, ...dialoguePaths(d).map((path) => ({ dialogue: d.id, day: "auto", path }))]);
  const allOptions = [...options, ...talkOptions];
  const total = allOptions.reduce((a, o) => Math.min(Number.MAX_SAFE_INTEGER, a * o.length), 1);
  const pick = (idx) => {
    const choices = {};
    quests.forEach((q, i) => { if (idx[i]) choices[q.id] = { outcome: idx[i], day: 0 }; });
    const talks = dialogues.map((_, i) => idx[quests.length + i]).filter(Boolean);
    return { choices, dialogues: talks };
  };
  const combos = [];
  if (total <= max) {
    const rec = (i, acc) => { if (i === allOptions.length) return combos.push([...acc]); for (const o of allOptions[i]) { acc.push(o); rec(i + 1, acc); acc.pop(); } };
    rec(0, []);
  } else {
    for (let n = 0; n < max; n++) combos.push(allOptions.map((o) => o[Math.floor(Math.random() * o.length)]));
  }
  const reached = { quests: {}, outcomes: {}, events: {} };
  const endings = {};
  for (const c of combos) {
    const plan = pick(c);
    const r = simulate(world, { days, ...plan });
    for (const [q, st] of Object.entries(r.final.quests)) {
      if (st !== "not_started") reached.quests[q] = true;
      reached.outcomes[`${q}:${st}`] = true;
    }
    for (const [e, v] of Object.entries(r.final.events)) if (v) reached.events[e] = true;
    const key = JSON.stringify(r.final);
    if (!endings[key]) endings[key] = { ...r.final, count: 0, example: plan };
    endings[key].count++;
  }
  const never = [];
  for (const q of quests) {
    if (!reached.quests[q.id]) never.push({ kind: "quest", id: q.id, text: `${q.name} never becomes available` });
    for (const o of q.outcomes || []) if (!reached.outcomes[`${q.id}:${o.id}`]) never.push({ kind: "outcome", id: q.id, text: `${q.name} → ${o.label || o.id} never happens` });
  }
  for (const e of world.events || []) if (!reached.events[e.id]) never.push({ kind: "event", id: e.id, text: `${e.name} never happens` });
  for (const d of dialogues) if (!reached.events[`dialogue:${d.id}`]) never.push({ kind: "dialogue", id: d.id, text: `${d.name} never happens` });
  return { tried: combos.length, total, sampled: total > max, days, never, endings: Object.values(endings).sort((a, b) => b.count - a.count) };
}

// Random players: N playthroughs with random choices and random timing.
function randomPlayers(world, opts = {}) {
  const days = Number(opts.days) || 60;
  const n = Math.min(5000, Number(opts.players) || 1000);
  const vars = {}, quests = {}, endings = {};
  for (let i = 0; i < n; i++) {
    const choices = {};
    for (const q of world.quests) {
      const outs = (q.outcomes || []).filter((o) => o.kind !== "expired" && o.kind !== "ignored");
      if (!outs.length || Math.random() < 0.3) continue; // 30%: ignores it
      const dl = Number(q.deadlineDays) || 10;
      choices[q.id] = { outcome: outs[Math.floor(Math.random() * outs.length)].id, day: Math.floor(Math.random() * (dl + 4)) + (Number(q.startDay) || 0) };
    }
    const r = simulate(world, { days, choices });
    for (const [k, v] of Object.entries(r.final.vars)) {
      const a = vars[k] || (vars[k] = { min: Infinity, max: -Infinity, sum: 0, values: {} });
      if (typeof v === "number") { a.min = Math.min(a.min, v); a.max = Math.max(a.max, v); a.sum += v; }
      a.values[JSON.stringify(v)] = (a.values[JSON.stringify(v)] || 0) + 1;
    }
    for (const [k, v] of Object.entries(r.final.quests)) { const b = quests[k] || (quests[k] = {}); b[v] = (b[v] || 0) + 1; }
    const key = JSON.stringify(r.final.quests);
    endings[key] = (endings[key] || 0) + 1;
  }
  for (const a of Object.values(vars)) { a.avg = a.sum / n; if (a.min === Infinity) { a.min = null; a.max = null; a.avg = null; } }
  return { players: n, days, vars, quests, endings: Object.entries(endings).map(([k, c]) => ({ quests: JSON.parse(k), count: c })).sort((a, b) => b.count - a.count).slice(0, 10) };
}

// Evaluates conditions in the world as it is at the end of a plan (Play mode uses it for dialogue choices).
function checkAt(world, plan, conditions) {
  const r = simulate(world, plan);
  const s = { day: r.days, vars: r.final.vars, quests: r.final.quests, npcs: r.final.npcs, factions: r.final.factions, memories: r.final.memories, events: r.final.events, inventory: r.final.inventory, times: r.final.times };
  return (conditions || []).map((c) => (!c ? true : cond(c, s)));
}

function comparePlans(world, a, b) {
  const ra = simulate(world, a), rb = simulate(world, b);
  const diff = [];
  for (const sec of ["vars", "quests", "npcs", "factions", "events", "inventory"]) {
    for (const k of new Set([...Object.keys(ra.final[sec] || {}), ...Object.keys(rb.final[sec] || {})])) {
      const x = (ra.final[sec] || {})[k], y = (rb.final[sec] || {})[k];
      if (JSON.stringify(x) !== JSON.stringify(y)) diff.push({ section: sec, key: k, a: x, b: y });
    }
  }
  return { a: ra, b: rb, diff };
}

// ---------------------------------------------------------------------------------------------------
// Validation: everything a dev should know before trusting the story.
// ---------------------------------------------------------------------------------------------------

function validate(world) {
  const issues = [];
  const add = (level, where, text) => issues.push({ level, where, text });
  const ids = {};
  for (const type of Object.keys(collectionsOf(world))) {
    ids[type] = new Set();
    for (const x of world[type] || []) {
      if (!x.id) add("error", type, `an entry has no id (${x.name || x.title || "?"})`);
      else if (ids[type].has(x.id)) add("error", `${type}:${x.id}`, "duplicate id");
      ids[type].add(x.id);
    }
  }
  const usedVars = new Set();
  const scheduledEvents = new Set();
  const unlockedQuests = new Set();
  const checkRef = (ref, where) => {
    const p = ref.split(".");
    if (ref === "day") return;
    if (p[0] === "quest") { if (!ids.quests.has(p[1])) add("error", where, `condition uses unknown quest "${p[1]}"`); return; }
    if (p[0] === "event") { if (!ids.events.has(p[1])) add("error", where, `condition uses unknown event "${p[1]}"`); return; }
    if (p[0] === "npc") { if (!ids.npcs.has(p[1])) add("error", where, `condition uses unknown character "${p[1]}"`); return; }
    if (p[0] === "faction") { if (!ids.factions.has(p[1])) add("error", where, `condition uses unknown faction "${p[1]}"`); return; }
    if (p[0] === "memory") { if (!ids.npcs.has(p[1])) add("error", where, `condition uses memory of unknown character "${p[1]}"`); return; }
    if (p[0] === "item") { if (!ids.items.has(p[1])) add("error", where, `condition uses unknown item "${p[1]}"`); return; }
    if (p[0] === "times") { if (!ids.quests.has(p[1])) add("error", where, `condition counts unknown quest "${p[1]}"`); return; }
    if (!ids.variables.has(ref)) add("error", where, `condition uses unknown world value "${ref}"`);
    usedVars.add(ref);
  };
  const checkCond = (src, where) => {
    if (!src) return;
    try { for (const r of refsOf(parseCondition(src))) checkRef(r, where); }
    catch (e) { add("error", where, `condition doesn't parse: ${e.message} in "${src}"`); }
  };
  const checkOutcome = (o, where) => {
    if (!o) return;
    for (const e of o.effects || []) {
      const p = String(e.target || "").split(".");
      if (!e.target) add("error", where, "an effect has no target");
      else if (p[0] === "npc") { if (!ids.npcs.has(p[1])) add("error", where, `effect on unknown character "${p[1]}"`); }
      else if (p[0] === "faction") { if (!ids.factions.has(p[1])) add("error", where, `effect on unknown faction "${p[1]}"`); }
      else if (!ids.variables.has(e.target)) add("error", where, `effect on unknown world value "${e.target}"`);
      else usedVars.add(e.target);
      if (!["set", "add"].includes(e.op)) add("warning", where, `effect on "${e.target}" has op "${e.op}" (use set or add)`);
    }
    for (const m of o.memories || []) if (!ids.npcs.has(m.npc)) add("error", where, `memory for unknown character "${m.npc}"`);
    for (const a of o.attitude || []) {
      const [k, id] = String(a.who || "").split(".");
      if (!(k === "npc" ? ids.npcs : k === "faction" ? ids.factions : new Set()).has(id)) add("error", where, `attitude change for unknown "${a.who}" (use npc.<id> or faction.<id>)`);
    }
    for (const sc of o.schedule || []) { if (!ids.events.has(sc.event)) add("error", where, `schedules unknown event "${sc.event}"`); scheduledEvents.add(sc.event); }
    for (const q of o.unlocks || []) { if (!ids.quests.has(q)) add("error", where, `unlocks unknown quest "${q}"`); unlockedQuests.add(q); }
    for (const q of o.blocks || []) if (!ids.quests.has(q)) add("error", where, `blocks unknown quest "${q}"`);
    for (const it of o.items || []) if (it.item && !ids.items.has(it.item)) add("error", where, `gives unknown item "${it.item}"`);
  };
  for (const q of world.quests) {
    const where = `quests:${q.id}`;
    checkCond(q.startCondition, where);
    if (q.giver && !ids.npcs.has(q.giver)) add("warning", where, `giver "${q.giver}" isn't a character`);
    if (q.location && !ids.locations.has(q.location)) add("warning", where, `location "${q.location}" isn't a place`);
    const outs = q.outcomes || [];
    if (!outs.length) add("warning", where, "no outcomes written");
    const oid = new Set();
    for (const o of outs) {
      if (oid.has(o.id)) add("error", where, `duplicate outcome id "${o.id}"`);
      oid.add(o.id);
      if (!OUTCOME_KINDS.includes(o.kind)) add("warning", where, `outcome "${o.id}" has kind "${o.kind}"`);
      checkOutcome(o, `${where} → ${o.id}`);
    }
    if (Number(q.deadlineDays) > 0 && !outs.some((o) => o.kind === "expired" || o.kind === "ignored"))
      add("error", where, "has a deadline but no expired/ignored outcome: the world won't react if the player is too slow");
    if (!outs.some((o) => o.kind === "completed")) add("info", where, "no completed outcome");
    if (outs.length && !outs.some((o) => (o.effects || []).length || (o.memories || []).length || (o.schedule || []).length || (o.attitude || []).length))
      add("warning", where, "no outcome changes anything in the world");
  }
  for (const e of world.events) {
    const where = `events:${e.id}`;
    const tr = e.trigger || {};
    if (tr.kind === "condition") checkCond(tr.condition, where);
    if (tr.kind === "day" && !(Number(tr.day) >= 0)) add("error", where, "day trigger without a day");
    checkOutcome(e.outcome || {}, where);
  }
  for (const n of world.npcs) {
    if (n.faction && !ids.factions.has(n.faction)) add("warning", `npcs:${n.id}`, `faction "${n.faction}" doesn't exist`);
    if (n.location && !ids.locations.has(n.location)) add("warning", `npcs:${n.id}`, `location "${n.location}" doesn't exist`);
    if (n.race && !ids.races.has(n.race)) add("warning", `npcs:${n.id}`, `race "${n.race}" doesn't exist`);
    for (const it of n.items || []) if (!ids.items.has(it)) add("warning", `npcs:${n.id}`, `carries unknown item "${it}"`);
    for (const d of n.dialogue || []) checkCond(d.condition, `npcs:${n.id} dialogue`);
  }
  for (const d of world.dialogues || []) {
    const where = `dialogues:${d.id}`;
    if (d.npc && !ids.npcs.has(d.npc)) add("warning", where, `character "${d.npc}" doesn't exist`);
    checkCond(d.startCondition, where);
    const nodeIds = new Set((d.nodes || []).map((n) => n.id));
    if (!(d.nodes || []).length) add("warning", where, "has no lines");
    if (d.start && !nodeIds.has(d.start)) add("error", where, `start node "${d.start}" doesn't exist`);
    const reach = new Set();
    const walk = (id) => { if (!id || reach.has(id) || !nodeIds.has(id)) return; reach.add(id); const n = d.nodes.find((x) => x.id === id); walk(n.next); for (const c of n.choices || []) walk(c.next); };
    walk(d.start || (d.nodes[0] || {}).id);
    for (const n of d.nodes || []) {
      if (!reach.has(n.id)) add("warning", `${where} → ${n.id}`, "this line can never be reached");
      if (n.next && !nodeIds.has(n.next)) add("error", `${where} → ${n.id}`, `goes to missing line "${n.next}"`);
      checkOutcome(n.outcome || {}, `${where} → ${n.id}`);
      for (const c of n.choices || []) {
        if (c.next && !nodeIds.has(c.next)) add("error", `${where} → ${n.id}`, `choice “${c.text}” goes to missing line "${c.next}"`);
        checkCond(c.condition, `${where} → ${n.id}`);
        checkOutcome(c.outcome || {}, `${where} → ${n.id}`);
        const o = c.outcome || {};
        if (o.resolve && o.resolve.quest) {
          const q = world.quests.find((x) => x.id === o.resolve.quest);
          if (!q) add("error", where, `choice resolves unknown quest "${o.resolve.quest}"`);
          else if (!(q.outcomes || []).some((x) => x.id === o.resolve.outcome)) add("error", where, `choice resolves ${q.name} with unknown outcome "${o.resolve.outcome}"`);
        }
        if (o.startQuest && !ids.quests.has(o.startQuest)) add("error", where, `choice starts unknown quest "${o.startQuest}"`);
      }
    }
  }
  for (const e of world.events) if ((e.trigger || {}).kind === "scheduled" && !scheduledEvents.has(e.id)) add("warning", `events:${e.id}`, "is 'scheduled' but nothing schedules it: it can never happen");
  for (const q of world.quests) if (q.locked && !unlockedQuests.has(q.id)) add("warning", `quests:${q.id}`, "is locked but nothing unlocks it");
  // quest steps and drops
  const has = (type, id) => world[type].some((x) => x.id === id);
  for (const q of world.quests) for (const [i, st] of (q.steps || []).entries()) {
    const where = `quests:${q.id}`, n = `step ${i + 1}`;
    if ((st.kind === "kill" || st.kind === "talk" || st.kind === "drop") && st.target && !has("npcs", st.target)) add("error", where, `${n}: there's no character "${st.target}"`);
    if (st.kind === "reach" && st.target && !has("locations", st.target)) add("warning", where, `${n}: there's no place "${st.target}"`);
    if ((st.kind === "collect" || st.kind === "use") && st.target && !has("items", st.target)) add("warning", where, `${n}: there's no item "${st.target}"`);
    if (st.kind === "drop" && !st.item) add("error", where, `${n}: a drop step needs the item that drops`);
    if (st.kind === "drop" && st.item && !has("items", st.item)) add("error", where, `${n}: there's no item "${st.item}"`);
    if (st.kind === "drop" && st.chance !== "" && st.chance !== undefined && !(Number(st.chance) > 0 && Number(st.chance) <= 1)) add("warning", where, `${n}: drop chance should be between 0 and 1 (0.1 = 10%)`);
    if (st.kind === "talk" && i === (q.steps.length - 1) && st.target && q.giver && st.target !== q.giver) add("info", where, `the last step talks to ${st.target}, not the quest giver ${q.giver}`);
  }
  for (const q of world.quests) if (q.completeWith && !(q.outcomes || []).some((o) => o.id === q.completeWith)) add("error", `quests:${q.id}`, `finishes with outcome "${q.completeWith}", which doesn't exist`);
  for (const n of world.npcs) for (const d of n.drops || []) {
    if (d.item && !has("items", d.item)) add("error", `npcs:${n.id}`, `drops "${d.item}", which isn't an item`);
    if (d.quest && !has("quests", d.quest)) add("error", `npcs:${n.id}`, `drop only during quest "${d.quest}", which doesn't exist`);
  }
  for (const v of world.variables) if (!usedVars.has(v.id)) add("info", `variables:${v.id}`, "isn't used by any condition or effect");
  for (const l of world.lore) for (const link of linksIn(l.body)) if (!resolveLink(world, link)) add("warning", `lore:${l.id}`, `link [[${link}]] doesn't match anything`);
  return issues;
}

// Lore links: [[Name]] or [[type:id]] (or [[Name|shown text]]).
const LINKABLE = ["npcs", "quests", "events", "races", "items", "factions", "locations", "lore", "variables"];
function linksIn(text) {
  const out = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(String(text || "")))) out.push(m[1].split("|")[0].trim());
  return out;
}
function resolveLink(world, link) {
  const [a, b] = link.includes(":") ? link.split(":") : [null, link];
  const want = (b || "").toLowerCase();
  for (const type of a ? [a] : LINKABLE) {
    for (const x of world[type] || []) {
      if (x.id.toLowerCase() === want || String(x.name || x.title || "").toLowerCase() === want) return { type, id: x.id };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------
// Consequence graph: nodes + edges for the UI.
// ---------------------------------------------------------------------------------------------------

function graph(world) {
  const nodes = [], edges = [];
  const node = (type, id, label) => nodes.push({ key: `${type}:${id}`, type, id, label });
  for (const q of world.quests) node("quests", q.id, q.name);
  for (const e of world.events) node("events", e.id, e.name);
  for (const v of world.variables) node("variables", v.id, v.name || v.id);
  for (const n of world.npcs) node("npcs", n.id, n.name);
  for (const f of world.factions) node("factions", f.id, f.name);
  const edgesFor = (from, o, label) => {
    for (const e of o.effects || []) {
      const p = String(e.target).split(".");
      const to = p[0] === "npc" ? `npcs:${p[1]}` : p[0] === "faction" ? `factions:${p[1]}` : `variables:${e.target}`;
      edges.push({ from, to, label: `${label}: ${e.op === "add" ? (Number(e.value) >= 0 ? "+" : "") + e.value : "= " + e.value}`, kind: "effect" });
    }
    for (const m of o.memories || []) edges.push({ from, to: `npcs:${m.npc}`, label: `${label}: remembers`, kind: "memory" });
    for (const a of o.attitude || []) edges.push({ from, to: String(a.who).replace(/^npc\./, "npcs:").replace(/^faction\./, "factions:"), label: `${label}: ${a.delta > 0 ? "+" : ""}${a.delta}`, kind: "attitude" });
    for (const sc of o.schedule || []) edges.push({ from, to: `events:${sc.event}`, label: `${label}: +${sc.delay}d`, kind: "schedule" });
    for (const q of o.unlocks || []) edges.push({ from, to: `quests:${q}`, label: `${label}: unlocks`, kind: "unlock" });
    for (const q of o.blocks || []) edges.push({ from, to: `quests:${q}`, label: `${label}: blocks`, kind: "block" });
  };
  const condEdges = (to, src) => {
    try {
      for (const r of refsOf(parseCondition(src))) {
        const p = r.split(".");
        const from = p[0] === "quest" ? `quests:${p[1]}` : p[0] === "event" ? `events:${p[1]}` : p[0] === "npc" || p[0] === "memory" ? `npcs:${p[1]}` : p[0] === "faction" ? `factions:${p[1]}` : r === "day" ? null : `variables:${r}`;
        if (from) edges.push({ from, to, label: "condition", kind: "condition" });
      }
    } catch { /* validator reports it */ }
  };
  for (const q of world.quests) {
    for (const o of q.outcomes || []) edgesFor(`quests:${q.id}`, o, o.label || o.id);
    if (q.startCondition) condEdges(`quests:${q.id}`, q.startCondition);
    if (q.giver) edges.push({ from: `npcs:${q.giver}`, to: `quests:${q.id}`, label: "gives", kind: "gives" });
  }
  for (const d of world.dialogues || []) {
    node("dialogues", d.id, d.name);
    if (d.npc) edges.push({ from: `npcs:${d.npc}`, to: `dialogues:${d.id}`, label: "talks", kind: "gives" });
    for (const n of d.nodes || []) {
      edgesFor(`dialogues:${d.id}`, n.outcome || {}, "line");
      for (const c of n.choices || []) {
        edgesFor(`dialogues:${d.id}`, c.outcome || {}, `“${String(c.text).slice(0, 20)}”`);
        const o = c.outcome || {};
        if (o.resolve && o.resolve.quest) edges.push({ from: `dialogues:${d.id}`, to: `quests:${o.resolve.quest}`, label: `resolves → ${o.resolve.outcome}`, kind: "unlock" });
        if (o.startQuest) edges.push({ from: `dialogues:${d.id}`, to: `quests:${o.startQuest}`, label: "starts", kind: "unlock" });
      }
    }
  }
  for (const e of world.events) {
    edgesFor(`events:${e.id}`, e.outcome || {}, "fires");
    if ((e.trigger || {}).kind === "condition") condEdges(`events:${e.id}`, e.trigger.condition);
  }
  const keys = new Set(nodes.map((n) => n.key));
  return { nodes, edges: edges.filter((e) => keys.has(e.from) && keys.has(e.to)) };
}

// ---------------------------------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------------------------------

function luauValue(v, indent) {
  const pad = "\t".repeat(indent);
  if (v === null || v === undefined) return "nil";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (!v.length) return "{}";
    return "{\n" + v.map((x) => `${pad}\t${luauValue(x, indent + 1)},`).join("\n") + `\n${pad}}`;
  }
  const keys = Object.keys(v);
  if (!keys.length) return "{}";
  return "{\n" + keys.map((k) => `${pad}\t${/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : `[${JSON.stringify(k)}]`} = ${luauValue(v[k], indent + 1)},`).join("\n") + `\n${pad}}`;
}

function exportLuau(world) {
  const data = { Meta: world.meta };
  for (const type of ["variables", "quests", "events", "npcs", "factions", "locations", "races", "items", "dialogues"]) {
    const byId = {};
    for (const x of world[type]) byId[x.id] = x;
    data[type[0].toUpperCase() + type.slice(1)] = byId;
  }
  return `--[[\n\tStoryData (GENERATED by Fatewright, ${new Date().toISOString().slice(0, 10)}). Don't edit by hand: edit the world in Fatewright and export again.\n\tConditions are Fatewright expressions (see the app's Help); the game's story system evaluates them.\n]]\n\nreturn ${luauValue(data, 0)}\n`;
}

module.exports = {
  customTabs, collectionsOf,
  ROOT, DATA_DIR, PROJECTS_DIR, COLLECTIONS, OUTCOME_KINDS,
  listProjects, currentProject, setCurrent, createProject, projectDir, worldFile, projectForPlace,
  emptyWorld, load, save, upsert, remove, merge, slug, linksIn, resolveLink, LINKABLE,
  parseCondition, refsOf, simulate, compare, comparePlans, checkAt, explore, randomPlayers, validate, graph, exportLuau, luauValue,
};

// Game scan: finds the quests a game already has, however its code stores them, and brings them into
// the project. It only READS the game. Sources:
//   - the Studio plugin sends every script's source + folders of quest instances (attributes / values)
//   - or a project folder on disk (Rojo / KosherSync / Argon): every .lua/.luau file under it
// Detection is automatic (quest-like tables: names, objectives/steps/tasks, givers, rewards...). For a
// game that stores quests its own way, a mapping per container says "these are quests, Title is the
// name, Tasks are the steps", saved in the project (world.meta.scan.mappings), so every scan after that
// is automatic. App-only additions (outcomes, deadlines, lore, notes) are never touched by a rescan;
// a field you changed in the app is kept even if the game's value changes.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./luauparse.js");

const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIASES = {
  id: ["id", "questid", "key", "uid", "code"],
  name: ["name", "title", "displayname", "questname", "label", "questtitle"],
  summary: ["description", "desc", "summary", "text", "details", "blurb", "info", "flavor", "flavortext", "story"],
  objectives: ["objectives", "objective", "tasks", "task", "steps", "goals", "goal", "stages", "requirements", "todo", "parts"],
  giver: ["giver", "questgiver", "npc", "givernpc", "startnpc", "from", "npcname", "giverName", "owner", "startsat"].map(norm),
  rewards: ["rewards", "reward", "loot", "prize", "prizes", "payout"],
  prereq: ["requires", "prerequisites", "prerequisite", "prereq", "prereqs", "requiredquests", "unlockafter", "after", "needs", "requiredquest"],
  timeLimit: ["timelimit", "deadline", "duration", "expires", "timer", "time", "expiresin", "limit"],
  level: ["level", "minlevel", "requiredlevel", "lvl", "realm", "rank"],
  type: ["type", "category", "kind", "questtype", "chain"],
};
const WEIGHT = { name: 1, summary: 1, objectives: 3, giver: 2, rewards: 2, prereq: 1, timeLimit: 1, level: 0.5 };
const FIELD_OF = {};
for (const [f, list] of Object.entries(ALIASES)) for (const a of list) if (!FIELD_OF[a]) FIELD_OF[a] = f;

const isObj = (v) => v && typeof v === "object" && !(v instanceof L.Expr);
const text = (v) => (v instanceof L.Expr ? v.text : v === null || v === undefined ? "" : typeof v === "object" ? "" : String(v));
const childrenOf = (v) => (Array.isArray(v) ? Object.keys(v).slice(0, 5000).map((k) => [/^\d+$/.test(k) ? String(Number(k) + 1) : k, v[k]]) : Object.entries(v).slice(0, 5000));

function questScore(o) {
  if (!isObj(o) || Array.isArray(o)) return 0;
  const seen = new Set();
  for (const k of Object.keys(o)) { const f = FIELD_OF[norm(k)]; if (f) seen.add(f); }
  let s = 0;
  for (const f of seen) s += WEIGHT[f] || 0;
  const real = [...seen].filter((f) => f !== "level" && f !== "type" && f !== "id").length;
  return real >= 2 ? s : Math.min(s, 2); // one quest-like field alone (e.g. "Requirements") isn't a quest
}

// Every place in a value that looks like a list of quests. hint = the path or a key mentions quests.
function findContainers(root, base, hint, out, seen = new Set(), keyPath = [], depth = 0) {
  if (!isObj(root) || seen.has(root) || depth > 6) return;
  seen.add(root);
  const lastField = keyPath.length ? FIELD_OF[norm(keyPath[keyPath.length - 1])] : null;
  if (lastField === "objectives" || lastField === "rewards" || lastField === "prereq") return; // parts of a quest, not quests
  const kids = childrenOf(root);
  const objs = kids.filter(([, v]) => isObj(v) && !Array.isArray(v));
  const named = /quest|mission|task|bounty|contract|errand/i.test(keyPath.join(".")) || hint;
  if (objs.length) {
    const scores = objs.map(([, v]) => questScore(v));
    const questish = scores.filter((s) => s >= 3).length;
    const frac = questish / kids.length;
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    // without "quest"/"mission" in the name it needs to look a lot like quests (name + steps + giver / rewards...)
    const confident = questish > 0 && ((frac >= 0.6 && (named || avg >= 5)) || (named && frac >= 0.5));
    const maybe = !confident && (questish > 0 || (named && objs.length === kids.length && avg >= 1));
    if (confident || maybe) {
      out.push({ base, keyPath, value: root, confident, score: avg, count: objs.length });
      if (confident) return; // don't look for quests inside quests (objectives lists etc.)
    }
  }
  for (const [k, v] of kids) findContainers(v, base, hint, out, seen, [...keyPath, k], depth + 1);
}

// Converts a plugin instance tree node into a plain object (attributes + Value children + subfolders).
function instanceToValue(node) {
  const o = { ...(node.attributes || {}) };
  if (!("Name" in o) && !("name" in o)) o.Name = node.name;
  const kids = node.children || [];
  for (const c of kids) {
    if ("value" in c && c.value !== undefined && !(c.children && c.children.length)) o[c.name] = c.value;
    else if (c.children && c.children.length) {
      const sub = c.children.map(instanceToValue);
      const listy = c.children.every((x) => /^\d+$/.test(x.name)) || c.children.length > 1 && new Set(c.children.map((x) => x.className)).size === 1 && !c.children.some((x) => x.attributes && Object.keys(x.attributes).length && "value" in x);
      o[c.name] = listy ? c.children.map((x, i) => ("value" in x && x.value !== undefined && !(x.children && x.children.length) ? x.value : Object.keys(sub[i]).length === 1 && sub[i].Name ? sub[i].Name : sub[i])) : instanceToValue(c);
    } else if (c.attributes && Object.keys(c.attributes).length) o[c.name] = instanceToValue(c);
  }
  return o;
}

// ------------------------------------------------------------------------------------------ reading a scan

// input: { scripts: [{ path, source, className }], instances: [{ path, name, className, attributes, value, children }] }
function analyse(input) {
  const containers = [];
  const singles = new Map(); // folder path -> [{ name, value, script }]
  for (const sc of input.scripts || []) {
    const src = String(sc.source || "");
    if (!/[{=]/.test(src)) continue;
    let r;
    try { r = L.parse(src); } catch { continue; }
    const hint = /quest|mission|bount/i.test(sc.path);
    const found = [];
    const seen = new Set();
    if (isObj(r.returned)) findContainers(r.returned, sc, hint, found, seen, []);
    for (const [k, v] of Object.entries(r.env)) if (isObj(v)) findContainers(v, sc, hint, found, seen, [k]);
    for (const c of found) containers.push({ ...c, kind: "script", key: `${sc.path}#${c.keyPath.join(".")}` });
    // one quest per module: a module in a Quests folder that returns a single quest-like table
    if (!found.some((c) => c.confident) && isObj(r.returned) && !Array.isArray(r.returned) && questScore(r.returned) >= 3) {
      const parts = sc.path.split("/");
      const folder = parts.slice(0, -1).join("/");
      if (/quest|mission|bount/i.test(folder) || questScore(r.returned) >= 5) {
        if (!singles.has(folder)) singles.set(folder, []);
        singles.get(folder).push({ name: parts[parts.length - 1].replace(/\.(server|client)?\.?luau?$/i, ""), value: r.returned, script: sc });
      }
    }
  }
  for (const [folder, list] of singles) {
    const value = {};
    for (const s of list) { value[s.name] = s.value; Object.defineProperty(s.value, "__script", { value: s.script, enumerable: false }); }
    containers.push({ kind: "modules", key: `${folder}/*`, base: { path: folder }, keyPath: [], value, confident: true, score: 5, count: list.length });
  }
  for (const inst of input.instances || []) {
    const value = {};
    for (const c of inst.children || []) value[c.name] = instanceToValue(c);
    const found = [];
    findContainers(value, { path: inst.path }, true, found, new Set(), []);
    for (const c of found) containers.push({ ...c, kind: "instances", key: `${inst.path}#${c.keyPath.join(".")}`, base: { path: inst.path, instance: true } });
  }
  return containers;
}

// Which key in the container's entries plays which part (auto, then the saved mapping on top).
function autoMapping(container) {
  const counts = {};
  for (const [, v] of childrenOf(container.value)) {
    if (!isObj(v) || Array.isArray(v)) continue;
    for (const k of Object.keys(v)) {
      const f = FIELD_OF[norm(k)];
      if (!f) continue;
      counts[f] = counts[f] || {};
      counts[f][k] = (counts[f][k] || 0) + 1;
    }
  }
  const m = {};
  const entries = childrenOf(container.value).map(([, v]) => v).filter((v) => isObj(v) && !Array.isArray(v));
  const distinct = (k) => new Set(entries.map((v) => JSON.stringify(v[k] instanceof L.Expr ? v[k].text : v[k]))).size;
  for (const [f, ks] of Object.entries(counts)) {
    const order = Object.entries(ks).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    // a name everyone shares (Title = "Quests" on every entry) isn't a name
    m[f] = f === "name" && entries.length > 1 ? order.find((k) => distinct(k) > 1) || "-" : order[0];
  }
  if (m.name === "-" && m.summary && m.summary !== "-" && distinct(m.summary) > 1) { m.name = m.summary; delete m.summary; }
  return m;
}

function allKeys(container) {
  const keys = {};
  for (const [, v] of childrenOf(container.value)) if (isObj(v) && !Array.isArray(v)) for (const k of Object.keys(v)) keys[k] = (keys[k] || 0) + 1;
  return keys;
}

function describe(v) {
  if (v === null || v === undefined) return "";
  if (!isObj(v)) return text(v);
  if (Array.isArray(v)) return childrenOf(v).map(([, x]) => describe(x)).filter(Boolean).join(", ");
  for (const k of Object.keys(v)) if (["text", "description", "desc", "label", "title", "display", "displaytext"].includes(norm(k)) && !isObj(v[k])) return text(v[k]);
  const pick = (names) => { for (const k of Object.keys(v)) if (names.includes(norm(k)) && !isObj(v[k])) return text(v[k]); return ""; };
  const verb = pick(["type", "kind", "action", "verb", "objective", "goal"]);
  const what = pick(["target", "item", "enemy", "npc", "zone", "area", "place", "location", "name", "mob", "id"]);
  const n = pick(["amount", "count", "qty", "quantity", "number", "required", "goal", "n"]);
  if (verb || what) return [verb, what, n && n !== "1" ? `x${n}` : ""].filter(Boolean).join(" ");
  return Object.entries(v).filter(([, x]) => !isObj(x)).map(([k, x]) => `${k} ${text(x)}`).join(", ");
}

function list(v) {
  if (v === null || v === undefined || v === "") return [];
  if (Array.isArray(v)) return childrenOf(v).map(([, x]) => (isObj(x) ? describe(x) : text(x))).filter(Boolean);
  if (isObj(v)) return Object.entries(v).map(([k, x]) => (isObj(x) ? describe(x) || k : /^\d+$/.test(k) ? text(x) : `${k} ${text(x)}`)).filter(Boolean);
  return [text(v)];
}

function lastSegment(s) { const t = String(s || ""); const m = /([A-Za-z0-9_ '-]+)"?\)?$/.exec(t.replace(/\[["']?|["']?\]/g, ".")); return m ? m[1].trim() : t; }
function humanize(id) { return String(id).replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\b\w/g, (c) => c.toUpperCase()); }

// The quests in one container, as plain records.
function questsIn(container, mapping) {
  const out = [];
  for (const [key, v] of childrenOf(container.value)) {
    if (!isObj(v) || Array.isArray(v)) continue;
    const get = (f) => {
      if (mapping[f] === "-") return undefined;
      if (mapping[f] && v[mapping[f]] !== undefined) return v[mapping[f]];
      for (const k of Object.keys(v)) if (FIELD_OF[norm(k)] === f) return v[k]; // this entry uses another spelling
      return undefined;
    };
    const gameKey = text(get("id")) || v.__key || (Array.isArray(container.value) ? "" : key) || text(get("name")) || key;
    const giverRaw = get("giver");
    const rec = {
      gameKey: String(gameKey),
      name: text(get("name")) || humanize(gameKey),
      summary: text(get("summary")),
      objectives: typeof get("objectives") === "number" ? [`${text(get("summary")) || text(get("name")) || "Goal"} (goal ${get("objectives")})`] : list(get("objectives")),
      giver: giverRaw instanceof L.Expr ? lastSegment(giverRaw.text) : isObj(giverRaw) ? describe(giverRaw) : text(giverRaw),
      rewards: list(get("rewards")).join(", "),
      prereq: list(get("prereq")),
      timeLimit: text(get("timeLimit")),
      level: text(get("level")),
      type: text(get("type")),
      line: v[L.LINE] || (v.__script ? 1 : container.value[L.LINE]) || 1,
      path: v.__script ? v.__script.path : container.base.path,
      file: v.__script ? v.__script.file || "" : container.base.file || "",
    };
    if (v.__script) rec.line = 1;
    out.push(rec);
  }
  return out;
}

// ------------------------------------------------------------------------------------------ into the project

const SNAP = ["name", "summary", "objectives", "giver", "rewards", "prereq", "timeLimit", "level", "type"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const slugify = (t) => String(t || "quest").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "quest";

function scanState(world) {
  world.meta.scan = world.meta.scan || {};
  world.meta.scan.mappings = world.meta.scan.mappings || {};
  return world.meta.scan;
}

// Summary of a scan for the app (no changes made).
function preview(world, input) {
  const state = scanState(world);
  const containers = analyse(input);
  return containers.map((c) => {
    const saved = state.mappings[c.key] || {};
    const mapping = { ...autoMapping(c), ...(saved.fields || {}) };
    const accepted = saved.ignore ? false : saved.accept ? true : c.confident;
    return { key: c.key, kind: c.kind, path: c.base.path, file: c.base.file || "", keyPath: c.keyPath.join("."), confident: c.confident, accepted, ignored: !!saved.ignore,
      count: c.count, mapping, keys: allKeys(c), quests: questsIn(c, mapping) };
  });
}

// Brings the scanned quests into the world. Returns what changed.
// opts.add: true (add every new quest), a Set of keys (add only those), or nothing (= the project's
// "add quests found in the game automatically" setting, off by default: new quests wait in state.pending).
// opts.pendingOnly: add waiting quests from state.pending without a new scan.
function apply(world, input, { place = null, author = "Game scan", add, pendingOnly = false } = {}) {
  const state = scanState(world);
  const allow = add instanceof Set ? add : add === true || (add === undefined && state.autoAdd) ? "all" : null;
  const mayAdd = (key) => allow === "all" || (allow instanceof Set && allow.has(key));
  const pending = [];
  let found;
  if (pendingOnly) {
    const byC = {};
    for (const pq of state.pending || []) if (mayAdd(pq.key)) (byC[pq.container] = byC[pq.container] || { key: pq.container, kind: "pending", path: pq.rec.path, accepted: true, ignored: false, quests: [] }).quests.push(pq.rec);
    found = Object.values(byC);
    if (!place && (state.pending || []).length) place = { placeId: (state.pending.find((x) => mayAdd(x.key)) || {}).place || "" };
  } else found = preview(world, input);
  // quests the AI read out of code the automatic scan couldn't (kept in the project, re-applied every scan)
  for (const [key, ai] of Object.entries(state.ai || {})) {
    if (state.mappings[key] && state.mappings[key].ignore) continue;
    found.push({ key, kind: "ai", path: ai.path, keyPath: "", confident: true, accepted: true, ignored: false, count: ai.quests.length, mapping: {}, keys: {},
      quests: ai.quests.map((q) => ({ gameKey: String(q.gameKey || q.name), name: String(q.name || q.gameKey), summary: String(q.summary || ""), objectives: (q.objectives || []).map(String),
        giver: String(q.giver || ""), rewards: String(q.rewards || ""), prereq: (q.prereq || []).map(String), timeLimit: "", level: "", type: "", line: 1, path: ai.path })) });
  }
  const now = Date.now();
  const diff = { added: [], changed: [], removed: [], back: [], unchanged: 0, npcsAdded: [], containers: found.map(({ quests, ...c }) => ({ ...c, quests: quests.length })) };
  const taken = new Set(world.quests.map((q) => q.id));
  const seenKeys = new Set();
  const scannedPrefixes = new Set();
  const removedPaths = new Set((input && input.removedPaths) || []);
  const placeId = place && place.placeId ? String(place.placeId) : "";
  const byKey = new Map(world.quests.filter((q) => q.source && q.source.key).map((q) => [q.source.key, q]));
  const imported = []; // [quest, record]

  const npcFor = (name) => {
    if (!name) return "";
    const n = world.npcs.find((x) => x.id === name || String(x.name).toLowerCase() === name.toLowerCase());
    if (n) return n.id;
    let id = slugify(name), k = 2;
    while (world.npcs.some((x) => x.id === id)) id = `${slugify(name)}_${k++}`;
    world.npcs.push({ id, name, role: "Quest giver", description: "", attitude: 0, items: [], dialogue: [], notes: "Found in the game by a scan.", source: { key: `npc#${name}`, place: placeId, scanned: now } });
    diff.npcsAdded.push(id);
    return id;
  };
  const derived = (rec) => ({
    name: rec.name, summary: rec.summary, objectives: rec.objectives,
    notes: [rec.rewards && `Rewards in game: ${rec.rewards}`, rec.timeLimit && `Time limit in game: ${rec.timeLimit}`, rec.level && `Level: ${rec.level}`].filter(Boolean).join("\n"),
  });

  for (const c of found) {
    if (c.ignored) scannedPrefixes.add(c.key); // "not quests": what came from it is marked gone
    if (!c.accepted) continue;
    scannedPrefixes.add(c.key);
    for (const rec of c.quests) {
      const key = `${c.key}::${rec.gameKey}`;
      seenKeys.add(key);
      const snap = Object.fromEntries(SNAP.map((f) => [f, rec[f]]));
      const src = { key, container: c.key, place: placeId, path: rec.path, file: rec.file || "", line: rec.line, gameKey: rec.gameKey, scanned: now, missing: false };
      let q = byKey.get(key);
      // the same quest seen through another route (Studio scan vs folder scan): same id and name
      if (!q) q = world.quests.find((x) => x.source && x.source.key && !seenKeys.has(x.source.key) && x.source.gameKey === rec.gameKey && x.game && x.game.name === rec.name && !imported.some(([y]) => y === x));
      if (q && q.source.key !== key) { byKey.delete(q.source.key); }
      if (!q && !mayAdd(key)) { // found in the game, not added: waits until someone adds it (or the setting is on)
        pending.push({ key, container: c.key, place: placeId, name: rec.name, rec, found: now });
        continue;
      }
      if (!q) {
        let id = slugify(rec.gameKey), k = 2;
        while (taken.has(id)) id = `${slugify(rec.gameKey)}_${k++}`;
        taken.add(id);
        const d = derived(rec);
        q = { id, ...d, type: "side", region: "", location: "", giver: npcFor(rec.giver), startDay: 0, startCondition: "", locked: false, deadlineDays: 0,
          outcomes: [{ id: "completed", label: "Completed", kind: "completed", description: "", effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], rewards: rec.rewards || "" }],
          tags: ["from game"], place: placeId, source: src, game: snap };
        world.quests.push(q);
        diff.added.push(q.id);
      } else {
        const old = q.game || {};
        const oldD = derived(old.name !== undefined ? old : rec), newD = derived(rec);
        const fields = [];
        for (const f of ["name", "summary", "objectives", "notes"]) {
          if (same(oldD[f], newD[f])) continue;
          fields.push(f);
          if (same(q[f], oldD[f]) || q[f] === undefined || q[f] === "") q[f] = newD[f]; // not changed in the app: follow the game
        }
        if (!same(old.giver, rec.giver)) { fields.push("giver"); const oldNpc = old.giver ? world.npcs.find((n) => String(n.name).toLowerCase() === String(old.giver).toLowerCase()) : null; if (!q.giver || (oldNpc && q.giver === oldNpc.id)) q.giver = npcFor(rec.giver); }
        if (!same(old.prereq, rec.prereq)) fields.push("prereq");
        if (q.source && q.source.missing) diff.back.push(q.id);
        q.source = { ...(q.source || {}), ...src };
        q.game = snap;
        if (fields.length) diff.changed.push({ id: q.id, fields }); else diff.unchanged++;
      }
      imported.push([q, rec]);
    }
  }
  // waiting list: this scan's not-added quests replace the old ones of the same place
  if (pendingOnly) state.pending = (state.pending || []).filter((x) => !seenKeys.has(x.key));
  else {
    // never keep two copies of one quest, nor quests from a source now marked "not quests"
    const fresh = new Set(pending.map((x) => x.key));
    const ignoredC = new Set(found.filter((c) => c.ignored).map((c) => c.key));
    state.pending = [...(state.pending || []).filter((x) => (x.place || "") !== placeId && !fresh.has(x.key) && !seenKeys.has(x.key) && !ignoredC.has(x.container)), ...pending];
  }
  diff.pending = (state.pending || []).length;
  // quests that were in a scanned container before but aren't any more: marked, never deleted
  for (const q of pendingOnly ? [] : world.quests) {
    if (!q.source || !q.source.key || seenKeys.has(q.source.key)) continue;
    const scriptWasRemoved = removedPaths.has(q.source.path) || removedPaths.has(q.source.file);
    if (!scriptWasRemoved && !scannedPrefixes.has(q.source.container)) continue;
    if (placeId && q.source.place && q.source.place !== placeId) continue;
    if (!q.source.missing) { q.source.missing = true; diff.removed.push(q.id); }
  }
  // "requires quest X" -> start condition, unless the start condition was changed in the app
  const find = (s) => { const t = String(s).toLowerCase(); const hit = imported.find(([, r]) => r.gameKey.toLowerCase() === t || r.name.toLowerCase() === t) || imported.find(([q]) => q.id === slugify(s)); return hit ? hit[0].id : null; };
  for (const [q, rec] of imported) {
    const ids = rec.prereq.map(find).filter(Boolean);
    const cond = ids.map((id) => `quest.${id} == "completed"`).join(" && ");
    if (!q.startCondition || q.startCondition === q.source.derivedCondition) q.startCondition = cond;
    q.source.derivedCondition = cond;
  }
  if (place && place.placeId) {
    const places = world.meta.places || (world.meta.places = []);
    const p = places.find((x) => String(x.placeId) === String(place.placeId));
    if (p) { if (place.name && !p.name) p.name = place.name; p.lastScan = now; }
  }
  if (pendingOnly) return diff;
  state.last = { t: now, author, place: placeId, origin: input.origin || "plugin", added: diff.added.length, changed: diff.changed.length, removed: diff.removed.length, total: seenKeys.size };
  state.lastResult = diff;
  return diff;
}

// A project folder on disk (Rojo / KosherSync): every Lua(u) script, path written like the plugin's.
function readFolder(dir, maxFiles = 25000) {
  const scripts = [];
  const skip = /^(node_modules|Packages|\.git|_Index|DevPackages|ServerPackages|build|dist)$/i;
  (function walk(d, rel) {
    if (scripts.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (skip.test(e.name) || e.name.startsWith(".")) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, rel ? `${rel}/${e.name}` : e.name);
      else if (/\.luau?$/i.test(e.name)) {
        const stat = fs.statSync(full);
        if (stat.size > 2e6) continue;
        scripts.push({ path: rel ? `${rel}/${e.name}` : e.name, source: fs.readFileSync(full, "utf8"), file: full });
      }
    }
  })(dir, "");
  return { scripts, instances: [], origin: "folder" };
}

// Scripts that talk about quests but gave no quests automatically: the ones worth showing the AI.
function unreadQuestScripts(input, containers) {
  const used = new Set(containers.map((c) => c.path));
  return (input.scripts || []).filter((s) => !used.has(s.path) && /quest|mission/i.test(s.source || "") && /quest|mission/i.test(s.path)).slice(0, 12);
}

module.exports = { unreadQuestScripts, analyse, preview, apply, readFolder, autoMapping, questsIn, describe };

// Fatewright MCP server: lets Claude (Claude Code / Claude Desktop) read and edit the story world,
// run playthrough simulations and check for mistakes. stdio JSON-RPC, no dependencies.
// If the app is running, edits go through it (everyone's open window updates live, shown as "Claude");
// otherwise they go straight to data/world.json.
"use strict";
const http = require("http");
const core = require("./core.js");

const PORT = Number(process.env.FATE_PORT || process.env.KARMA_PORT) || 7420;

function api(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port: PORT, path, method, timeout: 1500,
      headers: { "Content-Type": "application/json", "x-fate-name": "Claude", "x-fate-ai": "1", ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let out = "";
      res.on("data", (c) => (out += c));
      res.on("end", () => { try { resolve(JSON.parse(out)); } catch { resolve(out); } });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
    if (data) req.write(data);
    req.end();
  });
}

async function appUp() {
  try { await api("GET", "/api/hello"); return true; } catch { return false; }
}

async function getWorld() {
  if (await appUp()) return (await api("GET", "/api/world")).world;
  return core.load();
}

async function upsert(type, item) {
  if (await appUp()) {
    const r = await api("PUT", `/api/item/${type}`, item);
    if (r.error) throw new Error(r.error);
    return r.item;
  }
  const w = core.load();
  const it = core.upsert(w, type, item);
  core.save(w);
  return it;
}

async function remove(type, id) {
  if (await appUp()) return (await api("DELETE", `/api/item/${type}/${encodeURIComponent(id)}`)).ok;
  const w = core.load();
  const ok = core.remove(w, type, id);
  core.save(w);
  return ok;
}

const HELP = `Fatewright: a story world for a game, where the world remembers what the player did, didn't do, and what followed.

Collections:
${Object.entries(core.COLLECTIONS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}
- Your own tabs: a game can add tabs (meta.tabs = [{ id: lowercase letters, name, singular, group, fields: [{ id, label, kind: text|long|number|select, options }] }]); each is a collection of { id, name, rarity, description, buffs: [{ stat, value, note }], <its fields>, notes }. fate_overview lists this game's tabs. To add a tab, fate_upsert type "meta" is not available: use the app (+ New tab) or PUT /api/meta.

Outcome (quest outcomes, and an event's "outcome"): { id, label, kind: ${core.OUTCOME_KINDS.join("|")}, description,
  effects: [{ target: <variable id> | "npc.<id>" | "faction.<id>", op: "set"|"add", value }],
  memories: [{ npc, key, text }], attitude: [{ who: "npc.<id>"|"faction.<id>", delta }],
  schedule: [{ event: <event id>, delay: <days> }], unlocks: [quest ids], blocks: [quest ids], rewards: text }
A quest with deadlineDays > 0 must have an "expired" (or "ignored") outcome: it fires when the player is too slow.

Conditions (startCondition, event trigger, dialogue): <variable> < 3 && quest.<id> == "expired" || memory.<npc>.<key>
  || npc.<id> >= 20 || faction.<id> > 0 || event.<id> || day >= 10.  Ops: == != < <= > >= && || ! ( ) and/or/not.
  quest.<id> is "not_started", "active", "blocked", or the id of the outcome that happened.

Simulation plan: { days, choices: { <quest id>: { outcome: <outcome id>, day, every? } }, dialogues: [{ day, dialogue, path: [choice ids] }] }; quests not chosen are ignored by the player.
Dialogue trees (collection "dialogues"): nodes with speaker/text/next, and choices { id, text, condition, next, outcome: { ...effects, startQuest, resolve: { quest, outcome } } }.
Quests can pop up on set days (appearDays) or repeat (repeatEvery). Characters have race and items; races, items and lore (with [[links]]) are collections too.`;

const TOOLS = [
  { name: "fate_help", description: "How the Fatewright world is structured: collections, outcomes, the condition language, simulation plans. Read this first.", inputSchema: { type: "object", properties: {} } },
  { name: "fate_projects", description: "Every project (one per game, each with its Roblox places) and which one is open. The other tools work on the open project.", inputSchema: { type: "object", properties: {} } },
  { name: "fate_overview", description: "The world at a glance: name, every entry (id + name) per collection, saved plans, and the number of problems found.", inputSchema: { type: "object", properties: {} } },
  { name: "fate_get", description: "Get one entry (give id) or every entry of a collection (no id). Collections: variables, quests, events, npcs, factions, locations, notes, board, plans, meta.", inputSchema: { type: "object", properties: { type: { type: "string" }, id: { type: "string" } }, required: ["type"] } },
  { name: "fate_upsert", description: "Create or update an entry (merged by id; a missing id is made from the name). Changes show live in the open app. See fate_help for fields.", inputSchema: { type: "object", properties: { type: { type: "string" }, item: { type: "object" } }, required: ["type", "item"] } },
  { name: "fate_delete", description: "Delete an entry by id.", inputSchema: { type: "object", properties: { type: { type: "string" }, id: { type: "string" } }, required: ["type", "id"] } },
  { name: "fate_bulk_upsert", description: "Create or update many entries of one collection in one save (and one undo step). Use for imports: much faster than one fate_upsert per entry. Optional deletes: ids to remove.", inputSchema: { type: "object", properties: { type: { type: "string" }, items: { type: "array", items: { type: "object" } }, deletes: { type: "array", items: { type: "string" } } }, required: ["type", "items"] } },
  { name: "fate_validate", description: "Find problems: broken references, timed quests with no expired outcome, events that can never happen, unused world values, conditions that don't parse.", inputSchema: { type: "object", properties: {} } },
  { name: "fate_simulate", description: "Play the world forward day by day for a plan (or a saved plan by planId) and compare it with the player doing nothing. Returns the timeline log, the final world and the differences.", inputSchema: { type: "object", properties: { planId: { type: "string" }, days: { type: "number" }, choices: { type: "object" }, dialogues: { type: "array", items: { type: "object", properties: { day: { type: "number" }, dialogue: { type: "string" }, path: { type: "array", items: { type: "string" } } }, required: ["dialogue"] } } } } },
  { name: "fate_explore", description: "Try every combination of player choices (or a sample) and report what can never happen and which endings exist.", inputSchema: { type: "object", properties: { days: { type: "number" } } } },
  { name: "fate_random_players", description: "Simulate many random players and report the spread of world values and how quests ended.", inputSchema: { type: "object", properties: { players: { type: "number" }, days: { type: "number" } } } },
  { name: "fate_history", description: "Recent changes (who changed what, when). Optional type and id to filter.", inputSchema: { type: "object", properties: { type: { type: "string" }, id: { type: "string" }, limit: { type: "number" } } } },
  { name: "fate_export_luau", description: "The whole world as a Luau module (StoryData) for the Roblox game.", inputSchema: { type: "object", properties: {} } },
];

async function call(name, args) {
  if (name === "fate_help") return HELP;
  if (name === "fate_projects") {
    if (await appUp()) return await api("GET", "/api/projects");
    return { current: core.currentProject(), list: core.listProjects() };
  }
  if (name === "fate_overview") {
    const w = await getWorld();
    const out = { meta: w.meta, problems: core.validate(w).filter((i) => i.level !== "info").length, plans: (w.plans || []).map((p) => `${p.id}: ${p.name}`) };
    for (const t of Object.keys(core.collectionsOf(w))) out[t] = (w[t] || []).map((x) => `${x.id}: ${x.name || x.title || ""}`);
    return out;
  }
  if (name === "fate_get") {
    const w = await getWorld();
    if (args.type === "meta") return w.meta;
    if (args.type === "board") return w.board;
    if (args.type === "plans") return w.plans;
    const list = w[args.type];
    if (!list) throw new Error(`unknown collection "${args.type}"`);
    if (!args.id) return list;
    const it = list.find((x) => x.id === args.id);
    if (!it) throw new Error(`no ${args.type} "${args.id}"`);
    return it;
  }
  if (name === "fate_upsert") return await upsert(args.type, args.item);
  if (name === "fate_delete") return { deleted: await remove(args.type, args.id) };
  if (name === "fate_bulk_upsert") {
    if (await appUp()) { const r = await api("POST", "/api/items/bulk", { type: args.type, items: args.items || [], deletes: args.deletes || [] }); if (r.error) throw new Error(r.error); return r; }
    const w = core.load(); for (const id of args.deletes || []) core.remove(w, args.type, id); for (const it of args.items || []) core.upsert(w, args.type, it); core.save(w);
    return { ok: true, saved: (args.items || []).length, deleted: (args.deletes || []).length };
  }
  if (name === "fate_validate") return core.validate(await getWorld());
  if (name === "fate_simulate") {
    const w = await getWorld();
    let plan = { days: args.days, choices: args.choices || {}, dialogues: args.dialogues || [] };
    if (args.planId) {
      const saved = (w.plans || []).find((p) => p.id === args.planId);
      if (!saved) throw new Error(`no plan "${args.planId}"`);
      plan = { days: args.days ?? saved.days, choices: saved.choices || {}, dialogues: saved.dialogues || [] };
    }
    const r = core.compare(w, plan);
    return { timeline: r.run.log.map((l) => `${w.meta.dayName || "day"} ${l.day} [${l.kind}] ${l.text}${l.changes.length ? " :: " + l.changes.join("; ") : ""}`), final: r.run.final, differencesFromDoingNothing: r.diff };
  }
  if (name === "fate_export_luau") return core.exportLuau(await getWorld());
  if (name === "fate_explore") { const r = core.explore(await getWorld(), { days: args.days || 60 }); return { tried: r.tried, total: r.total, sampled: r.sampled, neverHappens: r.never.map((n) => n.text), endings: r.endings.slice(0, 10).map((e) => ({ count: e.count, quests: e.quests, vars: e.vars, events: e.events, inventory: e.inventory, example: e.example })) }; }
  if (name === "fate_random_players") { const r = core.randomPlayers(await getWorld(), { players: args.players || 500, days: args.days || 60 }); return r; }
  if (name === "fate_history") { const h = require("./history.js").open(core.projectDir(core.currentProject())); return h.list({ type: args.type, id: args.id, limit: args.limit || 30 }).map((e) => ({ n: e.n, when: new Date(e.t).toISOString(), author: e.author, kind: e.kind, type: e.type, id: e.id })); }
  throw new Error(`unknown tool ${name}`);
}

function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); }
function fail(id, message) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) + "\n"); }

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    const { id, method, params } = msg;
    if (id === undefined) continue; // notifications
    try {
      if (method === "initialize") reply(id, { protocolVersion: (params && params.protocolVersion) || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fatewright", version: "1.0.0" }, instructions: "Fatewright holds the game's story world (quests with deadlines, consequences, world state, NPC memory, timeline). Call fate_help first." });
      else if (method === "ping") reply(id, {});
      else if (method === "tools/list") reply(id, { tools: TOOLS });
      else if (method === "tools/call") {
        try {
          const out = await call(params.name, params.arguments || {});
          reply(id, { content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out, null, 2) }] });
        } catch (e) {
          reply(id, { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
        }
      } else fail(id, `unknown method ${method}`);
    } catch (e) { fail(id, e.message); }
  }
});

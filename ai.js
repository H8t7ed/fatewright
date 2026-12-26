// AI helper: use any AI. Providers:
//   openai    any OpenAI-compatible API (OpenAI, OpenRouter, Groq, Mistral, DeepSeek, Together, xAI, ...)
//   anthropic Claude (Anthropic API)
//   gemini    Google Gemini
//   ollama    local models through Ollama (free, nothing leaves the PC)  — also LM Studio via "openai" + its URL
// Settings live in data/ai.json on the host PC (never sent to guests). Nothing is sent anywhere until a
// provider is chosen and an AI action is used.
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./core.js");

const FILE = path.join(DATA_DIR, "ai.json");
const PRESETS = {
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", needsKey: true },
  openrouter: { name: "OpenRouter (any model)", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", needsKey: true },
  groq: { name: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", needsKey: true },
  mistral: { name: "Mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest", needsKey: true },
  deepseek: { name: "DeepSeek", kind: "openai", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", needsKey: true },
  lmstudio: { name: "LM Studio (local)", kind: "openai", baseUrl: "http://localhost:1234/v1", model: "local-model", needsKey: false },
  anthropic: { name: "Anthropic (Claude)", baseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-5-6", needsKey: true },
  gemini: { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash", needsKey: true },
  ollama: { name: "Ollama (local, free)", baseUrl: "http://localhost:11434", model: "llama3.1", needsKey: false },
  custom: { name: "Other (OpenAI-compatible URL)", kind: "openai", baseUrl: "", model: "", needsKey: false },
};

function settings() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return { provider: "", baseUrl: "", model: "", key: "" }; }
}
function publicSettings() {
  const s = settings();
  return { provider: s.provider, baseUrl: s.baseUrl, model: s.model, hasKey: !!s.key, presets: PRESETS };
}
function saveSettings(s) {
  const cur = settings();
  const next = { provider: s.provider ?? cur.provider, baseUrl: s.baseUrl ?? cur.baseUrl, model: s.model ?? cur.model, key: s.key === undefined || s.key === "__keep" ? cur.key : s.key };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2));
  return publicSettings();
}

async function chat(messages, { system, json } = {}) {
  const s = settings();
  if (!s.provider) throw new Error("No AI chosen yet. Open AI settings and pick one.");
  const preset = PRESETS[s.provider] || {};
  const kind = preset.kind || s.provider;
  const base = (s.baseUrl || preset.baseUrl || "").replace(/\/$/, "");
  const model = s.model || preset.model;
  if (preset.needsKey && !s.key) throw new Error(`${preset.name} needs an API key (AI settings).`);
  let url, body, headers = { "Content-Type": "application/json" };
  if (kind === "anthropic") {
    url = `${base}/messages`;
    headers["x-api-key"] = s.key;
    headers["anthropic-version"] = "2023-06-01";
    body = { model, max_tokens: 4096, system, messages };
  } else if (kind === "gemini") {
    url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(s.key)}`;
    body = { systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: json ? { responseMimeType: "application/json" } : undefined };
  } else if (kind === "ollama") {
    url = `${base}/api/chat`;
    body = { model, stream: false, messages: [...(system ? [{ role: "system", content: system }] : []), ...messages], format: json ? "json" : undefined };
  } else {
    url = `${base}/chat/completions`;
    if (s.key) headers.Authorization = `Bearer ${s.key}`;
    body = { model, messages: [...(system ? [{ role: "system", content: system }] : []), ...messages], ...(json ? { response_format: { type: "json_object" } } : {}) };
  }
  const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`AI answered with something unexpected (${r.status}): ${text.slice(0, 200)}`); }
  if (!r.ok) throw new Error(`AI error ${r.status}: ${(data.error && (data.error.message || data.error)) || text.slice(0, 200)}`);
  if (kind === "anthropic") return (data.content || []).map((c) => c.text || "").join("");
  if (kind === "gemini") return ((data.candidates || [])[0]?.content?.parts || []).map((p) => p.text || "").join("");
  if (kind === "ollama") return (data.message || {}).content || "";
  return ((data.choices || [])[0]?.message || {}).content || "";
}

// A compact description of the world for the AI (keeps prompts small).
function worldBrief(world) {
  if (world.meta.config && world.meta.config.aiScope === "names") {
    const ids = (k) => (world[k] || []).map((x) => `${x.id} (${x.name || x.title || x.id})`).join(", ");
    return [`World: ${world.meta.name}. (This game only shares names with the AI.)`, `Quests: ${ids("quests")}`, `Characters: ${ids("npcs")}`, `Items: ${ids("items")}`, `Places: ${ids("locations")}`, `World values: ${ids("variables")}`].join("\n");
  }
  const pick = (list, f) => list.map(f).join("\n");
  return [
    `World: ${world.meta.name}. Time unit: ${world.meta.dayName || "day"}.`,
    `World values:\n${pick(world.variables, (v) => `- ${v.id} (${v.type}, starts ${JSON.stringify(v.initial)}): ${v.description || ""}`)}`,
    `Characters:\n${pick(world.npcs, (n) => `- ${n.id}: ${n.name}, ${[n.race, n.role, n.faction].filter(Boolean).join(", ")}. ${n.description || ""}`)}`,
    `Factions:\n${pick(world.factions, (f) => `- ${f.id}: ${f.name}. ${f.description || ""}`)}`,
    `Places:\n${pick(world.locations, (l) => `- ${l.id}: ${l.name}`)}`,
    `Races: ${(world.races || []).map((r) => r.id).join(", ")}`,
    `Items: ${(world.items || []).map((i) => i.id).join(", ")}`,
    `Events:\n${pick(world.events, (e) => `- ${e.id}: ${e.name}`)}`,
    `Quests:\n${pick(world.quests, (q) => `- ${q.id}: ${q.name}${Number(q.deadlineDays) > 0 ? ` (${q.deadlineDays}-day deadline)` : ""}. ${q.summary || ""} Outcomes: ${(q.outcomes || []).map((o) => `${o.id}/${o.kind}`).join(", ")}`)}`,
    `Lore:\n${pick(world.lore || [], (l) => `- ${l.title}: ${String(l.body || "").slice(0, 400)}`)}`,
  ].join("\n\n");
}

const SYSTEM = `You help a game developer plan an RPG story in "Fatewright", a tool where the world remembers what the player did, didn't do, and what followed. Be concrete and use the world's real ids. Never invent ids for things that don't exist unless you are asked to create them.`;

const OUTCOME_SHAPE = `{ "id": "short_id", "label": "Short label", "kind": "completed|failed|ignored|expired|alternative", "description": "...", "effects": [{ "target": "<world value id> or npc.<id> or faction.<id>", "op": "add|set", "value": 1 }], "memories": [{ "npc": "<npc id>", "key": "snake_key", "text": "what they remember" }], "attitude": [{ "who": "npc.<id> or faction.<id>", "delta": 10 }], "schedule": [{ "event": "<event id>", "delay": 3 }], "unlocks": [], "blocks": [], "items": [{ "item": "<item id>", "count": 1 }], "rewards": "" }`;

async function action(world, kind, args = {}) {
  const brief = worldBrief(world);
  if (kind === "chat") {
    return { text: await chat([...(args.history || []), { role: "user", content: args.message }], { system: `${SYSTEM}\n\n${brief}` }) };
  }
  if (kind === "outcomes") {
    const q = world.quests.find((x) => x.id === args.quest);
    if (!q) throw new Error("quest not found");
    const text = await chat([{ role: "user", content: `Quest:\n${JSON.stringify(q, null, 1)}\n\nWrite every meaningful way this quest can go: completed, failed, alternative ways, and what happens if the player ignores it${Number(q.deadlineDays) > 0 ? " / runs out of time (kind expired)" : ""}. Make the world react: world values, character memories, attitudes, later events (only existing event ids), items (only existing item ids). Answer as JSON: { "outcomes": [${OUTCOME_SHAPE}] }` }], { system: `${SYSTEM}\n\n${brief}`, json: true });
    return parseJson(text);
  }
  if (kind === "plotholes") {
    return { text: await chat([{ role: "user", content: `Full world data:\n${JSON.stringify({ quests: world.quests, events: world.events, dialogues: world.dialogues }, null, 0).slice(0, 60000)}\n\nFind plot holes and design problems: contradictions, consequences that don't make sense, missing reactions to the player ignoring things, characters who should remember something but don't, quests that feel disconnected. Give a short numbered list with the ids involved and a concrete fix for each.` }], { system: `${SYSTEM}\n\n${brief}` }) };
  }
  if (kind === "lorecheck") {
    return { text: await chat([{ role: "user", content: `Check the lore against the data. List every contradiction (a character's race, faction, place, who did what) with the lore page and the data entry involved, and how to fix it.` }], { system: `${SYSTEM}\n\n${brief}` }) };
  }
  if (kind === "dialogue") {
    const n = world.npcs.find((x) => x.id === args.npc);
    if (!n) throw new Error("character not found");
    const text = await chat([{ role: "user", content: `Write a short branching conversation for ${n.name} (${JSON.stringify(n)}). Topic: ${args.topic || "meeting the player"}. Stay in their voice. Answer as JSON: { "name": "...", "nodes": [{ "id": "n1", "speaker": "npc|player", "text": "...", "next": "n2 or empty", "choices": [{ "id": "c1", "text": "player says", "next": "n3" }] }], "start": "n1" }. Use 4-10 lines and 2-3 choices where it matters.` }], { system: `${SYSTEM}\n\n${brief}`, json: true });
    return parseJson(text);
  }
  if (kind === "scanquests") {
    // args.scripts: [{ path, source }] that mention quests but the automatic scan couldn't read
    const parts = (args.scripts || []).map((x) => `--- ${x.path}\n${String(x.source).slice(0, 20000)}`).join("\n\n").slice(0, 80000);
    const text = await chat([{ role: "user", content: `These are scripts from a Roblox game. List every quest (or mission, task, bounty) the game defines, however the code stores them. Only quests that really exist in this code; don't invent any. Answer as JSON: { "quests": [{ "path": "script path it's in", "gameKey": "the id the code uses", "name": "...", "summary": "...", "objectives": ["..."], "giver": "npc name or empty", "rewards": "text", "prereq": ["quest ids it needs first"] }] }\n\n${parts}` }], { system: "You read game code and extract data from it accurately.", json: true });
    return parseJson(text);
  }
  throw new Error(`unknown AI action ${kind}`);
}

function parseJson(text) {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) throw new Error("The AI didn't answer with JSON. Try again or pick a stronger model.");
  return JSON.parse(m[0]);
}

module.exports = { publicSettings, saveSettings, action, PRESETS };

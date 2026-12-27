// Fatewright server: the app, projects (one per game, each with its places), the world API, live updates
// (Server-Sent Events), history, game scans, the AI helper, "Invite a friend online", exports and the
// Roblox Studio plugin connection (installed into Studio automatically). No dependencies.
//
// Who can do what:
//   host    this PC (localhost, not through the internet link): everything, no code
//   editor  joins with the edit code: reads and edits
//   viewer  joins with the view code: reads only
"use strict";
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { AsyncLocalStorage } = require("async_hooks");
const reqStore = new AsyncLocalStorage(); // which window made the request (so each window knows its own changes)
const core = require("./core.js");
const history = require("./history.js");
const scan = require("./scan.js");
const combat = require("./combat.js");
const writeback = require("./writeback.js");
const appsettings = require("./appsettings.js");
const studio = require("./studio.js");
const gametemplates = require("./gametemplates.js");
const guests = require("./guests.js");
const profiles = require("./profiles.js");
const updater = require("./updater.js");
const shield = require("./shield.js");
const plugin = require("./plugin.js");
const exportsx = require("./exports.js");
const ai = require("./ai.js");
const online = require("./online.js");

const PORT = Number(process.env.FATE_PORT || process.env.KARMA_PORT) || 7420;
// "online" network mode: only this PC (and so the masked online link, which runs on this PC) can reach it
const HOST = process.env.FATE_HOST || (appsettings.get().networkMode === "online" ? "127.0.0.1" : "0.0.0.0");
const PUBLIC = path.join(__dirname, "public");
const ROBLOX = path.join(__dirname, "roblox");
const code = () => crypto.randomBytes(3).toString("hex").toUpperCase();
const EDIT_CODE = (process.env.FATE_CODE || code()).toUpperCase();
const VIEW_CODE = (process.env.FATE_VIEW_CODE || code()).toUpperCase();
const SUGGEST_CODE = (process.env.FATE_SUGGEST_CODE || code()).toUpperCase(); // look + suggest changes the host approves

// The open project. Everyone connected works in the same one; the host switches it.
let P = null; // { id, dir, hist }
let world = null;
let version = 1;
// The last scan's scripts per project: in memory, and on disk (data/projects/<id>/lastscan.json.gz) so a
// restart of the app doesn't need a new scan from Studio.
const lastScanInput = {
  mem: new Map(),
  file: (pid) => path.join(core.projectDir(pid), "lastscan.json.gz"),
  get(pid) {
    if (this.mem.has(pid)) return this.mem.get(pid);
    try { const v = JSON.parse(require("zlib").gunzipSync(fs.readFileSync(this.file(pid))).toString("utf8")); this.mem.set(pid, v); return v; } catch { return undefined; }
  },
  set(pid, input) {
    this.mem.set(pid, input);
    const z = require("zlib").gzipSync(JSON.stringify(input));
    fs.writeFile(this.file(pid), z, () => {});
  },
  has(pid) { return !!this.get(pid); },
};
// Folders a scan skips (backups and old copies): meta.scan.skip = ["*backup*", ...], globs on the script path.
const DEFAULT_SKIP = ["*backup*", "*/Pre*_20??-??-??*", "*_BEFORE_*", "*_v1_*", "ServerStorage/_*", "*_OLD*", "*OldModels*"];
const skipList = (w) => (w && w.meta && w.meta.scan && Array.isArray(w.meta.scan.skip) ? w.meta.scan.skip : DEFAULT_SKIP);
const escRe = (s) => s.replace(/[.+^$()|[\]\\{}]/g, (c) => "\\" + c);
const globRe = (g) => new RegExp("^" + String(g).split("*").map((part) => part.split("?").map(escRe).join(".")).join(".*") + "$", "i");
function skipped(w, p) { return skipList(w).some((g) => g && globRe(g).test(p)); }
function withoutSkipped(w, input) {
  if (!input) return input;
  const keep = (x) => !skipped(w, x.path || "");
  const scripts = (input.scripts || []).filter(keep);
  return { ...input, scripts, instances: (input.instances || []).filter(keep), skippedCount: (input.scripts || []).length - scripts.length };
}
// Studio plugins we've heard from: health per plugin, and one main scanner per place (Team Create: several
// people have the plugin open, only one should scan).
const pluginHealth = new Map(); // pluginId -> { place, version, state, error, lastScan, scripts, at, first }
const pluginCommands = new Map();
// Tabs a scan makes by itself: tables of named entries that each have a rarity and buffs or stat numbers
// (clans, bloodlines, traits, auras, pets...). Each is made once, inside the "From the game" category;
// a tab you delete isn't made again (meta.scan.autoTabsDone).
function autoTabs(w, input) {
  const L = require("./luauparse.js");
  w.meta.scan = w.meta.scan || { mappings: {} };
  const done = new Set(w.meta.scan.autoTabsDone || []);
  const made = [];
  const human = (k) => String(k).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/\b(Multi|Mult|Multiplier|Percent)\b/g, "").trim();
  for (const s of input.scripts || []) {
    if (!/rarity/i.test(s.source) || s.source.length > 1.5e6) continue;
    let r; try { r = L.parse(s.source); } catch { continue; }
    const roots = [];
    const ret = L.plain(r.returned);
    if (ret && typeof ret === "object") roots.push(...Object.entries(ret));
    for (const [k, v0] of Object.entries(r.env)) { const v = L.plain(v0); if (v && typeof v === "object" && !v.$expr) { roots.push([k, v]); for (const [k2, v2] of Object.entries(v)) if (v2 && typeof v2 === "object") roots.push([k2, v2]); } }
    for (const [key, tbl] of roots) {
      if (!tbl || typeof tbl !== "object" || Array.isArray(tbl)) continue;
      const entries = Object.entries(tbl).filter(([, e]) => e && typeof e === "object" && !Array.isArray(e) && !e.$expr);
      if (entries.length < 3) continue;
      const withR = entries.filter(([, e]) => typeof (e.rarity ?? e.Rarity) === "string");
      if (withR.length < entries.length * 0.8) continue;
      const buffsKey = (e) => Object.keys(e).find((k) => /^(buffs|stats|bonuses|statBonuses)$/i.test(k) && e[k] && typeof e[k] === "object");
      const numeric = (e) => Object.entries(e).filter(([k, v]) => typeof v === "number" && /mult|damage|defen|crit|luck|reduction|lifesteal|speed|bonus|percent/i.test(k));
      if (!withR.some(([, e]) => buffsKey(e) || numeric(e).length)) continue;
      const id = String(key).toLowerCase().replace(/[^a-z]/g, "");
      const name = human(key).replace(/^./, (c) => c.toUpperCase());
      if (id.length < 3 || done.has(id) || ["races", "items", "quests", "npcs", "rarities", "products", "rarity"].includes(id)) continue;
      if ((w.meta.tabs || []).some((t) => t.id === id || t.name.toLowerCase() === name.toLowerCase())) { done.add(id); continue; }
      const tab = { id, name, singular: name.replace(/s$/i, "").toLowerCase(), fields: [], fromScan: { path: s.path } };
      w.meta.tabs = [...(w.meta.tabs || []), tab];
      w[id] = [];
      for (const [ek, e] of entries) {
        const buffs = [];
        const bk = buffsKey(e);
        for (const [k, v] of Object.entries(bk ? e[bk] : Object.fromEntries(numeric(e)))) if (typeof v === "number") buffs.push({ stat: human(k) || k, value: /mult(iplier)?$/i.test(k) && v > 0 && v < 5 ? `x${v}` : `+${v}%`, note: "" });
        w[id].push({ id: ek.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || `e${w[id].length}`, name: String(e.DisplayName || e.displayName || e.Name || e.name || ek), rarity: String(e.rarity ?? e.Rarity ?? ""), description: String(e.description || e.Description || ""), buffs, notes: `Code: ${s.path} (found by a scan)` });
      }
      done.add(id);
      made.push(name);
      const cats = w.meta.categories || (w.meta.categories = []);
      let cat = cats.find((c) => c.id === "fromgame");
      if (!cat) { cat = { id: "fromgame", name: "From the game", tabs: [] }; cats.unshift(cat); }
      if (!cat.tabs.includes(id)) cat.tabs.push(id);
    }
  }
  w.meta.scan.autoTabsDone = [...done];
  return made;
}

// Discord pings (Settings > This game): new people, suggestions, cards, approved passes, decisions.
// Free: a webhook the server owner makes in Discord. Failures are ignored (never block the app).
const discordLast = new Map();
function notifyDiscord(text, kind) {
  const cfg = world && world.meta && world.meta.config;
  const url = cfg && cfg.discordWebhook;
  if (!url) return;
  if (kind && Array.isArray(cfg.discordEvents) && cfg.discordEvents.length && !cfg.discordEvents.includes(kind)) return;
  const now = Date.now();
  if (now - (discordLast.get(text) || 0) < 30000) return; // the same ping twice in 30 s: once
  discordLast.set(text, now);
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: `**${world.meta.name}** · ${String(text).slice(0, 1800)}`, allowed_mentions: { parse: [] } }) }).catch(() => {});
}
// World map pictures the plugin sends (several parts per picture), and how one becomes a PNG + map pins.
const pendingShots = new Map();
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function pngChunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "ascii"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function pngFromRGB(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", ihdr), pngChunk("IDAT", require("zlib").deflateSync(raw, { level: 9 })), pngChunk("IEND", Buffer.alloc(0))]);
}
// The map entry for a Studio picture: pins for places / characters it can match by name (ignoring case and
// "_"), every character placed on the island it stands on, and quests on their giver's island.
// NPC models a scan found in the place: each character in the app that matches by name gets its Studio path
// (for "show in Studio") and, when a Studio map exists, the island it stands on.
function placeNpcs(w, npcs) {
  if (!Array.isArray(npcs) || !npcs.length) return;
  const flat = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const byName = new Map();
  for (const n of npcs) if (!byName.has(flat(n.name))) byName.set(flat(n.name), n);
  const map = (w.maps || []).find((m) => m.id.startsWith("studio_") && m.studio && Array.isArray(m.studio.islands));
  for (const c of w.npcs || []) {
    const hit = byName.get(flat(c.id)) || byName.get(flat(c.name));
    if (!hit) continue;
    c.studioPath = hit.path;
    c.studioPos = { x: hit.x, y: hit.y, z: hit.z };
    if (map && (!c.location || c.locationFromMap)) {
      const isl = map.studio.islands.filter((i) => hit.x >= i.minX && hit.x <= i.maxX && hit.z >= i.minZ && hit.z <= i.maxZ).sort((a, b) => (a.maxX - a.minX) * (a.maxZ - a.minZ) - (b.maxX - b.minX) * (b.maxZ - b.minZ))[0];
      if (isl && isl.location) { c.location = isl.location; c.locationFromMap = true; }
    }
  }
}
function studioMap(w, { file, placeId, placeName, bounds, pins, width, height, area }) {
  const flat = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const sx = (x) => (x - bounds.minX) / ((bounds.maxX - bounds.minX) || 1), sz = (z) => (z - bounds.minZ) / ((bounds.maxZ - bounds.minZ) || 1);
  const find = (type, name) => (w[type] || []).find((x) => flat(x.id) === flat(name) || flat(x.name) === flat(name));
  w.locations = w.locations || [];
  const islands = (pins || []).filter((p) => p.kind === "island");
  const islandLoc = new Map();
  for (const isl of islands) {
    let loc = find("locations", isl.name) || find("locations", String(isl.name).replace(/Island$/i, " Island"));
    if (!loc) { loc = { id: core.slug(String(isl.name).replace(/([a-z])([A-Z])/g, "$1 $2")), name: String(isl.name).replace(/([a-z])([A-Z])/g, "$1 $2"), region: "", description: "", notes: "Found on the Studio world map." }; w.locations.push(loc); }
    islandLoc.set(isl, loc);
  }
  const islandAt = (x, z) => islands.filter((i) => x >= i.minX && x <= i.maxX && z >= i.minZ && z <= i.maxZ).sort((a, b) => (a.maxX - a.minX) * (a.maxZ - a.minZ) - (b.maxX - b.minX) * (b.maxZ - b.minZ))[0];
  const out = [];
  let npcPlaced = 0, questsPlaced = 0, unmatched = 0;
  for (const p of pins || []) {
    const at = { x: Math.max(0, Math.min(1, sx(p.x))), y: Math.max(0, Math.min(1, sz(p.z))) };
    if (p.kind === "island") { out.push({ id: `auto_${core.slug(p.name)}`, type: "locations", ref: islandLoc.get(p).id, ...at, auto: true }); continue; }
    const n = find("npcs", p.name) || find("npcs", `${p.name}Boss`);
    if (!n) { unmatched++; continue; }
    out.push({ id: `auto_${core.slug(p.kind)}_${n.id}`, type: "npcs", ref: n.id, ...at, auto: true, path: p.path || "" });
    if (p.path && !n.studioPath) n.studioPath = p.path;
    const isl = islandAt(p.x, p.z);
    if (isl && (!n.location || n.locationFromMap)) { n.location = islandLoc.get(isl).id; n.locationFromMap = true; npcPlaced++; }
  }
  for (const q of w.quests || []) {
    const g = q.giver && (w.npcs || []).find((n) => n.id === q.giver);
    if (g && g.location && (!q.location || q.locationFromMap)) { q.location = g.location; q.locationFromMap = true; questsPlaced++; }
  }
  w.maps = w.maps || [];
  // a close-up of one island is its own map next to the whole-world one
  const id = area ? `studio_${placeId || "place"}_${core.slug(area)}` : `studio_${placeId || "place"}`;
  let m = w.maps.find((x) => x.id === id);
  if (!m) { m = { id, name: area ? `${String(area).replace(/([a-z])([A-Z])/g, "$1 $2")} close-up` : `${placeName || "Place"} (from Studio)`, image: file, pins: [] }; w.maps.push(m); }
  m.image = file;
  m.pins = [...(m.pins || []).filter((x) => !x.auto), ...out];
  m.studio = { placeId, area: area || undefined, bounds, width, height, at: Date.now(), islands: islands.map((i) => ({ name: i.name, minX: i.minX, maxX: i.maxX, minZ: i.minZ, maxZ: i.maxZ, location: islandLoc.get(i).id })) };
  return { map: id, pins: out.length, npcPlaced, questsPlaced, unmatched };
}
const pendingScans = new Map(); // "<project>:<scanId>" -> bounded parts of a big Studio scan
let pendingScanBytes = 0;
const MAX_PENDING_SCANS = 8, MAX_PENDING_SCAN_BYTES = 256 * 1024 * 1024, MAX_SCAN_BYTES = 128 * 1024 * 1024, MAX_SCAN_PARTS = 5000;
setInterval(() => {
  for (const [key, scan] of pendingScans) if (Date.now() - scan.t > 2 * 60e3) { pendingScanBytes -= scan.bytes; pendingScans.delete(key); }
}, 30e3).unref();
function openProject(id) {
  core.setCurrent(id);
  world = core.load(id);
  world.meta.lastOpened = Date.now();
  core.save(world, id);
  P = { id, dir: core.projectDir(id), hist: history.open(core.projectDir(id)) };
  watchProject();
}
const MAPS = () => path.join(P.dir, "maps");
const clients = new Map(); // id -> { res, name, color, editing, role }
let selfWrite = false;

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === "IPv4" && !a.internal) out.push(a.address);
  return out;
}

// Local = this PC, and NOT a guest arriving through the internet link (which also connects from localhost).
function isLocal(req) {
  const ip = req.socket.remoteAddress || "";
  if (req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.headers["cf-ray"]) return false;
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function roleOf(req, url) {
  if (isLocal(req)) return "host";
  const c = (req.headers["x-fate-code"] || url.searchParams.get("code") || "").toString().toUpperCase();
  const codeRole = c && c === EDIT_CODE ? "editor" : c && c === SUGGEST_CODE ? "suggester" : c && c === VIEW_CODE ? "viewer" : null;
  const token = req.headers["x-fate-guest"] || url.searchParams.get("guest") || "";
  let name = (req.headers["x-fate-name"] || url.searchParams.get("name") || "").toString();
  try { name = decodeURIComponent(name); } catch { /* not encoded */ }
  const role = guests.resolve(codeRole, token, name, appsettings.get().joinApproval, P.id);
  if (!role && !codeRole && c && !req._wrongCounted) { req._wrongCounted = true; shield.wrongCode(req); }
  for (const k of guests.takeNew()) { broadcastHost("knock", { token: k.token, name: k.name, codeRole: k.codeRole, project: k.project, game: world.meta.name }); notifyDiscord(`🚪 ${k.name} wants to join ${world.meta.name}`); }
  return role;
}
function broadcastHost(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients.values()) if (c.role === "host") c.res.write(msg);
}

function send(res, status, body, type = "application/json", extra = {}) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...extra });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients.values()) c.res.write(msg);
}

function presence() {
  const pf = profiles.all();
  return [...clients.entries()].map(([id, c]) => { const who = c.role === "host" ? "host" : c.guest; const p = pf[who] || {}; return { id, name: p.name || c.name, color: p.color || c.color, title: p.title || "", avatar: p.avatar || "", editing: c.editing, role: c.role, who }; });
}

function commit(change, hist) {
  selfWrite = true;
  core.save(world, P.id);
  setTimeout(() => (selfWrite = false), 300);
  version++;
  const entry = hist ? P.hist.record({ author: change.author, ...hist }) : null;
  const store = reqStore.getStore();
  broadcast("change", { version, history: entry ? entry.n : null, client: (store && store.client) || "", ...change });
  return entry;
}

// Someone (or Claude through mcp.js) edited world.json directly: reload and tell everyone.
let watchTimer = null, watcher = null;
function watchProject() {
  if (watcher) watcher.close();
  fs.mkdirSync(P.dir, { recursive: true });
  watcher = fs.watch(P.dir, (ev, file) => {
    if (file !== "world.json" || selfWrite) return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      try {
        world = core.load(P.id);
        P.hist.load();
        version++;
        broadcast("change", { version, kind: "reload", author: "Claude / file" });
      } catch (e) { console.error("reload failed:", e.message); }
    }, 150);
  });
}
openProject(core.currentProject());

// Runs a change on any project: the open one in memory, another one straight on its file.
function withProject(id, fn, author = "Studio") {
  if (id === P.id) {
    const before = { quests: world.quests, npcs: world.npcs, meta: world.meta };
    const snapBefore = JSON.parse(JSON.stringify(before));
    const out = fn(world);
    commit({ kind: "reload", author }, { kind: "scan", before: snapBefore, after: JSON.parse(JSON.stringify({ quests: world.quests, npcs: world.npcs, meta: world.meta })) });
    return out;
  }
  const w = core.load(id);
  const out = fn(w);
  core.save(w, id);
  return out;
}
// Combat readings are kept per place (a menu place has no combat code); the project shows the most
// complete one: damage code found beats none, then the latest.
function setCombat(w, analysis, key) {
  w.meta.combatByPlace = w.meta.combatByPlace || {};
  w.meta.combatByPlace[key] = analysis;
  const rank = (c) => (c.confidence === "high" ? 3 : c.confidence === "medium" ? 2 : c.abilities.length ? 1 : 0);
  w.meta.combat = Object.values(w.meta.combatByPlace).sort((a, b) => rank(b) - rank(a) || b.scanned - a.scanned)[0];
}
const LOCKS = ["templates", "board", "mappings", "gameSettings"];
const LOCK_LABEL = { templates: "card templates", board: "board columns", mappings: "how the game's quests are read", gameSettings: "this game's settings" };
// What a guest's copy of the world leaves out: paths on the host's PC.
function forGuest(w, role, who) {
  const meta = JSON.parse(JSON.stringify(w.meta));
  const suggestions = (w.suggestions || []).filter((x) => x.status === "open" && (role === "editor" || x.byToken === who));
  if (meta.scan) delete meta.scan.folder;
  for (const t of meta.testPlaces || []) delete t.file;
  if (meta.config) delete meta.config.discordWebhook;
  return { ...w, meta, suggestions, passes: (w.passes || []).map((ps) => (ps.applied ? { ...ps, applied: { ...ps.applied, results: undefined } } : ps)) };
}
function redactMetaForGuest(meta) {
  if (!meta || typeof meta !== "object") return meta;
  const out = JSON.parse(JSON.stringify(meta));
  if (out.scan) delete out.scan.folder;
  if (out.config) delete out.config.discordWebhook;
  for (const p of out.testPlaces || []) delete p.file;
  return out;
}
function redactHistoryForGuest(entry) {
  const out = JSON.parse(JSON.stringify(entry));
  const walk = (x) => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) { for (const v of x) walk(v); return; }
    if (x.meta && typeof x.meta === "object") x.meta = redactMetaForGuest(x.meta);
    for (const v of Object.values(x)) walk(v);
  };
  if (out.kind === "meta") {
    if (out.before) out.before = redactMetaForGuest(out.before);
    if (out.after) out.after = redactMetaForGuest(out.after);
    if (out.meta) out.meta = redactMetaForGuest(out.meta);
  }
  walk(out);
  return out;
}
// Extra backups (Settings > Data): a copy of every game in another folder, on a schedule.
const backupStateFile = path.join(core.DATA_DIR, "backup-state.json");
function runBackup(force) {
  const st = appsettings.get();
  if (!st.backupFolder) return { ok: false, error: "choose a backup folder first" };
  const every = { "1h": 3600e3, "6h": 6 * 3600e3, "24h": 24 * 3600e3 }[st.backupEvery];
  let last = 0; try { last = JSON.parse(fs.readFileSync(backupStateFile, "utf8")).last || 0; } catch {}
  if (!force && (!every || Date.now() - last < every)) return { ok: true, skipped: true };
  try {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const to = path.join(st.backupFolder, `Fatewright backup ${stamp}`);
    fs.mkdirSync(to, { recursive: true });
    fs.cpSync(core.PROJECTS_DIR, path.join(to, "projects"), { recursive: true, filter: (src) => !/[\\/]backups([\\/]|$)/.test(src) });
    fs.writeFileSync(backupStateFile, JSON.stringify({ last: Date.now(), to }));
    const old = fs.readdirSync(st.backupFolder).filter((f) => f.startsWith("Fatewright backup ")).sort();
    while (old.length > st.backupCopies) fs.rmSync(path.join(st.backupFolder, old.shift()), { recursive: true, force: true });
    return { ok: true, to };
  } catch (e) { return { ok: false, error: e.message }; }
}
setInterval(() => runBackup(false), 10 * 60e3).unref();
// A fingerprint of this copy of the app (version + the page's files): open pages reload when it changes.
const BUILD = (() => {
  const h2 = crypto.createHash("sha1").update(updater.current());
  for (const f of fs.readdirSync(PUBLIC).sort()) { const full = path.join(PUBLIC, f); if (fs.statSync(full).isFile()) h2.update(f).update(fs.readFileSync(full)); }
  return `${updater.current()}+${h2.digest("hex").slice(0, 8)}`;
})();
let pluginSeen = null; // the last time the Studio plugin talked to the app
// update checks: on start and every 12 hours (Settings > About > Updates)
async function checkUpdate() {
  const st = appsettings.get();
  if (!st.updateCheck || !st.updateRepo) return;
  const r = await updater.check(st.updateRepo);
  if (r.available) broadcastHost("update", { latest: r.latest, current: r.current });
}
setTimeout(checkUpdate, 8000).unref();
setInterval(checkUpdate, 12 * 3600e3).unref();

const projectVersion = (id) => (id === P.id ? version : Math.floor(fs.statSync(core.worldFile(id)).mtimeMs));

function readBody(req, limit = 25e6) {
  return new Promise((resolve, reject) => {
    let data = "", tooLarge = false;
    req.on("data", (c) => {
      if (tooLarge) return;
      data += c;
      if (data.length > limit) { tooLarge = true; data = ""; }
    });
    req.on("end", () => {
      if (tooLarge) { const e = new Error(`Request is too large (limit ${Math.floor(limit / 1e6)} MB).`); e.statusCode = 413; reject(e); return; }
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".luau": "text/plain", ".lua": "text/plain" };

function serveFile(res, root, rel) {
  const file = path.join(root, path.normalize(rel).replace(/^([\\/])+/, ""));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, "not found", "text/plain");
  res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

// Applies a history snapshot back (used by undo, redo and "restore this version").
function applySnapshot(entry, side, author) {
  const snap = entry[side];
  if (entry.kind === "item" || entry.kind === "delete" || entry.kind === "restore") {
    const type = entry.type;
    const current = world[type].find((x) => x.id === entry.id) || null;
    if (snap) {
      core.remove(world, type, entry.id);
      world[type].push(snap);
      return commit({ kind: "item", type, id: snap.id, author, item: snap }, { kind: "restore", type, id: snap.id, before: current, after: snap, of: entry.n });
    }
    core.remove(world, type, entry.id);
    return commit({ kind: "delete", type, id: entry.id, author }, { kind: "restore", type, id: entry.id, before: current, after: null, of: entry.n });
  }
  if (entry.kind === "scan") {
    const before = { quests: world.quests, npcs: world.npcs, meta: world.meta };
    Object.assign(world, JSON.parse(JSON.stringify(snap)));
    return commit({ kind: "reload", author }, { kind: "scan", before, after: snap, of: entry.n });
  }
  if (["board", "meta", "plans"].includes(entry.kind)) {
    const before = world[entry.kind];
    world[entry.kind] = snap;
    return commit({ kind: entry.kind, author, [entry.kind]: snap }, { kind: entry.kind, before, after: snap, of: entry.n });
  }
  throw new Error("can't restore that change");
}

const telemetryFile = () => path.join(P.dir, "telemetry.jsonl");

const server = http.createServer((req, res) => reqStore.run({ client: String(req.headers["x-fate-client"] || "").slice(0, 20) }, () => handle(req, res)));
async function handle(req, res) {
  for (const [k, v] of Object.entries(shield.HEADERS)) res.setHeader(k, v);
  const gate = shield.allow(req, isLocal(req));
  if (!gate.ok) { res.writeHead(gate.status, { "Content-Type": "application/json", "Retry-After": "30" }); return res.end(JSON.stringify({ error: gate.error })); }
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  let author = (req.headers["x-fate-name"] || "someone").toString();
  try { author = decodeURIComponent(author); } catch { /* not encoded */ }
  author = author.slice(0, 24);
  try {
    if (p.startsWith("/avatars/")) { if (!roleOf(req, url)) return send(res, 401, { error: "code needed" }); return serveFile(res, profiles.AVATARS, p.slice(9)); }
    if (p.startsWith("/covers/")) { // a project's cover picture (Home screen)
      if (!roleOf(req, url)) return send(res, 401, { error: "code needed" });
      const id = decodeURIComponent(p.slice(8));
      if (roleOf(req, url) !== "host" && id !== P.id) return send(res, 404, "no cover", "text/plain");
      const pr = core.listProjects().find((x) => x.id === id);
      if (!pr || !pr.cover) return send(res, 404, "no cover", "text/plain");
      return serveFile(res, core.projectDir(id), pr.cover);
    }
    if (p.startsWith("/uploads/")) {
      if (!roleOf(req, url)) return send(res, 401, { error: "code needed" });
      return serveFile(res, path.join(P.dir, "uploads"), p.slice(9));
    }
    if (p.startsWith("/maps/")) {
      if (!roleOf(req, url)) return send(res, 401, { error: "code needed" });
      return serveFile(res, MAPS(), p.slice(6));
    }
    if (!p.startsWith("/api/")) return serveFile(res, PUBLIC, p === "/" ? "index.html" : p);

    // Account login is available before the guest-token approval check, so an approved person
    // can recover that identity on a new device without creating a second pending guest.
    if (p === "/api/account/login" && req.method === "POST") {
      const b = await readBody(req, 4096);
      const account = guests.loginAccount(b.username, b.password);
      if (!account) return send(res, 401, { error: "That username or password is incorrect." });
      const savedRole = guests.list(P.id).people.find((g) => g.token === account.token)?.role;
      if (!savedRole || savedRole === "denied") return send(res, 403, { error: "This account has not been approved for this game." });
      return send(res, 200, { ok: true, token: account.token, name: account.name, username: account.username });
    }

    const role = roleOf(req, url);
    if (p === "/api/hello") return send(res, 200, { app: updater.current(), host: role === "host", role, ok: !!role && !["pending", "denied", "busy"].includes(role), busy: role === "busy", pending: role === "pending", denied: role === "denied", version });
    if (role === "busy") return send(res, 429, { error: "Too many people are waiting to join right now: try again in a minute." });
    if (role === "pending") return send(res, 401, { error: "waiting for the host to let you in", pending: true });
    if (role === "denied") return send(res, 403, { error: "the host didn't let you in", denied: true });
    if (!role) return send(res, 401, { error: "wrong or missing session code" });
    const canEdit = role !== "viewer" && role !== "suggester";
    const who = role === "host" ? "host" : String(req.headers["x-fate-guest"] || url.searchParams.get("guest") || "");
    const hostOnly = () => { if (role !== "host") { send(res, 403, { error: "only the host can do that" }); return true; } return false; };
    const editOnly = () => { if (!canEdit) { send(res, 403, { error: role === "suggester" ? "you can suggest changes to entries; the owner does the rest" : "you joined as a viewer" }); return true; } return false; };
    const locked = (what) => { if (role !== "host" && world.meta.locks && world.meta.locks[what]) { send(res, 403, { error: `Locked by the host (${LOCK_LABEL[what]})`, locked: what }); return true; } return false; };

    // live updates
    if (p === "/api/live") {
      if (role !== "host" && [...clients.values()].filter((c) => c.visitor === shield.visitor(req)).length >= 6) return send(res, 429, { error: "too many open windows from one place" });
      const id = crypto.randomBytes(4).toString("hex");
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      const name = (url.searchParams.get("name") || (role === "host" ? "Host" : "Guest")).slice(0, 24);
      clients.set(id, { res, name, color: url.searchParams.get("color") || "#d8b46a", editing: null, role, guest: String(url.searchParams.get("guest") || ""), visitor: shield.visitor(req) });
      // one window per person: the newest window takes over, the older ones are told and let go
      const me = clients.get(id);
      for (const [cid, c] of clients) if (cid !== id && c.role === me.role && (me.role === "host" || (me.guest && c.guest === me.guest))) {
        try { c.res.write(`event: takeover\ndata: {}\n\n`); c.res.end(); } catch {}
        clients.delete(cid);
      }
      res.write(`event: hello\ndata: ${JSON.stringify({ id, version, role, app: BUILD })}\n\n`);
      broadcast("presence", presence());
      const ping = setInterval(() => res.write(": ping\n\n"), 20000);
      req.on("close", () => { clearInterval(ping); clients.delete(id); broadcast("presence", presence()); });
      return;
    }
    if (p === "/api/presence" && req.method === "POST") {
      const b = await readBody(req);
      const c = clients.get(b.id);
      if (c) { c.editing = b.editing || null; if (b.name) c.name = String(b.name).slice(0, 24); broadcast("presence", presence()); }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/version") return send(res, 200, { version, project: P.id });
    if (p === "/api/world" && req.method === "GET") return send(res, 200, { version, role, project: P.id, world: role === "host" ? world : forGuest(world, role, who), collections: core.collectionsOf(world), outcomeKinds: core.OUTCOME_KINDS });

    // Playtest notes are collaboration reports: any signed-in role may file one; editors/host resolve them.
    if (p === "/api/playtests" && req.method === "GET") return send(res, 200, (world.playtests || []).map(({ byToken, ...report }) => role === "host" ? { ...report, byToken } : report));
    if (p === "/api/playtests" && req.method === "POST") {
      const b = await readBody(req, 8e6);
      const title = String(b.title || "").trim().slice(0, 120);
      const steps = String(b.steps || "").trim().slice(0, 5000);
      if (!title || !steps) return send(res, 400, { error: "Add a short title and steps to reproduce." });
      let screenshot = "";
      if (b.screenshotDataUrl) {
        const match = /^data:image\/(png|jpe?g|webp);base64,([a-z0-9+/=]+)$/i.exec(String(b.screenshotDataUrl));
        if (!match) return send(res, 400, { error: "Screenshot must be a PNG, JPG or WebP image." });
        const bytes = Buffer.from(match[2], "base64");
        if (bytes.length > 5 * 1024 * 1024) return send(res, 413, { error: "Screenshots must be 5 MB or smaller." });
        const ext = match[1].toLowerCase().replace("jpeg", "jpg");
        const dir = path.join(P.dir, "uploads"); fs.mkdirSync(dir, { recursive: true });
        screenshot = `playtest_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}.${ext}`;
        fs.writeFileSync(path.join(dir, screenshot), bytes);
      }
      const report = { id: `pt_${crypto.randomBytes(8).toString("hex")}`, title, steps, device: String(b.device || "Unknown device").slice(0, 160), version: updater.current(), projectVersion: String(world.meta.version || ""), screenshot, status: "open", by: author, byToken: who, created: Date.now() };
      world.playtests = world.playtests || []; world.playtests.unshift(report); world.playtests = world.playtests.slice(0, 1000);
      commit({ kind: "item", type: "playtests", item: report, author });
      return send(res, 200, { ok: true, report });
    }
    if (p === "/api/playtests/status" && req.method === "POST") {
      if (editOnly()) return;
      const b = await readBody(req, 4096);
      const report = (world.playtests || []).find((x) => x.id === b.id);
      if (!report) return send(res, 404, { error: "Playtest report not found." });
      if (!["open", "resolved"].includes(b.status)) return send(res, 400, { error: "Status must be open or resolved." });
      report.status = b.status; report.resolvedBy = b.status === "resolved" ? author : ""; report.resolvedAt = b.status === "resolved" ? Date.now() : 0;
      commit({ kind: "item", type: "playtests", item: report, author });
      return send(res, 200, { ok: true, report });
    }

    // the people who joined (host only): approve, change role, remove
    if (p === "/api/guests") { if (hostOnly()) return; return send(res, 200, { ...guests.list(P.id), game: world.meta.name, approval: appsettings.get().joinApproval, online: presence() }); }
    if (p === "/api/account/claim" && req.method === "POST") {
      if (role === "host") return send(res, 400, { error: "Host accounts are managed by this PC." });
      try { const b = await readBody(req, 4096); return send(res, 200, { ok: true, ...guests.claimAccount(who, b.username, b.password, P.id, role) }); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === "/api/guests/team" && req.method === "POST") { // a person's team and areas in this game
      if (hostOnly()) return;
      const b = await readBody(req);
      return send(res, 200, { ok: guests.setTeam(b.token, P.id, b.team, b.areas) });
    }
    if (p === "/api/guests/decide" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      if (b.role === "forget") guests.forget(b.token, P.id); else guests.decide(b.token, b.role, P.id);
      for (const [cid, c] of clients) if (c.guest && c.guest === b.token) {
        try { c.res.write(`event: role\ndata: ${JSON.stringify({ role: b.role })}\n\n`); if (b.role === "denied" || b.role === "forget") c.res.end(); } catch {}
        if (b.role === "denied" || b.role === "forget") clients.delete(cid);
      }
      broadcast("presence", presence());
      return send(res, 200, { ok: true });
    }

    // this game's rules (scan mode, AI limits) and the host's locks on them
    if (p === "/api/project/config" && req.method === "POST") {
      if (editOnly()) return;
      if (role !== "host" && locked("gameSettings")) return;
      const b = await readBody(req);
      const cfg = { ...(world.meta.config || {}) };
      if (["watch", "open", "manual"].includes(b.scanMode)) cfg.scanMode = b.scanMode;
      if ("aiCode" in b) cfg.aiCode = !!b.aiCode;
      if (["full", "names"].includes(b.aiScope)) cfg.aiScope = b.aiScope;
      if ("hostApprovesPasses" in b) { if (hostOnly()) return; cfg.hostApprovesPasses = !!b.hostApprovesPasses; }
      if ("readOnly" in b) { if (hostOnly()) return; cfg.readOnly = !!b.readOnly; } // read-only game: the story is never put into it
      if ("discordWebhook" in b) {
        if (hostOnly()) return;
        const u = String(b.discordWebhook || "").trim();
        if (u && !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u)) return send(res, 400, { error: "That isn't a Discord webhook address (Server settings > Integrations > Webhooks > Copy Webhook URL)" });
        cfg.discordWebhook = u;
      }
      if ("aiAccess" in b) { if (hostOnly()) return; if (["edit", "suggest", "read"].includes(b.aiAccess)) cfg.aiAccess = b.aiAccess; }
      if ("discordEvents" in b) { if (hostOnly()) return; cfg.discordEvents = (Array.isArray(b.discordEvents) ? b.discordEvents : []).map(String).slice(0, 10); }
      world.meta.config = cfg;
      commit({ kind: "meta", author, meta: world.meta }, { kind: "meta", before: null, after: world.meta });
      return send(res, 200, { ok: true, config: cfg });
    }
    if (p === "/api/project/locks" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      world.meta.locks = { ...(world.meta.locks || {}), ...Object.fromEntries(Object.entries(b).filter(([k]) => LOCKS.includes(k)).map(([k, v]) => [k, !!v])) };
      commit({ kind: "meta", author, meta: world.meta }, { kind: "meta", before: null, after: world.meta });
      return send(res, 200, { ok: true, locks: world.meta.locks });
    }
    if (p === "/api/app/restart" && req.method === "POST") { if (hostOnly()) return; send(res, 200, { ok: true }); setTimeout(() => updater.restart(), 300); return; }
    if (p === "/api/update") return send(res, 200, { ...updater.state(), repo: appsettings.get().updateRepo });
    if (p === "/api/update/check" && req.method === "POST") { if (hostOnly()) return; return send(res, 200, await updater.check(appsettings.get().updateRepo)); }
    if (p === "/api/update/install" && req.method === "POST") {
      if (hostOnly()) return;
      try {
        const r = await updater.install(core.DATA_DIR);
        send(res, 200, r);
        if (global.fwElectron) { if (r.restarting) broadcast("restarting", {}); return; } // the desktop app installs and restarts itself
        broadcast("restarting", { to: r.to });
        setTimeout(() => updater.restart(), 500);
        return;
      } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    }
    if (p === "/api/backup/now" && req.method === "POST") { if (hostOnly()) return; return send(res, 200, runBackup(true)); }

    // projects: one per game. Switching changes it for everyone connected.
    if (p === "/api/projects" && req.method === "GET") {
      const list = core.listProjects();
      // people who joined only ever see the game being shared (the open one)
      return send(res, 200, { current: P.id, list: role === "host" ? list : list.filter((x) => x.id === P.id).map((x) => ({ ...x, testPlaces: [] })) });
    }
    if (p === "/api/projects" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      const name = String(b.name || "").trim().slice(0, 60);
      if (!name) return send(res, 400, { error: "give the game a name" });
      const isTemplate = gametemplates.TEMPLATES.some((t) => t.id === b.template);
      const id = core.createProject(name, isTemplate ? { template: b.template } : { example: b.from === "example", copyOf: b.from && b.from !== "example" && b.from !== "blank" ? b.from : null });
      if (b.from && b.from !== "example" && b.from !== "blank") {
        const fromMaps = path.join(core.projectDir(b.from), "maps");
        if (fs.existsSync(fromMaps)) fs.cpSync(fromMaps, path.join(core.projectDir(id), "maps"), { recursive: true });
      }
      if (b.open !== false) { openProject(id); version++; broadcast("project", { id, version, author }); }
      return send(res, 200, { ok: true, id });
    }
    if (p === "/api/projects/open" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      // the open game is the shared one: switching while people are in it asks first, then lets them go
      const inGame = [...clients.values()].filter((c) => c.role !== "host");
      if (String(b.id) !== P.id && inGame.length && !b.force) return send(res, 409, { error: "people are in this game", people: inGame.map((c) => c.name), game: world.meta.name });
      if (String(b.id) !== P.id) for (const [cid, c] of clients) if (c.role !== "host") { try { c.res.write(`event: closed\ndata: ${JSON.stringify({ game: world.meta.name })}\n\n`); c.res.end(); } catch {} clients.delete(cid); }
      openProject(String(b.id));
      version++;
      broadcast("project", { id: P.id, version, author });
      return send(res, 200, { ok: true, id: P.id });
    }
    if (p === "/api/projects/templates") return send(res, 200, gametemplates.TEMPLATES);
    // rename / cover / test places / delete for any project (the Home screen)
    const editProject = (id, fn) => {
      if (id === P.id) { fn(world); commit({ kind: "meta", author, meta: world.meta }, { kind: "meta", before: null, after: world.meta }); }
      else { const w = core.load(id); fn(w); core.save(w, id); }
    };
    if (p === "/api/projects/rename" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      const name = String(b.name || "").trim().slice(0, 60);
      if (!name) return send(res, 400, { error: "give it a name" });
      editProject(String(b.id), (w) => { w.meta.name = name; });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/projects/cover" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req, 20e6);
      const id = String(b.id);
      const dir = core.projectDir(id);
      if (b.color !== undefined) { editProject(id, (w) => { w.meta.coverColor = String(b.color).slice(0, 200); w.meta.cover = ""; }); return send(res, 200, { ok: true }); }
      const mm = /^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/.exec(b.dataUrl || "");
      if (!mm) return send(res, 400, { error: "send a png, jpg, webp or gif image" });
      for (const f of fs.readdirSync(dir)) if (/^cover\./.test(f)) fs.unlinkSync(path.join(dir, f));
      const file = `cover.${mm[1] === "jpeg" ? "jpg" : mm[1]}`;
      fs.writeFileSync(path.join(dir, file), Buffer.from(mm[2], "base64"));
      editProject(id, (w) => { w.meta.cover = file; });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/projects/testplace" && req.method === "POST") { // a new Baseplate place for testing, opened in Studio
      if (hostOnly()) return;
      const b = await readBody(req);
      const id = String(b.id || P.id);
      const pr = core.listProjects().find((x) => x.id === id);
      if (!pr) return send(res, 404, { error: "no such project" });
      const r = studio.newTestPlace(path.join(core.projectDir(id), "testplaces"), b.name || `${pr.name} test`, { studioPath: appsettings.get().studioPath, note: `Fatewright test place for ${pr.name}` });
      editProject(id, (w) => { w.meta.testPlaces = [...(w.meta.testPlaces || []), { name: r.name, file: path.basename(r.file), created: Date.now() }]; });
      return send(res, 200, { ok: true, ...r, file: undefined, message: r.launched ? "Opening in Roblox Studio..." : "Made the place, but Roblox Studio wasn't found (set its path in Settings)." });
    }
    if (p === "/api/projects/testplace/open" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      const file = path.join(core.projectDir(String(b.id)), "testplaces", path.basename(String(b.file || "")));
      return send(res, 200, { ok: studio.openFile(file, appsettings.get().studioPath) });
    }
    if (p === "/api/projects/delete" && req.method === "POST") { // moves the project to data/deleted (not erased)
      if (hostOnly()) return;
      const b = await readBody(req);
      const id = String(b.id);
      if (id === P.id) return send(res, 400, { error: "open another project first" });
      const from = core.projectDir(id);
      if (!fs.existsSync(from)) return send(res, 404, { error: "no such project" });
      const to = path.join(core.DATA_DIR, "deleted", `${id}_${Date.now()}`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      return send(res, 200, { ok: true, keptIn: to });
    }
    // app settings, plugin, about
    if (p === "/api/settings") {
      if (req.method === "PUT") { if (hostOnly()) return; return send(res, 200, appsettings.set(await readBody(req))); }
      return send(res, 200, appsettings.get());
    }
    if (p === "/api/app") {
      const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
      return send(res, 200, { name: "Fatewright", version: pkg.version, role, host: role === "host", plugin: { ...plugin.state(), bundled: plugin.VERSION, seen: pluginSeen }, studio: role === "host" ? studio.find(appsettings.get().studioPath) : "",
        dataDir: role === "host" ? core.DATA_DIR : "", node: process.version, platform: process.platform });
    }
    if (p === "/api/plugin/install" && req.method === "POST") { if (hostOnly()) return; return send(res, 200, plugin.install()); }
    if (p === "/api/open-data-folder" && req.method === "POST") {
      if (hostOnly()) return;
      const cmd = process.platform === "win32" ? "explorer" : process.platform === "darwin" ? "open" : "xdg-open";
      require("child_process").spawn(cmd, [core.DATA_DIR], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
      return send(res, 200, { ok: true });
    }
    if (p === "/api/projects/archive" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      const id = String(b.id);
      if (id === P.id) { world.meta.archived = !!b.archived; commit({ kind: "meta", author, meta: world.meta }); }
      else { const w = core.load(id); w.meta.archived = !!b.archived; core.save(w, id); }
      return send(res, 200, { ok: true });
    }

    // game scans (the app side: scanning a folder, choosing what counts as quests, the AI fallback)
    if (p === "/api/scan" && req.method === "GET") {
      const input = withoutSkipped(world, lastScanInput.get(P.id));
      const st = world.meta.scan || {};
      return send(res, 200, { last: st.last || null, result: st.lastResult || null, folder: st.folder || "", autoAdd: !!st.autoAdd,
        pending: (st.pending || []).map((x) => ({ key: x.key, name: x.name, place: x.place, path: x.rec.path, line: x.rec.line, steps: x.rec.objectives.length, giver: x.rec.giver })), containers: input ? scan.preview(world, input) : null,
        unread: input ? scan.unreadQuestScripts(input, scan.preview(world, input)).map((x) => x.path) : [] });
    }
    if (p === "/api/scan/source" && req.method === "GET") { // one scanned script's text (host only: tools that read quests out of code)
      if (hostOnly()) return;
      const input = lastScanInput.get(P.id);
      if (!input) return send(res, 400, { error: "scan the game first" });
      const want = String(url.searchParams.get("path") || ""); // (unfiltered: a skipped script can still be read)
      const s = input.scripts.find((x) => x.path === want);
      if (!s) return send(res, 404, { error: "no scanned script at that path", paths: want ? [] : input.scripts.map((x) => x.path) });
      return send(res, 200, s.source, "text/plain");
    }
    if (p === "/api/scan/folder" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      const dir = String(b.dir || "").trim();
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return send(res, 400, { error: "that folder doesn't exist" });
      const raw = scan.readFolder(dir);
      lastScanInput.set(P.id, raw);
      const input = withoutSkipped(world, raw);
      const diff = withProject(P.id, (w) => { const d = scan.apply(w, input, { author }); w.meta.scan.folder = dir; setCombat(w, { ...combat.analyse(input), origin: "folder" }, "folder"); d.autoTabs = autoTabs(w, input); return d; }, author);
      return send(res, 200, { ok: true, scripts: input.scripts.length, diff });
    }
    if (p === "/api/ai/connect" && req.method === "GET") { // how to plug an AI app into Fatewright (host only: paths on this PC)
      if (hostOnly()) return;
      const mcp = path.join(__dirname, "mcp.js"), skill = path.join(__dirname, "skill", "fatewright");
      const desktop = { mcpServers: { fatewright: { command: process.execPath, args: [mcp] } } };
      return send(res, 200, { node: process.execPath, mcp, skill, skillExists: fs.existsSync(skill), desktopConfig: JSON.stringify(desktop, null, 2), claudeCode: `claude mcp add fatewright --scope user -- "${process.execPath}" "${mcp}"`, access: (world.meta.config && world.meta.config.aiAccess) || "edit" });
    }
    if (p === "/api/ai/connect/open-skill" && req.method === "POST") {
      if (hostOnly()) return;
      const dir = path.join(__dirname, "skill");
      require("child_process").spawn(process.platform === "win32" ? "explorer" : process.platform === "darwin" ? "open" : "xdg-open", [dir], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
      return send(res, 200, { ok: true });
    }
    if (p === "/api/backup/check" && req.method === "GET") { // can the newest extra backup really be read?
      if (hostOnly()) return;
      const st = appsettings.get();
      if (!st.backupFolder || !fs.existsSync(st.backupFolder)) return send(res, 200, { ok: false, error: "No backup folder set (Settings > Data)" });
      const all = fs.readdirSync(st.backupFolder).filter((f) => f.startsWith("Fatewright backup ")).sort();
      if (!all.length) return send(res, 200, { ok: false, error: "No backup made yet" });
      const newest = path.join(st.backupFolder, all[all.length - 1], "projects");
      const games = [];
      for (const id of fs.existsSync(newest) ? fs.readdirSync(newest) : []) {
        const f = path.join(newest, id, "world.json");
        try { const w = JSON.parse(fs.readFileSync(f, "utf8")); games.push({ id, name: w.meta && w.meta.name, ok: true, quests: (w.quests || []).length, items: (w.items || []).length }); } catch (e) { games.push({ id, ok: false, error: e.message }); }
      }
      return send(res, 200, { ok: games.length > 0 && games.every((g) => g.ok), backup: all[all.length - 1], copies: all.length, games });
    }
    const thumb = /^\/api\/thumb\/(\d{3,20})$/.exec(p);
    if (thumb && req.method === "GET") { // a Roblox asset's picture (free public API), kept on this PC
      const dir = path.join(core.DATA_DIR, "thumbs"), file = path.join(dir, `${thumb[1]}.png`);
      if (fs.existsSync(file)) return serveFile(res, dir, `${thumb[1]}.png`);
      try {
        const meta = await (await fetch(`https://thumbnails.roblox.com/v1/assets?assetIds=${thumb[1]}&size=150x150&format=Png&isCircular=false`)).json();
        const url = meta && meta.data && meta.data[0] && meta.data[0].state === "Completed" ? meta.data[0].imageUrl : null;
        if (!url) return send(res, 404, { error: "no picture for that asset" });
        const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
        fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, buf);
        return serveFile(res, dir, `${thumb[1]}.png`);
      } catch (e) { return send(res, 502, { error: "couldn't reach Roblox for the picture" }); }
    }
    if (p === "/api/checks/paidrandom" && req.method === "GET") { // Roblox rule: odds shown + PolicyService for paid random items
      const input = withoutSkipped(world, lastScanInput.get(P.id));
      if (!input) return send(res, 400, { error: "scan the game first" });
      const policy = [];
      for (const s of input.scripts) {
        s.source.split(/\r?\n/).forEach((l, i) => { if (policy.length < 40 && /PolicyService|ArePaidRandomItemsRestricted|GetPolicyInfoForPlayerAsync/.test(l)) policy.push({ path: s.path, line: i + 1, text: l.trim().slice(0, 120) }); });
      }
      const names = new Set([...(world.products || []).map((x) => x.name), ...(world.items || []).filter((x) => /Product\b/.test(x.name)).map((x) => x.name)]);
      const random = [...names].filter((n) => /crate|reroll|chest|box|capsule|spin|egg|gacha|roll|pack/i.test(n));
      const ui = input.scripts.filter((s) => /^(StarterGui|StarterPlayer|ReplicatedStorage|ReplicatedFirst)/.test(s.path));
      const items = random.slice(0, 200).map((name) => {
        const core = name.replace(/\s*Product$/i, "").replace(/^\d+\s*/, "");
        let odds = null;
        for (const s of ui) {
          const L = s.source.split(/\r?\n/);
          for (let i = 0; i < L.length && !odds; i++) if (L[i].includes(core) && /\d+(\.\d+)?\s*%|chance|odds|probability/i.test(L.slice(Math.max(0, i - 3), i + 4).join(" "))) odds = { path: s.path, line: i + 1 };
          if (odds) break;
        }
        return { name, odds };
      });
      return send(res, 200, { policy, items });
    }
    if (p === "/api/combat/reread" && req.method === "POST") { // read the damage code again from the stored scan (after a reader update; nothing is asked of Studio)
      if (editOnly()) return;
      const input = withoutSkipped(world, lastScanInput.get(P.id));
      if (!input) return send(res, 400, { error: "no stored scan yet: scan the game from Studio first" });
      const place = ((world.meta.places || [])[0] || {}).placeId || "";
      const r = combat.analyse(input);
      withProject(P.id, (w) => { setCombat(w, { ...r, origin: "reread", place }, place ? `place:${place}` : "folder"); }, author);
      return send(res, 200, { ok: true, scripts: input.scripts.length, abilities: (r.abilities || []).length });
    }
    if (p === "/api/scan/request" && req.method === "POST") { // "scan now": the plugin picks it up on its next check-in
      if (editOnly()) return;
      const b = await readBody(req);
      const key = String(b.placeId || "any");
      if (!pluginCommands.has(key)) pluginCommands.set(key, []);
      pluginCommands.get(key).push({ kind: "scan", full: !!b.full });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/scan/health" && req.method === "GET") {
      const now = Date.now();
      return send(res, 200, { plugins: [...pluginHealth.entries()].map(([id, x]) => ({ id: id.slice(0, 8), ...x, online: now - x.at < 15000 })).sort((a, b) => b.at - a.at), stored: lastScanInput.has(P.id), skip: skipList(world), defaultSkip: DEFAULT_SKIP });
    }
    if (p === "/api/scan/settings" && req.method === "POST") {
      if (editOnly()) return;
      if (locked("mappings")) return;
      const b = await readBody(req);
      withProject(P.id, (w) => { w.meta.scan = w.meta.scan || { mappings: {} }; if ("autoAdd" in b) w.meta.scan.autoAdd = !!b.autoAdd; if (Array.isArray(b.skip)) w.meta.scan.skip = b.skip.map(String).map((x) => x.trim()).filter(Boolean).slice(0, 100); }, author);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/scan/add" && req.method === "POST") { // add quests from the "found in the game" list
      if (editOnly()) return;
      const b = await readBody(req);
      const pend = (world.meta.scan && world.meta.scan.pending) || [];
      const keys = new Set(b.all ? pend.map((x) => x.key) : (b.keys || []));
      const diff = withProject(P.id, (w) => scan.apply(w, null, { add: keys, pendingOnly: true, author }), author);
      return send(res, 200, { ok: true, added: diff.added.length });
    }
    if (p === "/api/scan/mapping" && req.method === "POST") {
      if (editOnly()) return;
      if (locked("mappings")) return;
      const b = await readBody(req);
      const input = withoutSkipped(world, lastScanInput.get(P.id));
      const diff = withProject(P.id, (w) => {
        w.meta.scan = w.meta.scan || { mappings: {} };
        w.meta.scan.mappings = w.meta.scan.mappings || {};
        const m = w.meta.scan.mappings[b.key] || {};
        if ("accept" in b) { m.accept = !!b.accept; if (m.accept) m.ignore = false; }
        if ("ignore" in b) { m.ignore = !!b.ignore; if (m.ignore) m.accept = false; }
        if (b.fields) m.fields = { ...(m.fields || {}), ...b.fields };
        w.meta.scan.mappings[b.key] = m;
        return input ? scan.apply(w, input, { author, place: input.place || null }) : null;
      }, author);
      return send(res, 200, { ok: true, diff });
    }
    if (p === "/api/scan/ai" && req.method === "POST") {
      if (editOnly()) return;
      if (world.meta.config && world.meta.config.aiCode === false) return send(res, 403, { error: "This game doesn't let the AI read its code (Settings > This game)" });
      const input = withoutSkipped(world, lastScanInput.get(P.id));
      if (!input) return send(res, 400, { error: "scan the game first" });
      const scripts = scan.unreadQuestScripts(input, scan.preview(world, input));
      if (!scripts.length) return send(res, 200, { ok: true, found: 0 });
      let r;
      try { r = await ai.action(world, "scanquests", { scripts }); } catch (e) { return send(res, 200, { error: e.message }); }
      const byPath = {};
      for (const q of r.quests || []) { const k = `ai:${q.path || "game"}`; (byPath[k] = byPath[k] || { path: q.path || "", quests: [] }).quests.push(q); }
      const diff = withProject(P.id, (w) => { w.meta.scan = w.meta.scan || { mappings: {} }; w.meta.scan.ai = { ...(w.meta.scan.ai || {}), ...byPath }; return scan.apply(w, input, { author: `${author} (AI)`, place: input.place || null }); }, author);
      return send(res, 200, { ok: true, found: (r.quests || []).length, diff });
    }
    if (p === "/api/roblox/show" && req.method === "POST") { // select it in Studio and look at it
      const b = await readBody(req);
      const key = String(b.placeId || "any");
      if (!pluginCommands.has(key)) pluginCommands.set(key, []);
      pluginCommands.get(key).push({ kind: "show", path: String(b.path || "") });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/roblox/open" && req.method === "POST") { // "open this script in Studio": the plugin picks it up
      const b = await readBody(req);
      const key = String(b.placeId || "any");
      if (!pluginCommands.has(key)) pluginCommands.set(key, []);
      pluginCommands.get(key).push({ kind: "open", path: String(b.path || ""), line: Number(b.line) || 1 });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/roblox/plugin") return send(res, 200, plugin.state());
    // Rebalance -> the game: preview, put the numbers in, undo
    if (p === "/api/design/plan") {
      const pass = world.passes.find((x) => x.id === url.searchParams.get("pass"));
      if (!pass) return send(res, 404, { error: "no such pass" });
      const c = world.meta.combat || {};
      return send(res, 200, { edits: writeback.plan(world, pass), allowed: !!world.meta.allowCodeEdits, origin: c.origin || "", place: c.place || "", applied: pass.applied || null });
    }
    if (p === "/api/design/allow" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      world.meta.allowCodeEdits = !!b.allow;
      commit({ kind: "meta", author, meta: world.meta }, { kind: "meta", before: null, after: world.meta });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/design/apply" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      const pass = world.passes.find((x) => x.id === b.pass);
      if (!pass) return send(res, 404, { error: "no such pass" });
      if (!world.meta.allowCodeEdits) return send(res, 403, { error: "This project doesn't allow Fatewright to change the game's code (turn it on first)." });
      if (pass.status !== "approved") return send(res, 400, { error: "approve the pass first" });
      const edits = b.undo ? writeback.reverse((pass.applied && pass.applied.results || []).filter((x) => x.done)) : writeback.plan(world, pass).filter((x) => x.ok);
      if (!edits.length) return send(res, 400, { error: b.undo ? "nothing to undo" : "no numbers can be put in (see the reasons)" });
      const c = world.meta.combat || {};
      if (c.origin === "folder") {
        const folder = world.meta.scan && world.meta.scan.folder;
        if (!folder) return send(res, 400, { error: "the folder of this game isn't known: scan it again" });
        const byPath = {};
        for (const e of edits) (byPath[e.path] = byPath[e.path] || []).push(e);
        const results = [];
        const backupDir = path.join(P.dir, "writeback", `${pass.id}_${Date.now()}`);
        for (const [rel, list] of Object.entries(byPath)) {
          const file = path.resolve(folder, rel);
          if (!file.startsWith(path.resolve(folder)) || !fs.existsSync(file)) { results.push(...list.map((e) => ({ ...e, done: false, reason: "file not found" }))); continue; }
          const before = fs.readFileSync(file, "utf8");
          const r = writeback.rewrite(before, list);
          if (r.results.some((x) => x.done)) {
            fs.mkdirSync(path.dirname(path.join(backupDir, rel)), { recursive: true });
            fs.writeFileSync(path.join(backupDir, rel), before);
            fs.writeFileSync(file, r.source);
          }
          results.push(...r.results);
        }
        pass.applied = b.undo ? null : { at: Date.now(), by: author, origin: "folder", results };
        if (b.undo) pass.undone = { at: Date.now(), by: author, results };
        commit({ kind: "item", type: "passes", id: pass.id, author, item: pass }, { kind: "item", type: "passes", id: pass.id, before: null, after: pass });
        return send(res, 200, { ok: true, done: results.filter((x) => x.done).length, results });
      }
      // a Studio place: the plugin does it (Ctrl+Z in Studio undoes it too)
      const key = String(c.place || "any");
      if (!pluginCommands.has(key)) pluginCommands.set(key, []);
      pluginCommands.get(key).push({ kind: "rewrite", pass: pass.id, undo: !!b.undo, edits });
      return send(res, 200, { ok: true, queued: true, place: key });
    }
    if (p === "/api/roblox/rewrite" && req.method === "POST") { // the plugin sends a script's current source
      const b = await readBody(req, 20e6);
      return send(res, 200, writeback.rewrite(String(b.source || ""), Array.isArray(b.edits) ? b.edits : []));
    }
    if (p === "/api/roblox/applied" && req.method === "POST") { // the plugin reports what it changed
      const b = await readBody(req, 5e6);
      const pass = world.passes.find((x) => x.id === b.pass);
      if (pass) {
        const results = Array.isArray(b.results) ? b.results : [];
        if (b.undo) { pass.applied = null; pass.undone = { at: Date.now(), by: "Studio", results }; }
        else pass.applied = { at: Date.now(), by: "Studio", origin: "plugin", results };
        commit({ kind: "item", type: "passes", id: pass.id, author: "Studio", item: pass }, { kind: "item", type: "passes", id: pass.id, before: null, after: pass });
        broadcast("applied", { pass: pass.id, undo: !!b.undo, done: results.filter((x) => x.done).length, failed: results.filter((x) => !x.done).length });
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/design/calc" && req.method === "POST") { // damage for one setup, with the math shown
      const b = await readBody(req);
      const c = world.meta.combat;
      if (!c || !c.pipelines.length) return send(res, 400, { error: "scan the game first (Game quests) so the app knows how its damage works" });
      const pipe = c.pipelines[Number(b.pipeline) || 0] || c.pipelines[0];
      return send(res, 200, { results: pipe.branches.map((br) => ({ label: br.label, formula: br.formula, ...combat.evaluate(br, b.setup || {}, c) })) });
    }
    if (p === "/api/open-file" && req.method === "POST") { // folder-scanned quests: open the file in VS Code on this PC
      if (hostOnly()) return;
      const b = await readBody(req);
      const file = String(b.file || "");
      if (!/\.luau?$/i.test(file) || !fs.existsSync(file)) return send(res, 404, { error: "that file isn't there any more" });
      if (/["&|<>^%!`$]/.test(file)) return send(res, 400, { error: "can't open a file with that name" });
      const exe = [path.join(process.env.LOCALAPPDATA || "", "Programs", "Microsoft VS Code", "Code.exe"), "C:\\Program Files\\Microsoft VS Code\\Code.exe"].find((x) => fs.existsSync(x));
      const target = `${file}:${Number(b.line) || 1}`;
      const child = exe ? require("child_process").spawn(exe, ["-g", target], { detached: true, stdio: "ignore" })
        : require("child_process").spawn(`code -g "${target}"`, { shell: true, detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
      return send(res, 200, { ok: true });
    }

    // sharing
    if (p === "/api/share") {
      if (hostOnly()) return;
      return send(res, 200, { code: EDIT_CODE, viewCode: VIEW_CODE, suggestCode: SUGGEST_CODE, port: PORT, addresses: HOST === "127.0.0.1" ? [] : lanAddresses().map((a) => `http://${a}:${PORT}`), online: online.state, networkMode: HOST === "127.0.0.1" ? "online" : "both", shield: shield.stats() });
    }
    if (p === "/api/online") { if (hostOnly()) return; return send(res, 200, online.state); }
    if (p === "/api/online/start" && req.method === "POST") { if (hostOnly()) return; online.start(PORT); return send(res, 200, online.state); }
    if (p === "/api/online/stop" && req.method === "POST") { if (hostOnly()) return; return send(res, 200, online.stop()); }

    // profiles: everyone's name, colour, role in the team, picture
    if (p === "/api/profile" && req.method === "POST") {
      if (!who) return send(res, 400, { error: "no guest id" });
      const pr = profiles.set(who, await readBody(req, 2e6));
      broadcast("presence", presence());
      return send(res, 200, { ok: true, profile: pr });
    }
    if (p === "/api/profiles") return send(res, 200, profiles.all());

    // suggestions: someone with the "look + suggest" code changes an entry -> it waits for the owner
    // team areas: which part of the game a collection belongs to
    const AREA = { quests: "story", events: "story", dialogues: "story", lore: "story", variables: "story", notes: "story", plans: "story", npcs: "world", factions: "world", locations: "world", races: "world", items: "world", maps: "world", cards: "design", templates: "design", decisions: "design", passes: "balance", abilities: "balance", loadouts: "balance", targets: "balance", snapshots: "balance" };
    const areaOf = (type) => AREA[type] || ((world.meta.tabs || []).some((t) => t.id === type) ? "world" : "design");
    let effRole = role;
    const actorTeam = role === "editor" && who ? guests.teamOf(who, P.id) : null;
    if (req.headers["x-fate-ai"] && role === "host") {
      const acc = (world.meta.config && world.meta.config.aiAccess) || "edit";
      if (acc === "read" && req.method !== "GET" && /^\/api\/(item|items|meta|board|plans|scan|design)\b/.test(p)) return send(res, 403, { error: "In this game the AI may only read (Team > Connect your AI)" });
      if (acc === "suggest" && /^\/api\/item\//.test(p) && !/^\/api\/item\/comments/.test(p)) effRole = "suggester"; // its changes wait for the owner
    }
    if (role === "editor" && who) {
      const im = /^\/api\/item\/([a-z]+)/.exec(p);
      if (actorTeam && actorTeam.areas.length && im && im[1] !== "comments" && !actorTeam.areas.includes(areaOf(im[1]))) effRole = "suggester"; // outside their areas: it waits for the owner
    }
    if (effRole === "suggester") {
      const sm = /^\/api\/item\/([a-z]+)(?:\/(.+))?$/.exec(p);
      if (sm && sm[1] === "comments" && req.method === "PUT") {
        const b = await readBody(req);
        if (!b.id || !b.target) return send(res, 400, { error: "a comment needs an id and target" });
        if ((world.comments || []).some((x) => x.id === b.id)) return send(res, 403, { error: "suggesters can add comments but can't edit or resolve existing comments" });
        const item = core.upsert(world, "comments", { ...b, author, resolved: false });
        const entry = commit({ kind: "item", type: "comments", id: item.id, author, item }, { kind: "item", type: "comments", id: item.id, before: null, after: item });
        return send(res, 200, { ok: true, item, version, history: entry.n });
      }
      else if (sm && (req.method === "PUT" || req.method === "DELETE")) {
        const type = sm[1];
        if (!core.collectionsOf(world)[type]) return send(res, 400, { error: `unknown collection ${type}` });
        const b = req.method === "PUT" ? await readBody(req) : null;
        const itemId = req.method === "PUT" ? (b.__oldId || b.id) : decodeURIComponent(sm[2] || "");
        const before = world[type].find((x) => x.id === itemId) || null;
        const base = b && b.__base ? b.__base : before;
        if (b) { delete b.__base; }
        // one open suggestion per person per entry: a new edit replaces it
        world.suggestions = (world.suggestions || []).filter((x) => !(x.byToken === who && x.type === type && x.itemId === itemId && x.status === "open"));
        const sug = { id: `sug_${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`, status: "open", by: author, byToken: who, at: Date.now(), type, itemId, action: req.method === "PUT" ? "put" : "delete", item: b, base, before };
        world.suggestions.push(sug);
        notifyDiscord(`💡 ${author} suggested a change to ${type} “${(b && (b.name || b.title)) || itemId}”`);
        commit({ kind: "suggestion", author, suggestion: { id: sug.id, type, itemId, by: author } });
        broadcastHost("suggestion", { id: sug.id, by: author, type, itemId, name: (b && (b.name || b.title)) || (before && (before.name || before.title)) || itemId, action: sug.action });
        return send(res, 200, { ok: true, suggested: true, item: b || before, suggestion: sug.id, version });
      }
      else if (req.method !== "GET" && !["/api/presence", "/api/suggestions/withdraw", "/api/profile", "/api/simulate", "/api/compare", "/api/explore", "/api/random", "/api/check", "/api/design/calc"].includes(p)) {
        return send(res, 403, { error: "you can suggest changes to entries (quests, cards, characters...); the owner does the rest" });
      }
    }
    if (p === "/api/suggestions") {
      const list = (world.suggestions || []).filter((x) => x.status === "open");
      return send(res, 200, role === "host" || role === "editor" ? list : list.filter((x) => x.byToken === who));
    }
    if (p === "/api/suggestions/withdraw" && req.method === "POST") {
      const b = await readBody(req);
      const sg = (world.suggestions || []).find((x) => x.id === b.id && x.status === "open");
      if (!sg || (sg.byToken !== who && role !== "host")) return send(res, 404, { error: "no such suggestion" });
      sg.status = "withdrawn";
      commit({ kind: "suggestion", author, suggestion: { id: sg.id } });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/suggestions/decide" && req.method === "POST") { // the owner approves (merged into the current entry) or turns it down
      if (hostOnly()) return;
      const b = await readBody(req);
      const sg = (world.suggestions || []).find((x) => x.id === b.id && x.status === "open");
      if (!sg) return send(res, 404, { error: "no such suggestion" });
      sg.status = b.approve ? "approved" : "rejected";
      sg.decidedAt = Date.now(); sg.decidedBy = author; sg.reason = String(b.reason || "").slice(0, 200);
      if (b.approve) {
        const type = sg.type;
        const current = world[type].find((x) => x.id === sg.itemId) || null;
        const by = `${sg.by} (approved by ${author})`;
        if (sg.action === "delete") {
          core.remove(world, type, sg.itemId);
          commit({ kind: "delete", type, id: sg.itemId, author: by }, { kind: "delete", type, id: sg.itemId, before: current, after: null });
        } else {
          const item = { ...sg.item }; const oldId = item.__oldId; delete item.__oldId;
          if (oldId && oldId !== item.id) core.remove(world, type, oldId);
          const merged = current && sg.base ? core.merge(current, item, sg.base) : item;
          core.remove(world, type, merged.id);
          const saved = core.upsert(world, type, merged);
          commit({ kind: "item", type, id: saved.id, oldId, author: by, item: saved }, { kind: "item", type, id: saved.id, before: current, after: saved });
        }
      } else commit({ kind: "suggestion", author, suggestion: { id: sg.id } });
      for (const c of clients.values()) if (c.guest && c.guest === sg.byToken) c.res.write(`event: decided\ndata: ${JSON.stringify({ id: sg.id, approve: !!b.approve, name: (sg.item && (sg.item.name || sg.item.title)) || sg.itemId, reason: sg.reason })}\n\n`);
      return send(res, 200, { ok: true });
    }

    // bulk: POST /api/items/bulk { type, items: [...], deletes: [ids] } -> one save and one undo step
    if (p === "/api/items/bulk" && req.method === "POST") {
      if (editOnly()) return;
      if (effRole === "suggester") return send(res, 403, { error: "bulk changes need edit access" });
      const b = await readBody(req, 60e6);
      const type = String(b.type || "");
      if (!core.collectionsOf(world)[type]) return send(res, 400, { error: `unknown collection ${type}` });
      if (type === "templates" && locked("templates")) return;
      const before = JSON.parse(JSON.stringify(world[type] || []));
      let n = 0, d = 0;
      for (const id of Array.isArray(b.deletes) ? b.deletes : []) if (core.remove(world, type, String(id))) d++;
      for (const it of Array.isArray(b.items) ? b.items : []) { if (it && typeof it === "object") { core.upsert(world, type, it); n++; } }
      commit({ kind: "reload", author }, { kind: "scan", before: { [type]: before }, after: { [type]: JSON.parse(JSON.stringify(world[type])) } });
      return send(res, 200, { ok: true, saved: n, deleted: d, version });
    }
    // items: PUT /api/item/<type> (body = item, optional __oldId, __base)   DELETE /api/item/<type>/<id>
    const m = /^\/api\/item\/([a-z]+)(?:\/(.+))?$/.exec(p);
    if (m) {
      if (editOnly()) return;
      const type = m[1];
      if (type === "templates" && locked("templates")) return;
      if (!core.collectionsOf(world)[type]) return send(res, 400, { error: `unknown collection ${type}` });
      if (req.method === "PUT") {
        const b = await readBody(req);
        const oldId = b.__oldId, base = b.__base;
        delete b.__oldId; delete b.__base;
        const before = world[type].find((x) => x.id === (oldId || b.id)) || null;
        if (type === "passes" && role !== "host" && world.meta.config && world.meta.config.hostApprovesPasses && b.status === "approved" && (!before || before.status !== "approved")) return send(res, 403, { error: "Only the host approves rebalance passes in this game", locked: "passes" });
        if (oldId && oldId !== b.id) core.remove(world, type, oldId);
        const merged = before && base ? core.merge(before, b, base) : b;
        core.remove(world, type, merged.id || b.id);
        const item = core.upsert(world, type, merged);
        const entry = commit({ kind: "item", type, id: item.id, oldId, author, item }, { kind: "item", type, id: item.id, before, after: item });
        if (type === "cards" && !before) notifyDiscord(`🃏 New card by ${author}: “${item.title || "(untitled)"}”`, "cards");
        if (type === "passes" && item.status === "approved" && (!before || before.status !== "approved")) notifyDiscord(`⚖️ Rebalance pass approved: “${item.name}” (${Object.keys(item.changes || {}).length} changes)`, "passes");
        if (type === "decisions" && item.status === "decided" && (!before || before.status !== "decided")) notifyDiscord(`📌 Decision: ${item.title}${item.decision ? ` — ${String(item.decision).slice(0, 200)}` : ""}`, "decisions");
        return send(res, 200, { ok: true, item, version, history: entry.n });
      }
      if (req.method === "DELETE" && m[2]) {
        const id = decodeURIComponent(m[2]);
        const before = world[type].find((x) => x.id === id) || null;
        const ok = core.remove(world, type, id);
        const entry = commit({ kind: "delete", type, id, author }, { kind: "delete", type, id, before, after: null });
        return send(res, 200, { ok, version, history: entry.n });
      }
    }
    for (const kind of ["board", "meta", "plans"]) {
      if (p === `/api/${kind}` && req.method === "PUT") {
        if (editOnly()) return;
        if (actorTeam && actorTeam.areas.length) {
          const area = kind === "board" ? "design" : kind === "plans" ? "story" : null;
          if (area && !actorTeam.areas.includes(area)) return send(res, 403, { error: `your team can only edit ${actorTeam.areas.join(", ")}` });
        }
        const b = await readBody(req);
        if (kind === "meta" && actorTeam && actorTeam.areas.length) {
          const metaArea = { design: "design", tabs: "world", categories: "world", itemKinds: "world", calcRules: "balance", places: "game", gameId: "game", name: "game", profile: "game" };
          const outside = Object.keys(b).find((k) => !metaArea[k] || !actorTeam.areas.includes(metaArea[k]));
          if (outside) return send(res, 403, { error: `your team can't change this game setting (${outside})` });
        }
        if (kind === "meta" && role !== "host") {
          for (const k of ["locks", "config", "allowCodeEdits", "scan", "combat", "combatByPlace", "testPlaces"]) delete b[k]; // host-only parts of the game's settings
          if (b.design && locked("board")) return;
          if (("places" in b || "gameId" in b || "name" in b || "profile" in b || "tabs" in b) && locked("gameSettings")) return;
        }
        const before = world[kind];
        world[kind] = kind === "board" ? { cards: b.cards || [], links: b.links || [] } : kind === "plans" ? (Array.isArray(b.plans) ? b.plans : []) : { ...world.meta, ...b };
        if (kind === "meta") for (const t of core.customTabs(world)) if (!Array.isArray(world[t.id])) world[t.id] = []; // a new tab starts empty
        const entry = commit({ kind, author, [kind]: world[kind] }, { kind, before, after: world[kind] });
        return send(res, 200, { ok: true, version, history: entry.n });
      }
    }

    // history / undo / restore
    if (p === "/api/history" && req.method === "GET") {
      const entries = P.hist.list({ type: url.searchParams.get("type"), id: url.searchParams.get("id"), limit: Number(url.searchParams.get("limit")) || 200 });
      return send(res, 200, role === "host" ? entries : entries.map(redactHistoryForGuest));
    }
    if (p === "/api/restore" && req.method === "POST") {
      if (editOnly()) return;
      const b = await readBody(req);
      const entry = P.hist.get(b.n);
      if (!entry) return send(res, 404, { error: "no such change" });
      if (role !== "host") {
        if (["meta", "scan"].includes(entry.kind)) return send(res, 403, { error: "only the host can restore game settings or scan results" });
        const restoreType = entry.type || (entry.kind === "board" ? "cards" : entry.kind === "plans" ? "plans" : "");
        if (restoreType === "templates" && locked("templates")) return;
        if (entry.kind === "board" && locked("board")) return;
        if (restoreType === "passes" && world.meta.config && world.meta.config.hostApprovesPasses) return send(res, 403, { error: "only the host can restore rebalance passes in this game" });
        const team = who && guests.teamOf(who, P.id);
        if (team && team.areas.length && restoreType && !team.areas.includes(areaOf(restoreType)))
          return send(res, 403, { error: `your team can only restore changes in ${team.areas.join(", ")}` });
      }
      const done = applySnapshot(entry, b.side === "after" ? "after" : "before", author);
      return send(res, 200, { ok: true, history: done.n });
    }

    // testing
    if (p === "/api/simulate" && req.method === "POST") return send(res, 200, core.compare(world, await readBody(req)));
    if (p === "/api/compare" && req.method === "POST") { const b = await readBody(req); return send(res, 200, core.comparePlans(world, b.a, b.b)); }
    if (p === "/api/explore" && req.method === "POST") return send(res, 200, core.explore(world, await readBody(req)));
    if (p === "/api/random" && req.method === "POST") return send(res, 200, core.randomPlayers(world, await readBody(req)));
    if (p === "/api/check" && req.method === "POST") { const b = await readBody(req); return send(res, 200, core.checkAt(world, b.plan || {}, b.conditions || [])); }
    if (p === "/api/validate") return send(res, 200, core.validate(world));
    if (p === "/api/graph") return send(res, 200, core.graph(world));
    if (p === "/api/condition") {
      try { return send(res, 200, { ok: true, refs: core.refsOf(core.parseCondition(url.searchParams.get("src") || "")) }); }
      catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    }

    // uploads: images and short videos for cards (concept art, model refs, skill clips)
    if (p === "/api/uploads" && req.method === "POST") {
      if (editOnly()) return;
      const b = await readBody(req, 120e6);
      const mm = /^data:(image\/(png|jpe?g|webp|gif)|video\/(mp4|webm|quicktime));base64,(.+)$/.exec(b.dataUrl || "");
      if (!mm) return send(res, 400, { error: "send an image (png, jpg, webp, gif) or a video (mp4, webm, mov)" });
      const fileBytes = Buffer.byteLength(mm[4], "base64");
      if (fileBytes > 80 * 1024 * 1024) return send(res, 413, { error: "Files must be 80 MB or smaller." });
      const ext = mm[2] ? (mm[2] === "jpeg" ? "jpg" : mm[2]) : mm[3] === "quicktime" ? "mov" : mm[3];
      const dir = path.join(P.dir, "uploads");
      fs.mkdirSync(dir, { recursive: true });
      const file = `${core.slug(String(b.name || "file").replace(/\.\w+$/, ""))}_${Date.now().toString(36)}.${ext}`;
      fs.writeFileSync(path.join(dir, file), Buffer.from(mm[4], "base64"));
      return send(res, 200, { ok: true, file, kind: mm[2] ? "image" : "video" });
    }
    // maps
    if (p === "/api/maps/image" && req.method === "POST") {
      if (editOnly()) return;
      const b = await readBody(req, 40e6);
      const mm = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(b.dataUrl || "");
      if (!mm) return send(res, 400, { error: "send a png, jpg or webp image" });
      fs.mkdirSync(MAPS(), { recursive: true });
      const file = `${core.slug(b.name || "map")}_${Date.now().toString(36)}.${mm[1] === "jpeg" ? "jpg" : mm[1]}`;
      fs.writeFileSync(path.join(MAPS(), file), Buffer.from(mm[2], "base64"));
      return send(res, 200, { ok: true, file });
    }

    // AI (the host's settings; guests can use it but never see the key)
    if (p === "/api/ai/settings") {
      if (req.method === "PUT") { if (hostOnly()) return; return send(res, 200, ai.saveSettings(await readBody(req))); }
      const s = ai.publicSettings();
      return send(res, 200, role === "host" ? s : { provider: s.provider, model: s.model, presets: {} });
    }
    const am = /^\/api\/ai\/([a-z]+)$/.exec(p);
    if (am && req.method === "POST") {
      if (editOnly()) return;
      try { return send(res, 200, await ai.action(world, am[1], await readBody(req))); }
      catch (e) { return send(res, 200, { error: e.message }); }
    }

    // exports
    if (p === "/api/export/luau") return send(res, 200, core.exportLuau(world), "text/plain");
    if (p === "/api/export/json") return send(res, 200, JSON.stringify(world, null, 2), "application/json");
    if (p === "/api/export/ink") return send(res, 200, exportsx.ink(world), "text/plain");
    if (p === "/api/export/yarn") return send(res, 200, exportsx.yarn(world), "text/plain");
    if (p === "/api/export/voice") return send(res, 200, exportsx.voiceScript(world), "text/csv");
    if (p === "/api/export/bible") return send(res, 200, exportsx.bible(world), "text/html");
    if (p === "/api/import" && req.method === "POST") {
      if (hostOnly()) return;
      const b = await readBody(req);
      if (!b || !Array.isArray(b.quests)) return send(res, 400, { error: "that isn't a Fatewright project" });
      world = b;
      commit({ kind: "reload", author: "import" });
      return send(res, 200, { ok: true });
    }

    // world map from Studio: the app asks the plugin to take one (it picks the command up on its next poll)
    if (p === "/api/maps/studio" && req.method === "POST") {
      if (editOnly()) return;
      const b = await readBody(req);
      const key = String(b.placeId || "any");
      if (!pluginCommands.has(key)) pluginCommands.set(key, []);
      pluginCommands.get(key).push({ kind: "mapshot", size: Math.max(128, Math.min(2048, Number(b.size) || 1536)), island: b.island ? String(b.island).slice(0, 100) : undefined });
      return send(res, 200, { ok: true, seen: pluginSeen });
    }
    // Roblox: the Studio plugin finds its project from the place it's in, pulls the story + runtime,
    // sends scans of the game's quests and picks up "open this script" requests from the app.
    if (p.startsWith("/api/roblox/")) {
      if (role === "host" && req.headers["x-fate-plugin"]) pluginSeen = { at: Date.now(), version: String(req.headers["x-fate-plugin"]).slice(0, 20), place: String(url.searchParams.get("place") || ""), name: String(url.searchParams.get("name") || "").slice(0, 80) };
      const placeId = String(url.searchParams.get("place") || "");
      const gameId = String(url.searchParams.get("game") || "");
      const placeName = String(url.searchParams.get("name") || "");
      const pid = role !== "host" ? P.id : url.searchParams.get("project") || (placeId || gameId ? core.projectForPlace(placeId, gameId, placeName) : P.id);
      if (p === "/api/roblox/runtime") return serveFile(res, ROBLOX, "StoryRuntime.luau");
      if (p === "/api/roblox/hello") {
        const list = role === "host"
          ? core.listProjects().filter((x) => !x.archived).map((x) => ({ id: x.id, name: x.name }))
          : [{ id: P.id, name: world.meta.name }];
        const proj = pid ? core.listProjects().find((x) => x.id === pid) : null;
        return send(res, 200, { project: proj ? { id: proj.id, name: proj.name, place: (proj.places.find((pl) => String(pl.placeId) === placeId) || {}).name || (placeId === "0" ? "unpublished place" : "") } : null, projects: list, open: P.id });
      }
      if (p === "/api/roblox/link" && req.method === "POST") {
        if (editOnly()) return;
        const b = await readBody(req);
        const id = String(b.project || "");
        if (role !== "host" && id !== P.id) return send(res, 403, { error: "a guest can't link a Studio place to another project" });
        if (role !== "host" && locked("gameSettings")) return;
        if (!core.listProjects().some((x) => x.id === id)) return send(res, 404, { error: "no such project" });
        if (!placeId || placeId === "0") return send(res, 400, { error: "publish the place first (File > Publish to Roblox) so it has a Place ID" });
        withProject(id, (w) => {
          for (const other of core.listProjects()) if (other.id !== id && other.places.some((pl) => String(pl.placeId) === placeId)) {
            const ow = core.load(other.id); ow.meta.places = ow.meta.places.filter((pl) => String(pl.placeId) !== placeId); core.save(ow, other.id);
          }
          w.meta.places = w.meta.places || [];
          if (!w.meta.places.some((pl) => String(pl.placeId) === placeId)) w.meta.places.push({ placeId, name: String(b.placeName || "").slice(0, 60) || `Place ${placeId}`, linked: Date.now() });
          if (gameId && gameId !== "0") w.meta.gameId = gameId;
        }, "Studio");
        return send(res, 200, { ok: true, project: id });
      }
      if (!pid) return send(res, 409, { error: "this place isn't linked to a project yet", unlinked: true });
      if (p === "/api/roblox/storydata") {
        const w = pid === P.id ? world : core.load(pid);
        if (w.meta.config && w.meta.config.readOnly) return send(res, 403, { error: "This game is read only in Fatewright: the story is never put into it (Settings > This game).", readOnly: true });
        return send(res, 200, core.exportLuau(w), "text/plain", { "X-Fate-Version": String(projectVersion(pid)) });
      }
      if (p === "/api/roblox/poll") {
        if (role !== "host") return send(res, 403, { error: "only the host's Studio plugin can poll for commands" });
        const pidKey = String(req.headers["x-fate-plugin-id"] || "").slice(0, 64);
        if (pidKey) {
          const q = (k, n = 300) => String(url.searchParams.get(k) || "").slice(0, n);
          const old = pluginHealth.get(pidKey) || { first: Date.now() };
          pluginHealth.set(pidKey, { ...old, place: placeId, version: String(req.headers["x-fate-plugin"] || ""), state: q("st", 80), error: q("err"), lastScan: Number(q("ls", 20)) || old.lastScan || 0, scripts: Number(q("sc", 10)) || old.scripts || 0, user: q("user", 60), at: Date.now() });
          for (const [k, v] of pluginHealth) if (Date.now() - v.at > 24 * 3600e3) pluginHealth.delete(k);
        }
        const live = [...pluginHealth.entries()].filter(([, v]) => v.place === placeId && Date.now() - v.at < 20000).sort((a, b) => a[1].first - b[1].first);
        const mainScanner = !pidKey || !live.length || live[0][0] === pidKey;
        const cmds = mainScanner ? [...(pluginCommands.get(placeId) || []), ...(pluginCommands.get("any") || [])] : [];
        if (mainScanner) { pluginCommands.delete(placeId); pluginCommands.delete("any"); }
        const pw = pid === P.id ? world : core.load(pid);
        return send(res, 200, { version: projectVersion(pid), project: pid, commands: cmds, scanMode: (pw.meta.config && pw.meta.config.scanMode) || "watch", readOnly: !!(pw.meta.config && pw.meta.config.readOnly), mainScanner, others: Math.max(0, live.length - 1), needFull: !lastScanInput.has(pid), skip: skipList(pw) });
      }
      if (p === "/api/roblox/mapshot" && req.method === "POST") { // top-down picture + islands/NPC positions from the plugin
        if (hostOnly()) return;
        const b = await readBody(req, 40e6);
        const k = `${pid}:${b.shotId}`;
        const got = pendingShots.get(k) || { data: [], pins: [], t: Date.now() };
        got.data[Number(b.part) - 1] = String(b.data || "");
        if (Array.isArray(b.pins) && b.pins.length) got.pins = b.pins;
        pendingShots.set(k, got);
        for (const [kk, v] of pendingShots) if (Date.now() - v.t > 10 * 60e3) pendingShots.delete(kk);
        if (got.data.filter((x) => x !== undefined).length < Number(b.parts || 1)) return send(res, 200, { ok: true, waiting: true });
        pendingShots.delete(k);
        const W = Math.round(Number(b.width)), H = Math.round(Number(b.height));
        const rgb = Buffer.from(got.data.join(""), "base64");
        if (!(W > 0 && H > 0 && W <= 2048 && H <= 2048) || rgb.length < W * H * 3) return send(res, 400, { error: "the picture didn't arrive whole" });
        const file = `studio_${placeId || "place"}_${Date.now().toString(36)}.png`;
        const dir = path.join(core.projectDir(pid), "maps");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, file), pngFromRGB(rgb, W, H));
        const result = withProject(pid, (w) => studioMap(w, { file, placeId, placeName: b.placeName, bounds: b.bounds || {}, pins: got.pins, width: W, height: H, area: b.area ? String(b.area).slice(0, 100) : "" }), "Studio");
        return send(res, 200, { ok: true, file, ...result });
      }
      if (p === "/api/roblox/scan" && req.method === "POST") {
        if (hostOnly()) return;
        const b = await readBody(req, 80e6);
        // big places arrive in parts: { scanId, part, parts } (Studio limits how much one request can carry)
        if (b.scanId && Number(b.parts) > 1) {
          const parts = Number(b.parts), part = Number(b.part), scanId = String(b.scanId);
          if (scanId.length > 80 || !Number.isInteger(parts) || parts < 2 || parts > MAX_SCAN_PARTS || !Number.isInteger(part) || part < 1 || part > parts)
            return send(res, 400, { error: "invalid multipart scan id or part number" });
          for (const [oldKey, old] of pendingScans) if (Date.now() - old.t > 2 * 60e3) { pendingScanBytes -= old.bytes; pendingScans.delete(oldKey); }
          const key = `${pid}:${scanId}`;
          let got = pendingScans.get(key);
          if (!got) {
            if (pendingScans.size >= MAX_PENDING_SCANS) return send(res, 429, { error: "too many scans are being assembled; retry after they finish" });
            got = { parts, chunks: new Map(), bytes: 0, t: Date.now() };
          } else if (got.parts !== parts) {
            pendingScanBytes -= got.bytes; pendingScans.delete(key);
            return send(res, 400, { error: "scan part count changed while the scan was being sent" });
          }
          const chunk = { scripts: Array.isArray(b.scripts) ? b.scripts : [], instances: Array.isArray(b.instances) ? b.instances : [], npcs: Array.isArray(b.npcs) ? b.npcs : [], paths: Array.isArray(b.paths) ? b.paths : [] };
          const bytes = Buffer.byteLength(JSON.stringify(chunk));
          const previous = got.chunks.get(part);
          const nextScanBytes = got.bytes - (previous ? previous.bytes : 0) + bytes;
          const nextPendingBytes = pendingScanBytes - (previous ? previous.bytes : 0) + bytes;
          if (nextScanBytes > MAX_SCAN_BYTES || nextPendingBytes > MAX_PENDING_SCAN_BYTES) {
            pendingScanBytes -= got.bytes; pendingScans.delete(key);
            return send(res, 413, { error: "scan assembly exceeded its memory limit; reduce the scan scope or retry when other scans have finished" });
          }
          if (previous) pendingScanBytes -= previous.bytes;
          got.chunks.set(part, { ...chunk, bytes });
          got.bytes = nextScanBytes; got.t = Date.now(); pendingScanBytes += bytes;
          pendingScans.set(key, got);
          if (got.chunks.size < parts) return send(res, 200, { ok: true, waiting: true, part });
          const ordered = [...got.chunks.entries()].sort((a, z) => a[0] - z[0]).map(([, x]) => x);
          b.scripts = ordered.flatMap((x) => x.scripts);
          b.instances = ordered.flatMap((x) => x.instances);
          b.npcs = ordered.flatMap((x) => x.npcs);
          const allPaths = ordered.flatMap((x) => x.paths);
          if (allPaths.length) b.paths = allPaths;
          pendingScans.delete(key);
          pendingScanBytes -= got.bytes;
        }
        let scripts = Array.isArray(b.scripts) ? b.scripts : [];
        const priorScan = lastScanInput.get(pid);
        const livePaths = new Set(Array.isArray(b.paths) ? b.paths : (b.delta && priorScan ? priorScan.scripts.map((x) => x.path) : scripts.map((x) => x.path)));
        if (b.delta) { // only what changed since the last scan: the rest comes from the stored one
          const base = priorScan;
          if (!base || (base.place && base.place.placeId && String(base.place.placeId) !== String(placeId))) return send(res, 200, { ok: false, needFull: true });
          const all = livePaths;
          const fresh = new Map(scripts.map((x) => [x.path, x]));
          scripts = [...base.scripts.filter((x) => all.has(x.path) && !fresh.has(x.path)), ...fresh.values()];
        }
        const currentPaths = b.delta ? livePaths : new Set(scripts.map((x) => x.path));
        const removedPaths = priorScan ? priorScan.scripts.filter((x) => !currentPaths.has(x.path)).map((x) => x.path) : [];
        const raw = { scripts, removedPaths, instances: Array.isArray(b.instances) ? b.instances : [], npcs: Array.isArray(b.npcs) ? b.npcs : [], origin: "plugin", place: { placeId, name: b.placeName }, at: Date.now() }; // place: a later mapping change re-applies to the same place
        lastScanInput.set(pid, raw);
        const input = withoutSkipped(pid === P.id ? world : core.load(pid), raw);
        const diff = withProject(pid, (w) => { const d = scan.apply(w, input, { place: { placeId, name: b.placeName }, author: "Studio scan" }); setCombat(w, { ...combat.analyse(input), origin: "plugin", place: placeId }, `place:${placeId}`); placeNpcs(w, raw.npcs); d.autoTabs = autoTabs(w, input); return d; }, "Studio scan");
        if (pid === P.id) broadcast("scan", { place: placeId, added: diff.added.length, changed: diff.changed.length, removed: diff.removed.length, pending: diff.pending || 0 });
        return send(res, 200, { ok: true, project: pid, pending: diff.pending || 0, added: diff.added.length, changed: diff.changed.length, removed: diff.removed.length, total: (world.meta.scan && world.meta.scan.last && world.meta.scan.last.total) || 0, scripts: input.scripts.length, skipped: input.skippedCount || 0, delta: !!b.delta });
      }
    }
    if (p === "/api/telemetry" && req.method === "POST") {
      const b = await readBody(req);
      const lines = (Array.isArray(b.events) ? b.events : []).slice(0, 500).map((e) => JSON.stringify({ t: Date.now(), ...e }));
      if (lines.length) fs.appendFileSync(telemetryFile(), lines.join("\n") + "\n");
      broadcast("telemetry", { count: lines.length });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/telemetry") {
      const out = { quests: {}, events: {}, total: 0, players: {} };
      if (fs.existsSync(telemetryFile())) for (const line of fs.readFileSync(telemetryFile(), "utf8").split("\n")) {
        if (!line) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        out.total++;
        if (e.player) out.players[e.player] = true;
        if (e.kind === "quest") { const q = out.quests[e.quest] || (out.quests[e.quest] = {}); q[e.result] = (q[e.result] || 0) + 1; }
        if (e.kind === "event") out.events[e.event] = (out.events[e.event] || 0) + 1;
      }
      out.players = Object.keys(out.players).length;
      return send(res, 200, out);
    }
    return send(res, 404, { error: "unknown api" });
  } catch (e) {
    return send(res, e.statusCode || 500, { error: e.message });
  }
}

shield.harden(server);
server.on("error", (e) => {
  if (typeof global.fwServerError === "function") global.fwServerError(e);
  else console.error("Fatewright server error:", e.message);
});
server.listen(PORT, HOST, () => {
  if (typeof global.fwServerStarted === "function") global.fwServerStarted();
  const mode = appsettings.get().pluginInstall;
  const pl = mode === "always" ? plugin.install() : mode === "ask" ? { message: plugin.check().updateReady ? "an update is ready (install it from Settings)" : "up to date" } : { message: "automatic install is off (Settings)" };
  console.log(`\n  Fatewright is running:  http://localhost:${PORT}   (project: ${world.meta.name})`);
  console.log(`  Roblox Studio plugin: ${pl.message}`);
  for (const a of lanAddresses()) console.log(`  Friends on your network:  http://${a}:${PORT}`);
  console.log(`  Edit code: ${EDIT_CODE}    View code: ${VIEW_CODE}\n`);
});

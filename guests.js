// People who join with a code. With "host approval" on (the default), someone with a valid code waits
// until the host lets them in, as an editor, a suggester or a viewer (never more than their code allows).
// Approvals are PER GAME and remembered (data/guests.json) by each person's guest id, so a trusted friend
// isn't asked again for that game, and letting someone into one game doesn't let them into another.
// Enforced here on the server: a hidden button in a modified page can't get around it.
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./core.js");

const FILE = path.join(DATA_DIR, "guests.json");
let guests = {}; // token -> { name, games: { [projectId]: editor|suggester|viewer|denied }, last, decided }
const pending = new Map(); // `${token}|${projectId}` -> { token, project, name, codeRole, asked, isNew }

function load() {
  try { guests = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { guests = {}; }
  for (const g of Object.values(guests)) if (!g.games) { g.games = g.role ? { "*": g.role } : {}; delete g.role; } // older files: one role for every game
}
function save() { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(guests, null, 2)); }
load();

const RANK = { viewer: 1, suggester: 2, editor: 3 };
const cleanToken = (t) => (/^[a-z0-9]{8,40}$/i.test(String(t || "")) ? String(t) : "");
const roleIn = (g, project) => (g && g.games ? g.games[project] || g.games["*"] : undefined);

// The role a code-holder really gets in this game: editor | suggester | viewer | pending | denied | busy | null
function resolve(codeRole, token, name, approvalOn, project) {
  if (!codeRole) return null;
  if (!approvalOn) return codeRole;
  const t = cleanToken(token);
  if (!t) return "pending";
  const g = guests[t];
  const r = roleIn(g, project);
  if (r === "denied") return "denied";
  if (RANK[r]) { g.last = Date.now(); if (name) g.name = String(name).slice(0, 24); return RANK[r] <= RANK[codeRole] ? r : codeRole; }
  const key = `${t}|${project}`;
  if (!pending.has(key) && pending.size >= 25) return "busy"; // too many people waiting: someone is flooding the door
  if (!pending.has(key)) pending.set(key, { token: t, project, name: String(name || "Someone").slice(0, 24), codeRole, asked: Date.now(), isNew: true });
  return "pending";
}

function takeNew() { // knocks the host hasn't been told about yet
  const out = [];
  for (const p of pending.values()) if (p.isNew) { p.isNew = false; out.push({ ...p }); }
  return out;
}
function list(project) {
  return {
    pending: [...pending.values()].filter((p) => !project || p.project === project).map((p) => ({ token: p.token, name: p.name, codeRole: p.codeRole, asked: p.asked, project: p.project })),
    people: Object.entries(guests).map(([token, g]) => ({ token, name: g.name, last: g.last, decided: g.decided, role: project ? roleIn(g, project) : undefined, games: g.games, team: project && g.teams && g.teams[project] ? g.teams[project] : null }))
      .filter((g) => !project || g.role).sort((a, b) => (b.last || 0) - (a.last || 0)),
  };
}
function decide(token, role, project) {
  const t = cleanToken(token);
  if (!t) return false;
  const key = `${t}|${project}`;
  const p = pending.get(key);
  pending.delete(key);
  const g = guests[t] || { name: p ? p.name : "Someone", games: {} };
  g.games = g.games || {};
  if (role === "forget") { delete g.games[project]; delete g.games["*"]; }
  else g.games[project] = ["editor", "suggester", "viewer", "denied"].includes(role) ? role : "denied";
  g.decided = Date.now();
  guests[t] = g;
  if (!Object.keys(g.games).length) delete guests[t];
  save();
  return true;
}
const forget = (token, project) => decide(token, "forget", project);
// Which team someone is on in a game, and the areas they may edit (story, world, balance, design, game).
// No areas = everything their role allows. Changes outside their areas become suggestions.
function setTeam(token, project, team, areas) {
  const t = cleanToken(token);
  if (!t || !guests[t]) return false;
  guests[t].teams = guests[t].teams || {};
  guests[t].teams[project] = { team: String(team || "").slice(0, 40), areas: (Array.isArray(areas) ? areas : []).filter((a) => ["story", "world", "balance", "design", "game"].includes(a)) };
  save();
  return true;
}
const teamOf = (token, project) => { const g = guests[cleanToken(token)]; return (g && g.teams && g.teams[project]) || null; };

module.exports = { resolve, takeNew, list, decide, forget, setTeam, teamOf };

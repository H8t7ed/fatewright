// People who join with a code. With "host approval" on (the default), someone with a valid code waits
// until the host lets them in, as an editor, a suggester or a viewer (never more than their code allows).
// Approvals are PER GAME and remembered (data/guests.json) by each person's guest id, so a trusted friend
// isn't asked again for that game, and letting someone into one game doesn't let them into another.
// Enforced here on the server: a hidden button in a modified page can't get around it.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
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

// A guest can attach a local password to an already-approved identity. The password verifier
// stays on the host PC; a new device uses it to recover the same guest token and saved roles.
function claimAccount(token, username, password, project, role) {
  const t = cleanToken(token);
  const u = String(username || "").trim().toLowerCase();
  const pw = String(password || "");
  if (!t || !RANK[role]) throw new Error("Get approved by the host before saving an account.");
  const g = guests[t] || { name: "Someone", games: {} };
  if (!Object.values(g.games || {}).some((r) => RANK[r])) g.games[project] = role;
  if (!/^[a-z0-9_.-]{3,24}$/.test(u)) throw new Error("Username must be 3–24 letters, numbers, dots, dashes or underscores.");
  if (pw.length < 10 || pw.length > 128) throw new Error("Password must be 10–128 characters.");
  if (Object.entries(guests).some(([key, other]) => key !== t && other.account && other.account.username === u)) throw new Error("That username is already taken.");
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  g.account = { username: u, salt, hash, created: Date.now() };
  guests[t] = g;
  save();
  return { username: u };
}

function loginAccount(username, password) {
  const u = String(username || "").trim().toLowerCase();
  const pw = String(password || "");
  const found = Object.entries(guests).find(([, g]) => g.account && g.account.username === u);
  if (!found) { crypto.scryptSync(pw.slice(0, 128), "fatewright-missing-user", 64); return null; }
  const [token, g] = found;
  const actual = crypto.scryptSync(pw.slice(0, 128), g.account.salt, 64);
  const expected = Buffer.from(g.account.hash, "hex");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(actual, expected)) return null;
  return { token, name: g.name, username: g.account.username };
}

// The role a code-holder really gets in this game: editor | suggester | viewer | pending | denied | busy | null
function resolve(codeRole, token, name, approvalOn, project) {
  const t = cleanToken(token);
  const g = guests[t];
  // A recovered account token is the signed-in device session. Its saved game role survives
  // rotating invite codes; the random token is only issued after checking the password.
  if (g && g.account) {
    const saved = roleIn(g, project);
    if (saved === "denied") return "denied";
    if (RANK[saved]) { g.last = Date.now(); if (name) g.name = String(name).slice(0, 24); return saved; }
  }
  if (!codeRole) return null;
  if (!approvalOn) return codeRole;
  if (!t) return "pending";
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
    people: Object.entries(guests).map(([token, g]) => ({ token, name: g.name, account: g.account ? g.account.username : null, last: g.last, decided: g.decided, role: project ? roleIn(g, project) : undefined, games: g.games, team: project && g.teams && g.teams[project] ? g.teams[project] : null }))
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

module.exports = { resolve, takeNew, list, decide, forget, setTeam, teamOf, claimAccount, loginAccount };

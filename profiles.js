// Profiles: everyone's name, colour, role in the team and picture, kept on the host's PC
// (data/profiles.json + data/avatars/). Keyed by each person's guest id; the host's own is "host".
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./core.js");

const FILE = path.join(DATA_DIR, "profiles.json");
const AVATARS = path.join(DATA_DIR, "avatars");
let profiles = {};
try { profiles = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { profiles = {}; }
const save = () => { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(profiles, null, 2)); };
const key = (k) => (k === "host" || /^[a-z0-9]{8,40}$/i.test(String(k || "")) ? String(k) : "");

function set(who, p) {
  const k = key(who);
  if (!k) return null;
  const cur = profiles[k] || {};
  const next = {
    name: String(p.name ?? cur.name ?? "").trim().slice(0, 24) || cur.name || "Someone",
    color: /^#[0-9a-f]{6}$/i.test(p.color || "") ? p.color : cur.color || "#d8b46a",
    title: String(p.title ?? cur.title ?? "").slice(0, 40),
    about: String(p.about ?? cur.about ?? "").slice(0, 300),
    avatar: cur.avatar || "",
    updated: Date.now(),
  };
  if (p.avatar === "") { if (cur.avatar) fs.rmSync(path.join(AVATARS, cur.avatar), { force: true }); next.avatar = ""; }
  else if (typeof p.avatar === "string") {
    const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(p.avatar);
    if (m && m[2].length < 800000) {
      fs.mkdirSync(AVATARS, { recursive: true });
      if (cur.avatar) fs.rmSync(path.join(AVATARS, cur.avatar), { force: true });
      next.avatar = `${k}_${Date.now().toString(36)}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
      fs.writeFileSync(path.join(AVATARS, next.avatar), Buffer.from(m[2], "base64"));
    }
  }
  profiles[k] = next;
  save();
  return next;
}
const get = (who) => profiles[key(who)] || null;
const all = () => Object.fromEntries(Object.entries(profiles).map(([k, p]) => [k, { name: p.name, color: p.color, title: p.title, about: p.about, avatar: p.avatar ? `/avatars/${p.avatar}` : "" }]));
module.exports = { set, get, all, AVATARS };

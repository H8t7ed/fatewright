// Change history: every edit is recorded with who made it and the entry before/after, so any change can
// be undone, redone or restored. One file per project: data/projects/<id>/history.jsonl.
"use strict";
const fs = require("fs");
const path = require("path");

const KEEP = 5000;

function open(dir) {
  const FILE = path.join(dir, "history.jsonl");
  let entries = [];
  let next = 1;

  function load() {
    entries = [];
    if (fs.existsSync(FILE)) {
      for (const line of fs.readFileSync(FILE, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try { entries.push(JSON.parse(line)); } catch { /* skip a broken line */ }
      }
    }
    if (entries.length > KEEP) {
      entries = entries.slice(-KEEP);
      fs.writeFileSync(FILE, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
    }
    next = (entries.length ? entries[entries.length - 1].n : 0) + 1;
  }

  // kind: item | delete | board | meta | plans | restore | scan
  function record(e) {
    const entry = { n: next++, t: Date.now(), ...e };
    entries.push(entry);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(FILE, JSON.stringify(entry) + "\n");
    return entry;
  }

  function list({ type, id, limit = 200 } = {}) {
    let out = entries;
    if (type) out = out.filter((e) => e.type === type && (!id || e.id === id || (e.before && e.before.id === id) || (e.after && e.after.id === id)));
    return out.slice(-limit).reverse();
  }

  function get(n) { return entries.find((e) => e.n === Number(n)); }

  load();
  return { record, list, get, load };
}

module.exports = { open };

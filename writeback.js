// Putting approved rebalance numbers into the game: changes ONLY the number literals the stat database
// read (Damage = 24 -> Damage = 21.6, or the 4th number of a light-attack row), at the exact line it
// read them from. Refuses when the number in the game isn't what the scan saw (someone changed it since),
// when a move has several hits (no single number), or when the project is set to read-only code.
// Undo = the same edits the other way round. Used by server.js for folder projects (files on disk) and
// by the Studio plugin (it sends the script's current source, gets the new one back).
"use strict";

const fmt = (n) => String(Math.round(Number(n) * 1e6) / 1e6);
const FIELD_LABEL = { damage: "damage", cooldown: "cooldown", range: "range", cost: "cost" };

// The edits a pass makes: one per changed number.
function plan(world, pass) {
  const c = world.meta.combat;
  const byKey = new Map(((c && c.abilities) || []).map((a) => [`game:${a.path}#${a.container}#${a.id}`, a]));
  const edits = [];
  for (const [key, ch] of Object.entries(pass.changes || {})) {
    if (!key.startsWith("game:")) continue; // moves added by hand only live in the app
    const a = byKey.get(key);
    for (const f of Object.keys(FIELD_LABEL)) {
      if (ch[f] === undefined) continue;
      const e = { key, move: ch.name || (a && (a.full || a.name)) || key, field: f, to: ch[f] };
      if (!a) { edits.push({ ...e, ok: false, reason: "not in the last scan any more (scan again)" }); continue; }
      e.from = a.values[f]; e.path = a.path; e.line = a.line;
      const gameKey = a.keys ? a.keys[f] : undefined;
      if (e.from === e.to) continue;
      if (gameKey === null) { edits.push({ ...e, ok: false, reason: "several hits: change each hit's damage by hand" }); continue; }
      if (!gameKey) { edits.push({ ...e, ok: false, reason: "this move has no single number for that (scan again, or change it by hand)" }); continue; }
      edits.push({ ...e, gameKey, ok: true });
    }
  }
  return edits;
}

// Replaces one number in Luau source. edit: { line, gameKey ("Damage" or "[4]"), from, to }
function applyOne(lines, e) {
  const start = Math.max(0, (e.line || 1) - 1);
  if (/^\[\d+\]$/.test(e.gameKey)) {
    // positional: the N-th top-level element of the first table starting on that line
    const pos = Number(e.gameKey.slice(1, -1));
    const text = lines[start] || "";
    const open = text.indexOf("{");
    if (open < 0) return "the row isn't on that line any more";
    let depth = 0, idx = 1, elStart = open + 1;
    for (let i = open; i < text.length; i++) {
      const ch = text[i];
      if (ch === "{" || ch === "(" || ch === "[") { depth++; if (depth === 1 && ch === "{" && i === open) continue; }
      else if (ch === "}" || ch === ")" || ch === "]") { depth--; if (depth === 0) { if (idx === pos) return replaceNum(lines, start, elStart, i, e); break; } }
      else if (ch === "," && depth === 1) { if (idx === pos) return replaceNum(lines, start, elStart, i, e); idx++; elStart = i + 1; }
    }
    return "couldn't find that number in the row";
  }
  // named: `Key = number` directly inside the table that starts on that line (not inside a nested table)
  const re = new RegExp(`(^|[\\s{,;])(${e.gameKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(\\s*=\\s*)(-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)`);
  let depth = 0, started = false;
  for (let l = start; l < Math.min(lines.length, start + 80); l++) {
    const text = lines[l].replace(/--.*$/, "");
    // depth at the start of each match: walk the characters
    let i = 0;
    while (i <= text.length) {
      const rest = text.slice(i);
      const m = re.exec(rest);
      const stop = m ? i + m.index + m[1].length : text.length;
      for (let k = i; k < stop; k++) { const ch = text[k]; if (ch === "{") { depth++; started = true; } else if (ch === "}") { depth--; if (started && depth <= 0) return "couldn't find it inside that move"; } }
      if (!m) break;
      if (started && depth === 1) {
        const numAt = stop + m[2].length + m[3].length;
        const cur = Number(m[4]);
        if (Math.abs(cur - Number(e.from)) > 1e-9) return `the game has ${m[4]} now, not ${fmt(e.from)} (changed since the scan)`;
        lines[l] = lines[l].slice(0, numAt) + fmt(e.to) + lines[l].slice(numAt + m[4].length);
        return null;
      }
      i = stop + m[2].length + m[3].length + m[4].length;
    }
  }
  return "couldn't find that number";
}
function replaceNum(lines, l, a, b, e) {
  const seg = lines[l].slice(a, b);
  const m = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(seg);
  if (!m || seg.trim() !== m[0]) return "that spot isn't a plain number";
  if (Math.abs(Number(m[0]) - Number(e.from)) > 1e-9) return `the game has ${m[0]} now, not ${fmt(e.from)} (changed since the scan)`;
  const at = a + m.index;
  lines[l] = lines[l].slice(0, at) + fmt(e.to) + lines[l].slice(at + m[0].length);
  return null;
}

// Applies the edits for one script; returns { source, results: [{ ...edit, done, reason }] }
function rewrite(source, edits) {
  const nl = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/);
  const results = edits.map((e) => { const reason = applyOne(lines, e); return { ...e, done: !reason, reason: reason || "" }; });
  return { source: lines.join(nl), results };
}

const reverse = (edits) => edits.map((e) => ({ ...e, from: e.to, to: e.from }));

module.exports = { plan, rewrite, reverse };

// Other export formats: Ink, Yarn Spinner, a voice-actor script (CSV) and a printable story bible (HTML,
// print to PDF from the browser).
"use strict";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const stripLinks = (s) => String(s ?? "").replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a);
const knot = (s) => String(s).replace(/[^A-Za-z0-9_]/g, "_");

function speakerName(world, d, n) {
  if (n.speaker === "player") return "Player";
  const id = n.speaker === "npc" || !n.speaker ? d.npc : n.speaker;
  const npc = world.npcs.find((x) => x.id === id);
  return npc ? npc.name : id || "Narrator";
}

function ink(world) {
  const out = [`// ${world.meta.name}: dialogue exported from Fatewright (${new Date().toISOString().slice(0, 10)})`, ""];
  for (const d of world.dialogues || []) {
    out.push(`=== ${knot(d.id)} ===`);
    const nodes = d.nodes || [];
    const first = nodes.find((n) => n.id === d.start) || nodes[0];
    if (first && first !== nodes[0]) out.push(`-> ${knot(d.id)}.${knot(first.id)}`);
    for (const n of nodes) {
      out.push(`= ${knot(n.id)}`);
      out.push(`${speakerName(world, d, n)}: ${stripLinks(n.text)}`);
      if ((n.choices || []).length) {
        for (const c of n.choices) out.push(`* ${c.condition ? `{${c.condition}} ` : ""}[${stripLinks(c.text)}] -> ${c.next ? `${knot(d.id)}.${knot(c.next)}` : "END"}`);
      } else out.push(`-> ${n.next ? `${knot(d.id)}.${knot(n.next)}` : "END"}`);
    }
    out.push("");
  }
  return out.join("\n");
}

function yarn(world) {
  const out = [];
  for (const d of world.dialogues || []) {
    for (const n of d.nodes || []) {
      out.push(`title: ${knot(d.id)}_${knot(n.id)}`, `tags: ${knot(d.id)}`, "---");
      out.push(`${speakerName(world, d, n)}: ${stripLinks(n.text)}`);
      if ((n.choices || []).length) for (const c of n.choices) out.push(`-> ${stripLinks(c.text)}${c.condition ? ` <<if ${c.condition}>>` : ""}`, c.next ? `    <<jump ${knot(d.id)}_${knot(c.next)}>>` : "    <<stop>>");
      else if (n.next) out.push(`<<jump ${knot(d.id)}_${knot(n.next)}>>`);
      out.push("===", "");
    }
  }
  return out.join("\n");
}

function voiceScript(world) {
  const rows = [["Line ID", "Character", "Line", "Dialogue", "Notes"]];
  for (const d of world.dialogues || []) for (const n of d.nodes || []) {
    if (n.speaker === "player") continue;
    rows.push([`${d.id}.${n.id}`, speakerName(world, d, n), stripLinks(n.text), d.name, n.notes || ""]);
  }
  for (const npc of world.npcs) (npc.dialogue || []).forEach((l, i) => rows.push([`${npc.id}.bark${i + 1}`, npc.name, stripLinks(l.line), "barks", l.condition ? `when ${l.condition}` : "always"]));
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}

function bible(world) {
  const sec = (title, list, fn) => list.length ? `<h2>${esc(title)}</h2>${list.map(fn).join("")}` : "";
  const outcome = (o) => `<li><b>${esc(o.label || o.id)}</b> <i>(${esc(o.kind)})</i> ${esc(stripLinks(o.description))}${(o.effects || []).length ? `<br><small>${o.effects.map((e) => `${esc(e.target)} ${e.op === "add" ? "+" : "="} ${esc(e.value)}`).join(", ")}</small>` : ""}</li>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(world.meta.name)} — story bible</title>
<style>body{font:14px/1.5 Georgia,serif;max-width:860px;margin:40px auto;color:#222}h1{font-size:34px}h2{border-bottom:2px solid #b08a3e;margin-top:40px}h3{margin:20px 0 4px}small{color:#666}.m{color:#666}@media print{h2{page-break-before:always}}</style></head><body>
<h1>${esc(world.meta.name)}</h1><p class="m">Story bible exported from Fatewright, ${new Date().toLocaleDateString()}. Print this page to save it as a PDF.</p>
${sec("Quests", world.quests, (q) => `<h3>${esc(q.name)}</h3><p class="m">${esc([q.type, q.region, Number(q.deadlineDays) > 0 ? `${q.deadlineDays}-day deadline` : ""].filter(Boolean).join(" · "))}</p><p>${esc(stripLinks(q.summary))}</p><ul>${(q.outcomes || []).map(outcome).join("")}</ul>`)}
${sec("Events", world.events, (e) => `<h3>${esc(e.name)}</h3><p>${esc(stripLinks(e.description))}</p>`)}
${sec("Characters", world.npcs, (n) => `<h3>${esc(n.name)}</h3><p class="m">${esc([n.race, n.role, n.faction].filter(Boolean).join(" · "))}</p><p>${esc(stripLinks(n.description))}</p>`)}
${sec("Factions", world.factions, (f) => `<h3>${esc(f.name)}</h3><p>${esc(stripLinks(f.description))}</p>`)}
${sec("Races", world.races || [], (r) => `<h3>${esc(r.name)}</h3><p class="m">${esc(r.epithet)}</p><p>${esc(stripLinks(r.description))}</p>`)}
${sec("Items", world.items || [], (i) => `<h3>${esc(i.name)}</h3><p class="m">${esc([i.kind, i.grade].filter(Boolean).join(" · "))}</p><p>${esc(stripLinks(i.description))}</p>`)}
${sec("Places", world.locations, (l) => `<h3>${esc(l.name)}</h3><p>${esc(stripLinks(l.description))}</p>`)}
${sec("Lore", world.lore || [], (l) => `<h3>${esc(l.title)}</h3><p style="white-space:pre-wrap">${esc(stripLinks(l.body))}</p>`)}
${sec("Dialogue", world.dialogues || [], (d) => `<h3>${esc(d.name)}</h3>${(d.nodes || []).map((n) => `<p><b>${esc(speakerName(world, d, n))}:</b> ${esc(stripLinks(n.text))}${(n.choices || []).length ? `<br>${n.choices.map((c) => `&nbsp;&nbsp;→ ${esc(stripLinks(c.text))}`).join("<br>")}` : ""}</p>`).join("")}`)}
</body></html>`;
}

module.exports = { ink, yarn, voiceScript, bible };

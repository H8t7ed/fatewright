// Fatewright app, part 2: dialogue trees, quest flow, world map, play mode, simulator tools,
// real players, AI helper, Roblox, history, comments, templates, table editing, command palette,
// online invite and the first-run tour. Uses the helpers in app.js (S, h, api, render, ...).
"use strict";

window.EXTRA_VIEWS = {};
const V = window.EXTRA_VIEWS;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = (...kids) => h("div", { class: "page" }, ...kids);
const npcName = (id) => { const n = S.world.npcs.find((x) => x.id === id); return n ? n.name : id || "?"; };

// ============================================================================ dialogue trees

S.dlgSel = null;
EDITORS.dialogues = function (f, d) {
  ensure(d, "nodes");
  if (!d.nodes.length) d.nodes.push({ id: "n1", speaker: "npc", text: "…", x: 40, y: 60, next: "", choices: [] });
  if (!d.start) d.start = d.nodes[0].id;
  if (!S.dlgSel || !d.nodes.some((n) => n.id === S.dlgSel)) S.dlgSel = d.start;
  const nodeIds = d.nodes.map((n) => n.id);
  f.append(
    h("div", { class: "grid4" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true }), field(d, "npc", "Character", { list: "dl-npcs" }),
      field(d, "start", "Starts at line", { type: "select", options: nodeIds, rerender: true })),
    h("div", { class: "grid3" }, field(d, "startCondition", "Can start when (optional)", { mono: true, condition: true, ph: 'quest.missing_caravan == "active"' }),
      field(d, "priority", "Priority (higher wins)", { type: "number" }), field(d, "once", "Only once", { type: "check" })),
    h("div", { class: "toolbar", style: { marginTop: "12px" } },
      h("button", { class: "gold", onclick: () => { const id = uniqueNode(d); const from = d.nodes.find((n) => n.id === S.dlgSel); d.nodes.push({ id, speaker: from && from.speaker === "player" ? "npc" : "npc", text: "…", x: (from ? from.x : 40) + 300, y: from ? from.y : 60, next: "", choices: [] }); if (from && !from.next && !(from.choices || []).length) from.next = id; S.dlgSel = id; touch(true); } }, "+ Line"),
      h("button", { onclick: () => readThrough(d) }, "▶ Read through"),
      h("span", { class: "muted" }, "Click a line to edit it · drag lines to arrange · arrows show where each line or choice goes")),
    dialogueCanvas(d),
    nodeEditor(d));
};

function uniqueNode(d) { let i = d.nodes.length + 1; while (d.nodes.some((n) => n.id === `n${i}`)) i++; return `n${i}`; }

function dialogueCanvas(d) {
  const canvas = h("div", { class: "canvas", style: { position: "relative", height: "430px", margin: "10px 0", borderRadius: "10px", border: "1px solid var(--line)" } });
  const layer = h("div", { class: "layer" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  layer.append(svg);
  canvas.append(layer);
  const els = {};
  const draw = () => {
    svg.innerHTML = "";
    const arrow = (a, b, color, label) => {
      if (!a || !b) return;
      const x1 = a.x + 240, y1 = a.y + 26, x2 = b.x, y2 = b.y + 26, mid = (x1 + x2) / 2;
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", x2 > x1 ? `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}` : `M${x1},${y1} C${x1 + 80},${y1 + 60} ${x2 - 80},${y2 + 60} ${x2},${y2}`);
      p.setAttribute("fill", "none"); p.setAttribute("stroke", color); p.setAttribute("stroke-width", "2"); p.setAttribute("opacity", "0.8");
      svg.append(p);
      if (label) {
        const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
        t.setAttribute("x", mid); t.setAttribute("y", (y1 + y2) / 2 - 5); t.setAttribute("fill", "#c9c2b2"); t.setAttribute("font-size", "11"); t.setAttribute("text-anchor", "middle");
        t.textContent = label.length > 26 ? label.slice(0, 25) + "…" : label;
        svg.append(t);
      }
    };
    const byId = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
    for (const n of d.nodes) {
      if (n.next) arrow(n, byId[n.next], "#8c8f96");
      for (const c of n.choices || []) arrow(n, byId[c.next], "#d8b46a", c.text);
    }
  };
  const dsig = scopeSignal("dialogue");
  for (const n of d.nodes) {
    if (n.x === undefined) { n.x = 40 + (d.nodes.indexOf(n) % 4) * 300; n.y = 40 + Math.floor(d.nodes.indexOf(n) / 4) * 150; }
    const who = n.speaker === "player" ? "You" : npcName(n.speaker === "npc" || !n.speaker ? d.npc : n.speaker);
    const el = h("div", { class: `bcard ${n.speaker === "player" ? "blue" : "gold"} ${S.dlgSel === n.id ? "sel" : ""}`, style: { left: `${n.x}px`, top: `${n.y}px`, width: "240px" } },
      h("div", { class: "muted", style: { fontSize: "11px" } }, `${n.id}${d.start === n.id ? " · start" : ""} · ${who}`),
      h("div", { class: "txt" }, String(n.text || "").slice(0, 110)),
      (n.choices || []).length ? h("div", { style: { marginTop: "6px" } }, n.choices.map((c) => h("div", { style: { fontSize: "12px", color: "var(--gold)" } }, `→ ${c.text}`))) : null);
    let drag = null;
    el.addEventListener("mousedown", (e) => { e.stopPropagation(); e.preventDefault(); drag = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y, moved: false }; });
    window.addEventListener("mousemove", (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.x) / dlgView.z, dy = (e.clientY - drag.y) / dlgView.z;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      n.x = Math.round(drag.nx + dx); n.y = Math.round(drag.ny + dy);
      el.style.left = `${n.x}px`; el.style.top = `${n.y}px`;
      draw();
    }, { signal: dsig });
    window.addEventListener("mouseup", () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      if (moved) touch(); else { S.dlgSel = n.id; renderEditor("dialogues", true); }
    }, { signal: dsig });
    els[n.id] = el;
    layer.append(el);
  }
  draw();
  setTimeout(() => panZoom(canvas, layer, dlgView), 0);
  return canvas;
}
const dlgView = { x: 20, y: 20, z: 0.9 };

function nodeEditor(d) {
  const n = d.nodes.find((x) => x.id === S.dlgSel);
  if (!n) return h("div");
  ensure(n, "choices");
  if (!n.outcome) n.outcome = {};
  const ids = ["", ...d.nodes.map((x) => x.id)];
  const speakers = ["npc", "player", ...S.world.npcs.map((x) => x.id)];
  return h("div", { class: "card" },
    h("div", { class: "toolbar" }, h("h3", { style: { margin: 0 } }, `Line ${n.id}`),
      h("div", { style: { flex: 1 } }),
      h("button", { class: "small danger", onclick: () => {
        if (d.nodes.length < 2) return toast("A dialogue needs at least one line");
        d.nodes = d.nodes.filter((x) => x.id !== n.id);
        for (const x of d.nodes) { if (x.next === n.id) x.next = ""; for (const c of x.choices || []) if (c.next === n.id) c.next = ""; }
        if (d.start === n.id) d.start = d.nodes[0].id;
        S.dlgSel = d.start; touch(true);
      } }, "Delete line")),
    h("div", { class: "grid3" }, field(n, "id", "Line id", { mono: true }), field(n, "speaker", "Who speaks", { type: "select", options: speakers, rerender: true }),
      (n.choices || []).length ? h("div", { class: "muted", style: { marginTop: "30px" } }, "Has choices: the player picks where it goes") : field(n, "next", "Then goes to", { type: "select", options: ids, rerender: true })),
    field(n, "text", "What they say ([[Name]] makes a link)", { type: "textarea", rows: 3 }),
    h("label", {}, "Player choices"),
    h("div", {}, n.choices.map((c, i) => {
      if (!c.outcome) c.outcome = {};
      if (!c.outcome.resolve) c.outcome.resolve = { quest: "", outcome: "" };
      const q = S.world.quests.find((x) => x.id === c.outcome.resolve.quest);
      return h("div", { class: "card", style: { margin: "6px 0", padding: "10px 12px" } },
        h("div", { class: "grid3" }, field(c, "text", "Player says"), field(c, "next", "Goes to line", { type: "select", options: ids, rerender: true }), field(c, "condition", "Only shown if", { mono: true, condition: true })),
        h("div", { class: "grid3" },
          field(c.outcome, "startQuest", "Starts quest", { list: "dl-quests" }),
          field(c.outcome.resolve, "quest", "Finishes quest", { list: "dl-quests", rerender: true }),
          field(c.outcome.resolve, "outcome", "…with outcome", q ? { type: "select", options: ["", ...(q.outcomes || []).map((o) => o.id)] } : { ph: "pick a quest first" })),
        h("details", {}, h("summary", { class: "muted", style: { cursor: "pointer", marginTop: "6px" } }, "What this choice changes in the world"), consequences(c.outcome)),
        h("button", { class: "small danger", style: { marginTop: "6px" }, onclick: () => { n.choices.splice(i, 1); touch(true); } }, "Remove choice"));
    })),
    h("button", { class: "small", onclick: () => { n.choices.push({ id: `c${Date.now().toString(36).slice(-4)}`, text: "…", next: "", condition: "", outcome: {} }); n.next = ""; touch(true); } }, "+ Choice"),
    h("details", { style: { marginTop: "10px" } }, h("summary", { class: "muted", style: { cursor: "pointer" } }, "What saying this line changes in the world"), consequences(n.outcome)));
}

// Read a conversation like a player. In Play mode the choices are checked against the world.
async function readThrough(d, opts = {}) {
  const nodes = Object.fromEntries(d.nodes.map((n) => [n.id, n]));
  const path = [];
  const back = h("div", { class: "modal-back" });
  const box = h("div", { class: "modal", style: { width: "min(720px, 94vw)" } });
  back.append(box);
  document.body.append(back);
  const lines = h("div", { style: { maxHeight: "52vh", overflow: "auto" } });
  const choices = h("div", { class: "toolbar", style: { marginTop: "12px", flexDirection: "column", alignItems: "stretch" } });
  box.append(h("h2", {}, d.name), h("div", { class: "muted" }, opts.plan ? "Choices you can't make right now are hidden." : "Conditions are ignored here; use Play mode to test them."), lines, choices);
  let node = nodes[d.start] || d.nodes[0];
  const say = (n) => lines.append(h("div", { class: "card", style: { margin: "8px 0" } }, h("b", { style: { color: n.speaker === "player" ? "var(--blue)" : "var(--bright)" } }, n.speaker === "player" ? "You" : npcName(n.speaker === "npc" || !n.speaker ? d.npc : n.speaker)), ": ", linked(n.text)));
  const finish = () => {
    choices.innerHTML = "";
    choices.append(h("div", { class: "muted" }, "— end of conversation —"),
      opts.onDone ? h("button", { class: "gold", onclick: () => { back.remove(); opts.onDone(path); } }, "Keep what happened") : null,
      h("button", { onclick: () => back.remove() }, "Close"));
  };
  const step = async () => {
    if (!node) return finish();
    say(node);
    lines.scrollTop = lines.scrollHeight;
    choices.innerHTML = "";
    let list = node.choices || [];
    if (opts.plan && list.length) {
      const ok = await api("POST", "/api/check", { plan: opts.plan, conditions: list.map((c) => c.condition || "") });
      list = list.filter((_, i) => ok[i]);
    }
    if (list.length) {
      for (const c of list) choices.append(h("button", { style: { textAlign: "left" }, onclick: () => { path.push(c.id); lines.append(h("div", { class: "muted", style: { margin: "4px 12px" } }, `You: ${c.text}`)); node = nodes[c.next]; step(); } }, c.text));
    } else if (node.next) choices.append(h("button", { class: "gold", onclick: () => { node = nodes[node.next]; step(); } }, "Continue"));
    else finish();
  };
  step();
}

// ============================================================================ quest templates

const TEMPLATES = [
  { name: "Timed rescue", tip: "Someone needs saving before the deadline", q: { type: "timed", deadlineDays: 5, outcomes: [["saved", "Saved", "completed"], ["too_late", "Arrived too late", "failed"], ["ignored", "Nobody came", "expired"]] } },
  { name: "Delivery", tip: "Bring something somewhere in time", q: { type: "side", deadlineDays: 3, outcomes: [["delivered", "Delivered", "completed"], ["lost", "Lost it on the way", "failed"], ["late", "Never arrived", "expired"]] } },
  { name: "Faction war", tip: "Pick a side, or stay out of it", q: { type: "world", deadlineDays: 10, outcomes: [["side_a", "Helped side A", "completed"], ["side_b", "Helped side B", "alternative"], ["peace", "Made peace", "alternative"], ["stayed_out", "Stayed out of it", "expired"]] } },
  { name: "Recurring market", tip: "Pops up every few days", q: { type: "side", deadlineDays: 2, appearDays: [5, 15, 25], outcomes: [["traded", "Traded", "completed"], ["missed", "Missed it", "expired"]] } },
  { name: "Hunt", tip: "Kill or capture a beast", q: { type: "side", deadlineDays: 0, outcomes: [["slain", "Slain", "completed"], ["tamed", "Tamed it", "alternative"], ["fled", "It got away", "failed"]] } },
  { name: "Investigation", tip: "Find out who did it", q: { type: "main", deadlineDays: 7, outcomes: [["truth", "Found the truth", "completed"], ["wrong", "Blamed the wrong person", "failed"], ["cold", "The trail went cold", "expired"]] } },
  { name: "Kill → boss drop → talk", tip: "Defeat some enemies, get a moveset from a boss, bring it to someone", q: { type: "main", deadlineDays: 0, steps: [{ kind: "kill", target: "", count: 10, item: "", chance: "", text: "" }, { kind: "drop", target: "", count: 1, item: "", chance: 0.25, text: "" }, { kind: "talk", target: "", count: 1, item: "", chance: "", text: "" }], completeWith: "completed", outcomes: [["completed", "Completed", "completed"]] } },
  { name: "Defeat enemies", tip: "Kill X of an enemy", q: { type: "side", deadlineDays: 0, steps: [{ kind: "kill", target: "", count: 10, item: "", chance: "", text: "" }], completeWith: "completed", outcomes: [["completed", "Completed", "completed"]] } },
  { name: "Blank quest", tip: "Start from nothing", q: { type: "side", deadlineDays: 0, outcomes: [["completed", "Completed", "completed"], ["ignored", "Ignored", "ignored"]] } },
];

window.newItemHook = async (type) => {
  if (type !== "quests") return false;
  const name = h("input", { placeholder: "Quest name" });
  let chosen = TEMPLATES[0];
  const grid = h("div", { class: "stats" }, TEMPLATES.map((t) => {
    const el = h("div", { class: "stat", onclick: () => { chosen = t; for (const x of grid.children) x.style.borderColor = ""; el.style.borderColor = "var(--bright)"; } },
      h("div", { style: { color: "var(--bright)", fontFamily: "var(--serif)", fontSize: "17px" } }, t.name), h("div", { class: "muted" }, t.tip));
    return el;
  }));
  grid.children[0].style.borderColor = "var(--bright)";
  modal("New quest", [h("label", {}, "Name", name), h("label", {}, "Start from"), grid], async () => {
    if (!name.value.trim()) return;
    const t = chosen.q;
    const item = { name: name.value.trim(), type: t.type, summary: "", startDay: 0, startCondition: "", locked: false, deadlineDays: t.deadlineDays, appearDays: t.appearDays || [], repeatEvery: 0, objectives: [], tags: [], notes: "",
      steps: JSON.parse(JSON.stringify(t.steps || [])), completeWith: t.completeWith || "",
      outcomes: t.outcomes.map(([id, lab, kind]) => ({ id, label: lab, kind, description: "", effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], items: [], rewards: "" })) };
    item.id = uniqueId("quests", slugify(item.name));
    const r = await api("PUT", "/api/item/quests", item);
    pushUndo(r.history);
    S.world.quests.push(r.item);
    go("quests", r.item.id);
  }, "Create");
  setTimeout(() => name.focus(), 50);
  return true;
};

// ============================================================================ editor extras: comments, AI, history

window.editorExtras = (box, type, d) => {
  const id = d.__origId || d.id;
  if (type === "quests") box.append(h("div", { class: "toolbar" }, h("button", { onclick: () => aiOutcomes(d) }, "✨ AI: write outcomes for this quest")));
  if (type === "npcs") box.append(h("div", { class: "toolbar" }, h("button", { onclick: () => aiDialogue(d) }, "✨ AI: write a conversation for them")));
  box.append(commentsPanel(type, id), historyPanel(type, id));
};

function commentsPanel(type, id) {
  const target = `${type}:${id}`;
  const list = (S.world.comments || []).filter((c) => c.target === target).sort((a, b) => a.at - b.at);
  const canComment = S.role !== "viewer";
  const canResolve = S.role === "host" || S.role === "editor";
  const input = h("textarea", { rows: 2, placeholder: "Write a comment… use @name to mention someone" });
  const fmt = (text) => h("span", {}, String(text).split(/(@\w+)/g).map((p) => (p.startsWith("@") ? h("b", { style: { color: "var(--bright)" } }, p) : p)));
  return h("div", { class: "card" }, h("h3", {}, `Comments (${list.length})`),
    list.map((c) => h("div", { style: { padding: "6px 0", borderBottom: "1px solid var(--line)", opacity: c.resolved ? 0.5 : 1 } },
      h("b", {}, c.author), h("span", { class: "muted" }, `  ${new Date(c.at).toLocaleString()}`), h("div", {}, fmt(c.text)),
      canResolve ? h("button", { class: "small", onclick: async () => { const r = await api("PUT", "/api/item/comments", { ...c, resolved: !c.resolved }); pushUndo(r.history); } }, c.resolved ? "Reopen" : "Resolve") : null)),
    canComment ? input : h("div", { class: "muted small" }, "Viewers can read comments; join with a suggest or edit code to comment."),
    canComment ? h("button", { class: "small gold", style: { marginTop: "6px" }, onclick: async () => {
      if (!input.value.trim()) return;
      const c = { id: `cm${Date.now().toString(36)}`, target, author: S.me.name, text: input.value.trim(), at: Date.now(), resolved: false };
      const r = await api("PUT", "/api/item/comments", c);
      pushUndo(r.history);
      S.world.comments.push(r.item);
      renderEditor(type, true);
    } }, "Comment") : null);
}

function historyPanel(type, id) {
  const box = h("div", { class: "card" }, h("h3", {}, "History of this"), h("div", { class: "muted" }, "Loading…"));
  api("GET", `/api/history?type=${type}&id=${encodeURIComponent(id)}&limit=8`).then((list) => {
    box.innerHTML = "";
    box.append(h("h3", {}, "History of this"), list.length ? list.map(historyRow) : h("div", { class: "muted" }, "No changes recorded yet."));
  });
  return box;
}

function historyRow(e) {
  const what = e.kind === "delete" ? "deleted" : e.kind === "restore" ? `restored (change #${e.of})` : !e.before ? "created" : "edited";
  return h("div", { style: { display: "flex", gap: "8px", alignItems: "center", padding: "4px 0", borderBottom: "1px solid #191c23" } },
    h("span", { class: "muted", style: { width: "150px" } }, new Date(e.t).toLocaleString()), h("b", { style: { width: "110px" } }, e.author || "?"),
    h("span", { style: { flex: 1 } }, `${what} ${e.type ? label(e.type) : e.kind} ${e.id || ""}`),
    e.before !== undefined ? h("button", { class: "small", title: "Put it back the way it was before this change", onclick: () => restore(e.n, "before") }, "Undo this") : null,
    e.after !== undefined && e.after ? h("button", { class: "small", title: "Go back to exactly this version", onclick: () => restore(e.n, "after") }, "Restore this version") : null);
}

async function restore(n, side) {
  if (S.dirty) await saveNow();
  const r = await api("POST", "/api/restore", { n, side });
  pushUndo(r.history);
  S.draft = null; S.dirty = false;
  await loadWorld();
  render();
  toast("Restored");
}

V.history = async () => {
  const list = await api("GET", "/api/history?limit=300");
  $("#main").innerHTML = "";
  $("#main").append(page(h("h1", {}, "History"), h("div", { class: "muted" }, "Every change, by everyone (and Claude). Undo any of them, or go back to any version. Ctrl+Z / Ctrl+Y undo and redo your own last changes."),
    h("div", { class: "card" }, list.length ? list.map(historyRow) : "No changes yet.")));
};

// ============================================================================ AI helper

async function aiCall(kind, body) {
  const r = await api("POST", `/api/ai/${kind}`, body);
  if (r.error) throw new Error(r.error);
  return r;
}

async function aiOutcomes(d) {
  if (S.dirty) await saveNow();
  toast("Asking the AI…");
  try {
    const r = await aiCall("outcomes", { quest: d.__origId || d.id });
    const outs = r.outcomes || [];
    modal(`AI outcomes for ${d.name}`, [h("div", { class: "muted" }, "Check them, then add the ones you like. Nothing changes until you press Add."),
      outs.map((o) => h("div", { class: `card k-${o.kind}` }, h("b", {}, `${o.label} (${o.kind})`), h("div", {}, o.description || ""),
        h("div", { class: "muted", style: { fontSize: "12px" } }, [...(o.effects || []).map((e) => `${e.target} ${e.op} ${e.value}`), ...(o.memories || []).map((m) => `${m.npc} remembers ${m.text}`), ...(o.schedule || []).map((s) => `${s.event} in ${s.delay}d`)].join(" · "))))],
    () => {
      for (const o of outs) { o.id = uniqueOutcome(S.draft, slugify(o.id || o.label)); S.draft.outcomes.push({ effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], items: [], rewards: "", ...o }); }
      touch(true);
    }, "Add these");
  } catch (e) { toast(e.message); }
}

async function aiDialogue(n) {
  const topic = prompt(`What should ${n.name} talk about?`, "asking the player for help");
  if (!topic) return;
  toast("Asking the AI…");
  try {
    const r = await aiCall("dialogue", { npc: n.__origId || n.id, topic });
    const d = { id: uniqueId("dialogues", slugify(r.name || `${n.name} talk`)), name: r.name || `${n.name}: ${topic}`, npc: n.__origId || n.id, start: r.start || (r.nodes[0] || {}).id, nodes: (r.nodes || []).map((x, i) => ({ ...x, x: 40 + (i % 3) * 300, y: 40 + Math.floor(i / 3) * 160, choices: x.choices || [] })), startCondition: "", once: false, priority: 0, notes: `Written by AI: ${topic}` };
    const res = await api("PUT", "/api/item/dialogues", d);
    pushUndo(res.history);
    S.world.dialogues.push(res.item);
    go("dialogues", res.item.id);
  } catch (e) { toast(e.message); }
}

S.aiChat = [];
V.ai = async () => {
  const st = await api("GET", "/api/ai/settings");
  const main = $("#main");
  main.innerHTML = "";
  const presets = st.presets || {};
  const prov = h("select", {}, h("option", { value: "" }, "— choose an AI —"), Object.entries(presets).map(([k, p]) => h("option", { value: k, selected: k === st.provider }, p.name)));
  const base = h("input", { value: st.baseUrl || "", placeholder: "address (filled in for you)" });
  const model = h("input", { value: st.model || "", placeholder: "model name" });
  const key = h("input", { type: "password", placeholder: st.hasKey ? "saved (leave empty to keep it)" : "API key (not needed for Ollama / LM Studio)" });
  prov.onchange = () => { const p = presets[prov.value]; if (p) { base.value = p.baseUrl; model.value = p.model; } };
  const log = h("div", { class: "log" });
  const drawChat = () => { log.innerHTML = ""; for (const m of S.aiChat) log.append(h("div", { class: `e ${m.role === "user" ? "quest" : "event"}` }, h("b", {}, m.role === "user" ? "You" : "AI"), h("div", { class: "linked" }, m.content))); };
  const ask = h("textarea", { rows: 3, placeholder: "Ask anything about your world: “what happens to Willowmere if the player ignores everything?”, “give me 3 quests for the Black Wind”…" });
  const send = async (message) => {
    S.aiChat.push({ role: "user", content: message });
    drawChat();
    try { const r = await aiCall("chat", { message, history: S.aiChat.slice(-10, -1) }); S.aiChat.push({ role: "assistant", content: r.text }); }
    catch (e) { S.aiChat.push({ role: "assistant", content: `⚠ ${e.message}` }); }
    drawChat();
  };
  main.append(page(h("h1", {}, "AI helper"),
    h("div", { class: "muted" }, "Use any AI you like. Your world is sent to it only when you use an AI button or chat here."),
    S.host ? h("div", { class: "card" }, h("h3", {}, "Which AI"),
      h("div", { class: "grid4" }, h("label", {}, "Provider", prov), h("label", {}, "Address", base), h("label", {}, "Model", model), h("label", {}, "Key", key)),
      h("div", { class: "toolbar", style: { marginTop: "10px" } }, h("button", { class: "gold", onclick: async () => { await api("PUT", "/api/ai/settings", { provider: prov.value, baseUrl: base.value, model: model.value, key: key.value || "__keep" }); toast("AI settings saved"); V.ai(); } }, "Save"),
        h("span", { class: "muted" }, "Free and private: install Ollama (ollama.com), run a model, pick “Ollama”. The key stays on this PC; friends can use the AI but never see it."))) :
      h("div", { class: "card" }, st.provider ? `Using the host's AI (${st.provider}${st.model ? ", " + st.model : ""}).` : "The host hasn't chosen an AI yet."),
    h("div", { class: "toolbar" },
      h("button", { onclick: async () => { toast("Looking for plot holes…"); try { const r = await aiCall("plotholes", {}); S.aiChat.push({ role: "assistant", content: r.text }); drawChat(); } catch (e) { toast(e.message); } } }, "🔎 Find plot holes"),
      h("button", { onclick: async () => { toast("Checking the lore…"); try { const r = await aiCall("lorecheck", {}); S.aiChat.push({ role: "assistant", content: r.text }); drawChat(); } catch (e) { toast(e.message); } } }, "📜 Check lore against the data"),
      h("button", { onclick: () => { S.aiChat = []; drawChat(); } }, "Clear chat")),
    h("div", { class: "card" }, log, ask, h("button", { class: "gold", style: { marginTop: "8px" }, onclick: () => { const m = ask.value.trim(); if (m) { ask.value = ""; send(m); } } }, "Send"))));
  drawChat();
};

// ============================================================================ play mode

S.play = S.play || { day: 0, choices: {}, dialogues: [] };
V.play = async () => {
  const P = S.play;
  const plan = { days: Math.max(P.day, 0), choices: P.choices, dialogues: P.dialogues };
  const r = await api("POST", "/api/simulate", plan);
  const f = r.run.final;
  const main = $("#main");
  main.innerHTML = "";
  const active = S.world.quests.filter((q) => f.quests[q.id] === "active");
  const today = r.run.log.filter((l) => l.day === P.day);
  const dialogs = (S.world.dialogues || []);
  const canTalk = dialogs.length ? await api("POST", "/api/check", { plan, conditions: dialogs.map((d) => d.startCondition || "") }) : [];
  main.append(page(
    h("div", { class: "toolbar" }, h("h1", { style: { margin: 0 } }, `Play mode · ${dayWord()} ${P.day}`), h("div", { style: { flex: 1 } }),
      h("button", { class: "gold", onclick: () => { P.day++; V.play(); } }, `Next ${dayWord()} ▶`),
      h("button", { onclick: () => { P.day += 7; V.play(); } }, "+7"),
      h("button", { onclick: () => { savePlayAsPlan(); } }, "Save as test plan"),
      h("button", { class: "danger", onclick: () => { S.play = { day: 0, choices: {}, dialogues: [] }; V.play(); } }, "Restart")),
    h("div", { class: "muted" }, "Play the story as a player: do quests, talk to people, or let days pass and watch what the world does without you."),
    h("div", { class: "grid2", style: { marginTop: "14px" } },
      h("div", {},
        h("div", { class: "card" }, h("h3", {}, "Quests you can do now"),
          active.length ? active.map((q) => {
            const left = Number(q.deadlineDays) > 0 ? (r.run.log.filter((l) => l.ref && l.ref.id === q.id && l.kind === "quest").pop() || { day: P.day }).day + Number(q.deadlineDays) - P.day : null;
            return h("div", { style: { padding: "8px 0", borderBottom: "1px solid var(--line)" } },
              h("b", {}, q.name), left !== null ? h("span", { class: "chip violet", style: { marginLeft: "8px" } }, `${left} ${dayWord()}s left`) : null,
              h("div", { class: "muted" }, q.summary || ""),
              (q.steps || []).length ? playSteps(q) : null,
              h("div", { class: "toolbar", style: { marginTop: "6px" } }, (q.outcomes || []).filter((o) => o.kind !== "expired" && o.kind !== "ignored").map((o) =>
                h("button", { class: "small", onclick: () => { P.choices[q.id] = { outcome: o.id, day: P.day }; V.play(); } }, o.label || o.id))));
          }) : h("div", { class: "muted" }, "Nothing to do right now.")),
        h("div", { class: "card" }, h("h3", {}, "People to talk to"),
          dialogs.length ? dialogs.map((d, i) => h("div", { style: { padding: "4px 0" } },
            h("button", { class: "small", disabled: !canTalk[i], onclick: () => readThrough(d, { plan, onDone: (path) => { P.dialogues.push({ day: P.day, dialogue: d.id, path }); V.play(); } }) }, `Talk: ${d.name}`),
            !canTalk[i] ? h("span", { class: "muted" }, `  (not yet: ${d.startCondition})`) : null)) : h("div", { class: "muted" }, "No dialogue written yet."))),
      h("div", {},
        h("div", { class: "card log" }, h("h3", {}, `What happened on ${dayWord()} ${P.day}`), today.length ? today.map((l) => h("div", { class: `e ${l.kind}` }, l.text, l.changes.length ? h("div", { class: "ch" }, l.changes.map((c) => h("div", {}, c))) : null)) : h("div", { class: "muted" }, "A quiet day.")),
        h("div", { class: "card" }, h("h3", {}, "The world now"),
          h("table", {}, Object.entries(f.vars).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("vars", k)), h("td", {}, JSON.stringify(v))))),
          h("h3", { style: { marginTop: "12px" } }, "How people feel about you"),
          h("table", {}, [...Object.entries(f.npcs).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("npcs", k)), h("td", {}, v))), ...Object.entries(f.factions).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("factions", k)), h("td", {}, v)))]),
          Object.keys(f.inventory || {}).length ? [h("h3", { style: { marginTop: "12px" } }, "Your items"), h("table", {}, Object.entries(f.inventory).map(([k, v]) => h("tr", {}, h("td", {}, nameIn("items", k)), h("td", {}, v))))] : null)))));
};

// Quest steps in play mode: one button per current step (a kill, a boss fight with its real drop roll, a talk...)
function playSteps(q) {
  const P = S.play;
  P.steps = P.steps || {};
  const p = P.steps[q.id] || (P.steps[q.id] = { index: 0, count: 0, tries: 0 });
  const steps = q.steps;
  const finish = () => { const o = (q.outcomes || []).find((x) => x.id === q.completeWith) || (q.outcomes || []).find((x) => x.kind === "completed") || (q.outcomes || [])[0]; if (o) P.choices[q.id] = { outcome: o.id, day: P.day }; };
  const advance = (n = 1) => {
    const st = steps[p.index];
    p.count += n;
    if (p.count >= Math.max(1, Number(st.count) || 1)) { p.index++; p.count = 0; p.tries = 0; if (p.index >= steps.length) { finish(); toast(`${q.name}: done`); } }
    V.play();
  };
  const cur = steps[p.index];
  const action = !cur ? null : cur.kind === "drop"
    ? h("button", { class: "small gold", onclick: () => { p.tries++; const c = cur.chance === "" || cur.chance === undefined ? 1 : Number(cur.chance); if (Math.random() < c) { toast(`${nameIn("items", cur.item)} dropped after ${p.tries} kill${p.tries > 1 ? "s" : ""}!`); advance(); } else { toast(`No drop (${p.tries} kill${p.tries > 1 ? "s" : ""} so far)`); V.play(); } } }, `Kill ${nameIn("npcs", cur.target)}`)
    : h("button", { class: "small gold", onclick: () => advance() }, cur.kind === "kill" ? `Kill one` : cur.kind === "talk" ? "Talk" : "Do it");
  return h("ol", { class: "steplist" }, steps.map((st, i) => h("li", { class: i < p.index ? "done" : i === p.index ? "now" : "" },
    stepText(st), i === p.index && Math.max(1, Number(st.count) || 1) > 1 ? ` (${p.count}/${st.count})` : "", i === p.index ? [" ", action] : null)));
}

async function savePlayAsPlan() {
  const name = prompt("Name this test plan", `Played ${new Date().toLocaleDateString()}`);
  if (!name) return;
  const plans = clone(S.world.plans || []);
  plans.push({ id: uniquePlan(), name, days: Math.max(S.play.day, 30), choices: clone(S.play.choices), dialogues: clone(S.play.dialogues) });
  const r = await api("PUT", "/api/plans", { plans });
  pushUndo(r.history);
  S.world.plans = plans;
  toast("Saved: find it in the Simulator");
}

// ============================================================================ simulator tools: explore, random players, compare

const baseSimulator = renderSimulator;
V.simulator = function () {
  baseSimulator();
  const tools = h("div", { class: "card" }, h("h3", {}, "Test the whole story"),
    h("div", { class: "toolbar" },
      h("button", { onclick: () => runExplore(out) }, "🧭 Auto-explore every choice"),
      h("button", { onclick: () => runRandom(out) }, "🎲 1,000 random players"),
      h("button", { onclick: () => runCompare(out) }, "⚖ Compare two plans")),
    h("div", { class: "muted" }, "Auto-explore tries every combination of choices and finds what can never happen. Random players shows the most common worlds. Compare puts two plans side by side."));
  const out = h("div");
  $(".page").insertBefore(h("div", {}, tools, out), $("#sim-out"));
};

async function runExplore(out) {
  out.innerHTML = "";
  out.append(h("div", { class: "muted" }, "Exploring…"));
  const r = await api("POST", "/api/explore", { days: 60 });
  out.innerHTML = "";
  out.append(h("div", { class: "card" }, h("h3", {}, `Explored ${r.tried}${r.sampled ? ` random combinations (of ${r.total})` : " combinations (all of them)"} over ${r.days} ${dayWord()}s`),
    r.never.length ? [h("div", { style: { color: "var(--red)" } }, `${r.never.length} things can never happen:`), r.never.map((n) => h("div", { class: "issue warning", onclick: () => go(n.kind === "event" ? "events" : "quests", n.id) }, n.text))] : h("div", { style: { color: "var(--jade)" } }, "Everything you wrote can happen in at least one playthrough."),
    h("h3", { style: { marginTop: "14px" } }, `${r.endings.length} different endings`),
    h("table", {}, h("tr", {}, h("th", {}, "How often"), h("th", {}, "Quests ended as"), h("th", {}, "World")),
      r.endings.slice(0, 15).map((e) => h("tr", {}, h("td", {}, e.count), h("td", {}, Object.entries(e.quests).map(([k, v]) => `${nameOf("quests", k)}: ${fmtVal("quests", k, v)}`).join(" · ")),
        h("td", { class: "muted" }, Object.entries(e.vars).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")))))));
}

async function runRandom(out) {
  out.innerHTML = "";
  out.append(h("div", { class: "muted" }, "Simulating 1,000 players…"));
  const r = await api("POST", "/api/random", { players: 1000, days: 60 });
  out.innerHTML = "";
  out.append(h("div", { class: "card" }, h("h3", {}, `${r.players} random players, ${r.days} ${dayWord()}s each (each ignores ~30% of quests)`),
    h("div", { class: "grid2" },
      h("div", {}, h("h3", {}, "World values at the end"), h("table", {}, h("tr", {}, h("th", {}, "Value"), h("th", {}, "Lowest"), h("th", {}, "Average"), h("th", {}, "Highest")),
        Object.entries(r.vars).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("vars", k)), h("td", {}, v.min ?? "-"), h("td", {}, v.avg === null ? Object.entries(v.values).map(([x, c]) => `${x}: ${Math.round((c / r.players) * 100)}%`).join(", ") : v.avg.toFixed(1)), h("td", {}, v.max ?? "-"))))),
      h("div", {}, h("h3", {}, "How quests ended"), h("table", {}, Object.entries(r.quests).map(([q, res]) => h("tr", {}, h("td", {}, nameOf("quests", q)),
        h("td", {}, Object.entries(res).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${fmtVal("quests", q, k)} ${Math.round((c / r.players) * 100)}%`).join(" · ")))))))));
}

async function runCompare(out) {
  const plans = S.world.plans || [];
  if (plans.length < 2) return toast("Save at least two plans first");
  const a = h("select", {}, plans.map((p, i) => h("option", { value: p.id, selected: i === 0 }, p.name)));
  const b = h("select", {}, plans.map((p, i) => h("option", { value: p.id, selected: i === 1 }, p.name)));
  const res = h("div");
  out.innerHTML = "";
  out.append(h("div", { class: "card" }, h("h3", {}, "Compare two plans"), h("div", { class: "toolbar" }, a, h("span", {}, "vs"), b,
    h("button", { class: "gold", onclick: async () => {
      const A = plans.find((p) => p.id === a.value), B = plans.find((p) => p.id === b.value);
      const r = await api("POST", "/api/compare", { a: A, b: B });
      res.innerHTML = "";
      res.append(r.diff.length ? h("table", {}, h("tr", {}, h("th", {}, "What"), h("th", {}, A.name), h("th", {}, B.name)),
        r.diff.map((x) => h("tr", {}, h("td", {}, nameOf(x.section, x.key)), h("td", { style: { color: "var(--jade)" } }, fmtVal(x.section, x.key, x.a)), h("td", { style: { color: "var(--blue)" } }, fmtVal(x.section, x.key, x.b))))) : h("div", { class: "muted" }, "Both plans end in the same world."));
    } }, "Compare")), res));
}

// ============================================================================ quest flow: connect by dragging

const flowView = { x: 30, y: 30, z: 0.9 };
V.flow = () => {
  const main = $("#main");
  main.innerHTML = "";
  const canvas = h("div", { class: "canvas" });
  const layer = h("div", { class: "layer" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  layer.append(svg);
  canvas.append(layer);
  main.append(canvas);
  const saved = JSON.parse(localStorage.getItem("kl-flow") || "{}");
  const pos = {};
  const cards = {};
  const place = (key, x, y) => { pos[key] = saved[key] || { x, y }; };
  S.world.quests.forEach((q, i) => place(`q:${q.id}`, (i % 3) * 330, Math.floor(i / 3) * 260));
  S.world.events.forEach((e, i) => place(`e:${e.id}`, 1080, i * 90));
  let dragLink = null;
  const temp = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const draw = () => {
    svg.innerHTML = "";
    const curve = (x1, y1, x2, y2, color, dash) => {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const mid = (x1 + x2) / 2;
      p.setAttribute("d", `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`);
      p.setAttribute("fill", "none"); p.setAttribute("stroke", color); p.setAttribute("stroke-width", "2"); p.setAttribute("opacity", ".8");
      if (dash) p.setAttribute("stroke-dasharray", "5 4");
      svg.append(p);
    };
    for (const q of S.world.quests) (q.outcomes || []).forEach((o, i) => {
      const port = cards[`q:${q.id}`] && cards[`q:${q.id}`].ports[o.id];
      if (!port) return;
      const a = pos[`q:${q.id}`];
      const x1 = a.x + 280, y1 = a.y + port;
      for (const u of o.unlocks || []) if (pos[`q:${u}`]) curve(x1, y1, pos[`q:${u}`].x, pos[`q:${u}`].y + 20, "#6fa8d6");
      for (const b of o.blocks || []) if (pos[`q:${b}`]) curve(x1, y1, pos[`q:${b}`].x, pos[`q:${b}`].y + 20, "#d0614f", true);
      for (const s of o.schedule || []) if (pos[`e:${s.event}`]) curve(x1, y1, pos[`e:${s.event}`].x, pos[`e:${s.event}`].y + 18, "#d8b46a");
    });
    if (dragLink) svg.append(temp);
  };
  const fsig = scopeSignal("flow");
  const toLayer = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left - flowView.x) / flowView.z, y: (e.clientY - r.top - flowView.y) / flowView.z }; };
  const movable = (el, key) => {
    let d = null;
    el.addEventListener("mousedown", (e) => { if (e.target.classList.contains("port")) return; e.stopPropagation(); e.preventDefault(); d = { x: e.clientX, y: e.clientY, px: pos[key].x, py: pos[key].y }; });
    window.addEventListener("mousemove", (e) => { if (!d) return; pos[key] = { x: d.px + (e.clientX - d.x) / flowView.z, y: d.py + (e.clientY - d.y) / flowView.z }; el.style.left = `${pos[key].x}px`; el.style.top = `${pos[key].y}px`; draw(); }, { signal: fsig });
    window.addEventListener("mouseup", () => { if (d) { d = null; saved[key] = pos[key]; localStorage.setItem("kl-flow", JSON.stringify(saved)); } }, { signal: fsig });
  };
  for (const q of S.world.quests) {
    const key = `q:${q.id}`;
    const ports = {};
    const el = h("div", { class: "bcard blue", style: { left: `${pos[key].x}px`, top: `${pos[key].y}px`, width: "280px" }, "data-drop": key },
      h("div", { style: { fontWeight: 600 } }, h("a", { class: "wl", onclick: () => go("quests", q.id) }, q.name), Number(q.deadlineDays) > 0 ? h("span", { class: "chip violet", style: { marginLeft: "6px" } }, `${q.deadlineDays}d`) : null),
      (q.outcomes || []).map((o, i) => {
        const row = h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", marginTop: "6px" } },
          h("span", {}, h("span", { class: `chip ${o.kind === "completed" ? "jade" : o.kind === "failed" ? "red" : o.kind === "alternative" ? "gold" : "violet"}` }, o.kind), " ", o.label || o.id),
          h("span", { class: "port", title: "Drag to a quest (unlocks it) or an event (it happens later)", style: { width: "14px", height: "14px", borderRadius: "50%", background: "var(--gold)", cursor: "crosshair", marginRight: "-19px" },
            onmousedown: (e) => { e.stopPropagation(); e.preventDefault(); dragLink = { q, o, start: toLayer(e) }; } }));
        ports[o.id] = 44 + i * 26;
        return row;
      }));
    cards[key] = { el, ports };
    movable(el, key);
    layer.append(el);
  }
  for (const e of S.world.events) {
    const key = `e:${e.id}`;
    const el = h("div", { class: "bcard gold", style: { left: `${pos[key].x}px`, top: `${pos[key].y}px`, width: "220px", minHeight: "40px" }, "data-drop": key }, h("a", { class: "wl", onclick: () => go("events", e.id) }, e.name));
    cards[key] = { el, ports: {} };
    movable(el, key);
    layer.append(el);
  }
  window.addEventListener("mousemove", (e) => {
    if (!dragLink) return;
    const p = toLayer(e);
    temp.setAttribute("d", `M${dragLink.start.x},${dragLink.start.y} L${p.x},${p.y}`);
    temp.setAttribute("stroke", "#f1d28a"); temp.setAttribute("stroke-width", "2"); temp.setAttribute("fill", "none"); temp.setAttribute("stroke-dasharray", "4 3");
    draw();
  }, { signal: fsig });
  window.addEventListener("mouseup", async (e) => {
    if (!dragLink || fsig.aborted) return;
    const { q, o } = dragLink;
    dragLink = null;
    const target = document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest && x.closest("[data-drop]")).find(Boolean);
    draw();
    if (!target) return;
    const [kind, id] = target.dataset.drop.split(":");
    const item = clone(q);
    const out = item.outcomes.find((x) => x.id === o.id);
    if (kind === "q") {
      if (id === q.id) return;
      const block = confirm(`Should “${o.label || o.id}” BLOCK this quest? (Cancel = it UNLOCKS it)`);
      ensure(out, block ? "blocks" : "unlocks");
      if (!out[block ? "blocks" : "unlocks"].includes(id)) out[block ? "blocks" : "unlocks"].push(id);
      if (!block) { const tq = S.world.quests.find((x) => x.id === id); if (tq && !tq.locked) { const t2 = clone(tq); t2.locked = true; await api("PUT", "/api/item/quests", t2); } }
    } else {
      const delay = Number(prompt(`How many ${dayWord()}s later does it happen?`, "3"));
      if (isNaN(delay)) return;
      ensure(out, "schedule").push({ event: id, delay });
    }
    const r = await api("PUT", "/api/item/quests", item);
    pushUndo(r.history);
    const i = S.world.quests.findIndex((x) => x.id === q.id);
    S.world.quests[i] = r.item;
    toast("Connected");
    V.flow();
  });
  draw();
  canvas.append(h("div", { class: "hint" }, "Drag the gold dot of an outcome onto a quest (unlock or block it) or onto an event (it happens N days later) · drag cards to arrange · Ctrl+Z undoes"));
  panZoom(canvas, layer, flowView);
};

// ============================================================================ world map

const mapView = { x: 20, y: 20, z: 0.6 };
V.map = async (mapId) => {
  const maps = S.world.maps || [];
  const main = $("#main");
  main.innerHTML = "";
  S.mapSel = mapId || S.mapSel || (maps[0] || {}).id;
  const m = maps.find((x) => x.id === S.mapSel);
  const upload = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", style: { display: "none" }, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(file); });
    const up = await api("POST", "/api/maps/image", { name: file.name, dataUrl });
    const item = { id: uniqueId("maps", slugify(file.name.replace(/\.\w+$/, ""))), name: file.name.replace(/\.\w+$/, ""), image: up.file, pins: [] };
    const r = await api("PUT", "/api/item/maps", item);
    pushUndo(r.history);
    S.world.maps.push(r.item);
    S.mapSel = r.item.id;
    V.map();
  } });
  const bar = h("div", { class: "toolbar", style: { position: "absolute", top: "12px", left: "12px", zIndex: 3, background: "#0b0d12dd", padding: "8px", borderRadius: "8px" } },
    maps.length ? h("select", { onchange: (e) => V.map(e.target.value) }, maps.map((x) => h("option", { value: x.id, selected: x.id === S.mapSel }, x.name))) : null,
    h("button", { class: "gold", onclick: () => upload.click() }, "Upload a map image"),
    m ? h("button", { onclick: () => { S.pinMode = true; toast("Click the map where the pin goes"); } }, "+ Pin") : null, upload);
  const canvas = h("div", { class: "canvas" });
  main.append(canvas);
  canvas.append(bar);
  if (!m) { canvas.append(h("div", { class: "hint", style: { bottom: "auto", top: "70px" } }, "Upload your world map (png/jpg). Then pin quests, places, characters and events on it.")); return; }
  const layer = h("div", { class: "layer" });
  const img = h("img", { src: `/maps/${encodeURIComponent(m.image)}?code=${encodeURIComponent(S.me.code)}`, style: { display: "block", userSelect: "none", pointerEvents: "none" } });
  layer.append(img);
  canvas.append(layer);
  const savePins = async () => { const r = await api("PUT", "/api/item/maps", m); pushUndo(r.history); };
  const drawPins = () => {
    const psig = scopeSignal("pins");
    for (const p of layer.querySelectorAll(".pin")) p.remove();
    for (const pin of m.pins || []) {
      const it = (S.world[pin.type] || []).find((x) => x.id === pin.ref);
      const el = h("div", { class: "pin", title: it ? it.name || it.title : pin.ref, style: { position: "absolute", left: `${pin.x * img.naturalWidth}px`, top: `${pin.y * img.naturalHeight}px`, transform: "translate(-50%, -100%)", cursor: "pointer" } },
        h("div", { style: { background: pin.type === "quests" ? "var(--blue)" : pin.type === "events" ? "var(--gold)" : pin.type === "npcs" ? "var(--violet)" : "var(--jade)", color: "#111", padding: "3px 8px", borderRadius: "10px", fontSize: `${14 / mapView.z}px`, fontWeight: 700, whiteSpace: "nowrap", boxShadow: "0 4px 10px #000a" } }, it ? it.name || it.title : pin.ref),
        h("div", { style: { width: "2px", height: `${14 / mapView.z}px`, background: "#fff", margin: "0 auto" } }));
      let d = null;
      el.addEventListener("mousedown", (e) => { e.stopPropagation(); e.preventDefault(); d = { x: e.clientX, y: e.clientY, px: pin.x, py: pin.y, moved: false }; });
      window.addEventListener("mousemove", (e) => { if (!d) return; d.moved = true; pin.x = d.px + (e.clientX - d.x) / mapView.z / img.naturalWidth; pin.y = d.py + (e.clientY - d.y) / mapView.z / img.naturalHeight; el.style.left = `${pin.x * img.naturalWidth}px`; el.style.top = `${pin.y * img.naturalHeight}px`; }, { signal: psig });
      window.addEventListener("mouseup", () => { if (!d) return; const moved = d.moved; d = null; if (moved) savePins(); else if (it) popupPage({ type: pin.type, id: pin.ref }); }, { signal: psig });
      el.addEventListener("contextmenu", (e) => { e.preventDefault(); if (confirm("Remove this pin?")) { m.pins = m.pins.filter((x) => x !== pin); savePins(); drawPins(); } });
      layer.append(el);
    }
  };
  img.onload = drawPins;
  canvas.addEventListener("click", (e) => {
    if (!S.pinMode) return;
    S.pinMode = false;
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left - mapView.x) / mapView.z / img.naturalWidth, y = (e.clientY - r.top - mapView.y) / mapView.z / img.naturalHeight;
    const type = h("select", {}, ["locations", "quests", "events", "npcs", "factions", "lore"].map((t) => h("option", { value: t }, label(t))));
    const ref = h("input", { list: "dl-pin" });
    const fill = () => datalist("dl-pin", (S.world[type.value] || []).map((x2) => ({ value: x2.id, label: x2.name || x2.title })));
    type.onchange = fill; fill();
    modal("Pin", [h("div", { class: "grid2" }, h("label", {}, "What", type), h("label", {}, "Which", ref))], () => { ensure(m, "pins").push({ id: `p${Date.now().toString(36)}`, type: type.value, ref: ref.value, x, y }); savePins(); drawPins(); }, "Add pin");
  });
  canvas.append(h("div", { class: "hint" }, "+ Pin then click the map · drag pins to move · right-click a pin to remove · click a pin to open its page"));
  panZoom(canvas, layer, mapView, drawPins);
};

// ============================================================================ real players + Roblox

V.players = async () => {
  const [t, reports] = await Promise.all([api("GET", "/api/telemetry"), api("GET", "/api/playtests")]);
  $("#main").innerHTML = "";
  const title = h("input", { maxlength: 120, placeholder: "What went wrong?" });
  const steps = h("textarea", { rows: 4, maxlength: 5000, placeholder: "Steps to reproduce, what you expected, and what happened" });
  const device = h("input", { maxlength: 160, value: navigator.userAgent || "Browser", placeholder: "Device / platform" });
  const screenshot = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp" });
  const submit = async () => {
    if (!title.value.trim() || !steps.value.trim()) return toast("Add a title and steps to reproduce");
    const file = screenshot.files && screenshot.files[0];
    if (file && file.size > 5 * 1024 * 1024) return toast("Screenshots must be 5 MB or smaller");
    let screenshotDataUrl = "";
    if (file) screenshotDataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
    try { await api("POST", "/api/playtests", { title: title.value.trim(), steps: steps.value.trim(), device: device.value.trim(), screenshotDataUrl }); }
    catch (e) { toast(e.message); return; }
    toast("Playtest report sent to the team"); V.players();
  };
  const imageAuth = `code=${encodeURIComponent(S.me.code || "")}&guest=${encodeURIComponent(S.me.guest || "")}&name=${encodeURIComponent(S.me.name || "Guest")}`;
  const reportList = reports.length ? reports.map((r) => h("div", { class: "card" },
    h("div", { class: "toolbar" }, h("h3", { style: { margin: 0 } }, r.title), h("span", { class: `chip ${r.status === "resolved" ? "jade" : "gold"}` }, r.status), h("span", { class: "spacer" }), h("span", { class: "muted small" }, `${r.by || "Guest"} · ${new Date(r.created).toLocaleString()}`)),
    h("div", { class: "muted small" }, `Fatewright ${r.version || "unknown version"}${r.projectVersion ? ` · project ${r.projectVersion}` : ""} · ${r.device || "unknown device"}`), h("pre", { class: "code", style: { whiteSpace: "pre-wrap" } }, r.steps),
    r.screenshot ? h("img", { src: `/uploads/${encodeURIComponent(r.screenshot)}?${imageAuth}`, alt: "Playtest screenshot", style: { maxWidth: "100%", maxHeight: "420px", objectFit: "contain", marginTop: "8px", borderRadius: "8px" } }) : null,
    S.host || S.role === "editor" ? h("button", { class: "small", onclick: async () => { await api("POST", "/api/playtests/status", { id: r.id, status: r.status === "open" ? "resolved" : "open" }); V.players(); } }, r.status === "open" ? "Mark resolved" : "Reopen") : null)) : h("div", { class: "card muted" }, "No playtest reports yet.");
  $("#main").append(page(h("h1", {}, "Playtest inbox"),
    h("div", { class: "muted" }, "Share bugs with the team. Reports stay in this project's local data, with the app version, device, reproduction steps and an optional screenshot."),
    h("div", { class: "card" }, h("h3", {}, "Report a playtest issue"), h("label", {}, "Title", title), h("label", {}, "Steps and expected result", steps), h("label", {}, "Device / platform", device), h("label", {}, "Screenshot (optional, up to 5 MB)", screenshot), h("button", { class: "gold", onclick: submit }, "Send report")),
    h("h2", {}, `Reports (${reports.filter((r) => r.status === "open").length} open)`), reportList,
    h("h2", {}, "Roblox playtest activity"), h("div", { class: "muted" }, "For quest and event totals, turn on “Send playtest results” in the Fatewright Studio plugin."),
    h("div", { class: "stats" }, h("div", { class: "stat" }, h("div", { class: "v" }, t.total), h("div", { class: "l" }, "Things recorded")), h("div", { class: "stat" }, h("div", { class: "v" }, t.players), h("div", { class: "l" }, "Players"))),
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h3", {}, "How quests ended"), Object.keys(t.quests).length ? h("table", {}, Object.entries(t.quests).map(([q, res]) => h("tr", {}, h("td", {}, nameOf("quests", q)), h("td", {}, Object.entries(res).map(([k, c]) => `${fmtVal("quests", q, k)}: ${c}`).join(" · "))))) : h("div", { class: "muted" }, "Nothing yet.")),
      h("div", { class: "card" }, h("h3", {}, "Events that happened"), Object.keys(t.events).length ? h("table", {}, Object.entries(t.events).map(([e, c]) => h("tr", {}, h("td", {}, nameOf("events", e)), h("td", {}, c)))) : h("div", { class: "muted" }, "Nothing yet.")))));
};

V.roblox = () => {
  const code = (s) => h("pre", { class: "code", style: { padding: "12px", whiteSpace: "pre-wrap" } }, s);
  $("#main").innerHTML = "";
  const pluginState = h("span", { class: "chip" }, "checking...");
  api("GET", "/api/roblox/plugin").then((st) => { pluginState.textContent = st.message; pluginState.className = `chip ${st.installed ? "jade" : "red"}`; }).catch(() => {});
  $("#main").append(page(h("h1", {}, "Roblox"),
    h("div", { class: "card" }, h("h3", {}, "1. The Fatewright plugin ", pluginState),
      h("p", { class: "muted" }, "The app puts the plugin into Roblox Studio by itself every time it starts, and updates it when there's a new one. Restart Studio once after the first install, then press the Fatewright button on the Plugins tab. The first time, Studio asks to allow requests to localhost: allow it."),
      h("p", { class: "muted" }, "Open any place of your game: the plugin finds this game's project from the Place ID (it asks once if the place isn't linked yet), scans the place's quests (read only) and, with Auto-sync on, keeps ReplicatedStorage.Fatewright (StoryData + StoryRuntime) up to date. See Game quests for what it found.")),
    h("div", { class: "card" }, h("h3", {}, "2. Run the story in your game (server script)"),
      code(`local ReplicatedStorage = game:GetService("ReplicatedStorage")
local StoryRuntime = require(ReplicatedStorage.Fatewright.StoryRuntime)
local StoryData = require(ReplicatedStorage.Fatewright.StoryData)
local today = StoryRuntime.Clock(600) -- one story day = 10 minutes of real time

game.Players.PlayerAdded:Connect(function(player)
	local saved = nil -- load the player's story state from your DataStore here
	local story = StoryRuntime.new(StoryData, saved, player.UserId)
	story.OnChange = function(kind, info)
		print(player.Name, kind, info.Quest or info.Event)
	end
	task.spawn(function()
		while player.Parent do
			story:AdvanceTo(today()) -- deadlines run out, events fire, quests appear
			task.wait(5)
		end
	end)
	-- quest steps:                          local drops = story:Killed("sea_king")  -- counts kills, rolls drops
	--                                       story:Progress("talk", "old_wen")      -- talk / collect / reach / use
	--                                       story:StepOf("first_steps").Text       -- "Defeat 3 Bandit" (for the quest UI)
	-- when the player finishes something:  story:Resolve("missing_caravan", "saved")
	-- an NPC's line:                       story:Bark("elder_mo")
	-- a conversation:                      local talk = story:Talk("tao_plea"); talk:Choose("help")
	-- save:                                yourStore:SetAsync(player.UserId, story:Serialize())
end)`)),
    h("div", { class: "card" }, h("h3", {}, "3. See what players did"),
      h("p", { class: "muted" }, "Turn on “Send playtest results to the app” in the plugin. During Studio playtests the runtime reports quests and events here: "), h("a", { class: "wl", href: "#players" }, "Real players")),
    h("div", { class: "card" }, h("h3", {}, "Files"),
      h("button", { onclick: async () => download("StoryRuntime.luau", await api("GET", "/api/roblox/runtime"), "text/plain") }, "Download StoryRuntime.luau"), " ",
      h("button", { onclick: async () => download("StoryData.luau", await api("GET", "/api/export/luau"), "text/plain") }, "Download StoryData.luau"))));
};

// ============================================================================ table editing

const TABLE_COLS = {
  quests: ["name", "type", "region", "giver", "deadlineDays", "startDay"], events: ["name", "description"], variables: ["name", "type", "initial", "min", "max", "category"],
  npcs: ["name", "race", "role", "faction", "location", "attitude"], factions: ["name", "attitude", "description"], locations: ["name", "region", "description"],
  races: ["name", "epithet", "passive", "limitation"], items: ["name", "kind", "grade", "description"], lore: ["title", "tags"], notes: ["title"], dialogues: ["name", "npc", "startCondition"],
};
V.table = () => {
  const type = decodeURIComponent(location.hash.slice(1)).split("/")[1];
  const cols = TABLE_COLS[type] || ["name"];
  const list = S.world[type] || [];
  $("#main").innerHTML = "";
  const bases = {};
  const save = async (x) => {
    const r = await api("PUT", `/api/item/${type}`, { ...x, __base: bases[x.id] });
    pushUndo(r.history);
    bases[x.id] = clone(r.item);
  };
  $("#main").append(page(h("div", { class: "toolbar" }, h("h1", { style: { margin: 0 } }, `${LABELS[type]} — table`), h("button", { onclick: () => go(type) }, "Back to the list")),
    h("div", { class: "muted" }, "Edit many entries at once. Each cell saves when you leave it."),
    h("table", { style: { marginTop: "12px" } }, h("tr", {}, h("th", {}, "id"), cols.map((c) => h("th", {}, c))),
      list.map((x) => {
        bases[x.id] = clone(x);
        return h("tr", {}, h("td", {}, h("a", { class: "wl", href: `#${type}/${encodeURIComponent(x.id)}` }, x.id)),
          cols.map((c) => h("td", {}, h("input", { value: Array.isArray(x[c]) ? x[c].join(", ") : x[c] ?? "", onchange: (e) => {
            const v = e.target.value, old = bases[x.id][c];
            x[c] = Array.isArray(old) ? v.split(",").map((s2) => s2.trim()).filter(Boolean) : typeof old === "number" ? Number(v) : v;
            save(x);
          } }))));
      }))));
};

const baseRenderCollection = renderCollection;
renderCollection = function (type, keep) {
  baseRenderCollection(type, keep);
  const bar = $(".list .bar");
  if (bar && TABLE_COLS[type]) bar.append(h("button", { title: "Edit as a table", onclick: () => go("table", type) }, "▦"));
};

// ============================================================================ command palette (Ctrl+K)

window.openPalette = () => {
  const views = [["dashboard", "Dashboard"], ["quests", "Quests"], ["flow", "Quest flow"], ["events", "Events"], ["dialogues", "Dialogue"], ["timeline", "Timeline"], ["board", "Storyboard"], ["lore", "Lore"], ["map", "World map"], ["simulator", "Simulator"], ["play", "Play mode"], ["graph", "Consequence map"], ["problems", "Problems"], ["ai", "AI helper"], ["roblox", "Roblox"], ["history", "History"], ["export", "Export / import"], ["help", "Help"]];
  const input = h("input", { placeholder: "Go to… (type a name, a screen, or “new quest”)" });
  const results = h("div", { style: { maxHeight: "50vh", overflow: "auto", marginTop: "8px" } });
  const back = h("div", { class: "modal-back", onclick: (e) => { if (e.target === back) back.remove(); } });
  back.append(h("div", { class: "modal" }, input, results));
  document.body.append(back);
  let items = [];
  const fill = () => {
    const q = input.value.toLowerCase().trim();
    items = [];
    if (q.startsWith("new")) for (const t of Object.keys(LABELS)) if (!["comments", "maps"].includes(t) && `new ${label(t)}`.includes(q)) items.push({ text: `New ${label(t)}`, run: () => { go(t); setTimeout(() => newItem(t), 50); } });
    for (const [v, n] of views) if (!q || n.toLowerCase().includes(q)) items.push({ text: `→ ${n}`, run: () => go(v) });
    for (const t of Object.keys(LABELS)) for (const x of S.world[t] || []) {
      const name = x.name || x.title || x.text || x.id;
      if (q && (String(name).toLowerCase().includes(q) || x.id.toLowerCase().includes(q))) items.push({ text: `${name}  ·  ${label(t)}`, run: () => (t === "comments" ? null : go(t, x.id)) });
    }
    items = items.slice(0, 40);
    results.innerHTML = "";
    items.forEach((it, i) => results.append(h("div", { class: `row ${i === 0 ? "on" : ""}`, onclick: () => { back.remove(); it.run(); } }, it.text)));
  };
  input.addEventListener("input", fill);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && items[0]) { back.remove(); items[0].run(); } if (e.key === "Escape") back.remove(); });
  fill();
  setTimeout(() => input.focus(), 30);
};

// ============================================================================ sharing (with "Invite a friend online")

window.openShare2 = async () => {
  if (!S.host) return openShare();
  const s = await api("GET", "/api/share");
  const onlineBox = h("div");
  const drawOnline = (o) => {
    onlineBox.innerHTML = "";
    if (o.status === "on" && o.url) {
      const editLink = `${o.url}/?join=${s.code}`, viewLink = `${o.url}/?join=${s.viewCode}`;
      onlineBox.append(h("div", { style: { color: "var(--jade)" } }, "● Online. Send your friend this link:"),
        h("div", { class: "toolbar" }, h("input", { value: editLink, readonly: true, onclick: (e) => e.target.select() }), h("button", { class: "gold", onclick: () => { navigator.clipboard.writeText(editLink); toast("Link copied"); } }, "Copy")),
        h("div", { class: "muted" }, "Only watching, not editing? Send this one instead:"),
        h("div", { class: "toolbar" }, h("input", { value: viewLink, readonly: true, onclick: (e) => e.target.select() }), h("button", { onclick: () => { navigator.clipboard.writeText(viewLink); toast("Link copied"); } }, "Copy")),
        h("button", { class: "danger", onclick: async () => drawOnline(await api("POST", "/api/online/stop")) }, "Stop sharing online"));
    } else if (o.status === "downloading" || o.status === "starting") {
      onlineBox.append(h("div", { class: "muted" }, o.status === "downloading" ? "Setting up the connection (first time only, ~1 minute)…" : "Connecting…"));
      setTimeout(async () => drawOnline(await api("GET", "/api/online")), 1500);
    } else {
      onlineBox.append(o.error ? h("div", { class: "error" }, o.error) : null,
        h("button", { class: "gold", onclick: async () => drawOnline(await api("POST", "/api/online/start")) }, "🌐 Invite a friend online"),
        h("div", { class: "muted", style: { marginTop: "6px" } }, "Makes a private internet link to this app. Your friend just opens it. Free, no account, no router setup (it uses Cloudflare's free secure link behind the scenes). Close the app or press Stop to end it."));
    }
  };
  drawOnline(s.online);
  const name = h("input", { value: S.me.name });
  modal("Work on this world with friends", [
    h("h3", {}, "Anywhere in the world"), onlineBox,
    h("h3", { style: { marginTop: "18px" } }, "Same Wi-Fi"),
    s.addresses.map((a) => h("div", {}, h("code", {}, `${a}/?join=${s.code}`))),
    h("div", { class: "muted" }, "The first time, Windows may ask to allow Node.js on private networks: allow it."),
    h("h3", { style: { marginTop: "18px" } }, "Codes"),
    h("div", {}, "Edit code: ", h("b", { style: { fontFamily: "var(--mono)", color: "var(--bright)", fontSize: "20px" } }, s.code), "   View-only code: ", h("b", { style: { fontFamily: "var(--mono)", fontSize: "20px" } }, s.viewCode)),
    h("div", { class: "muted" }, "New codes every time the app starts, so old links stop working."),
    h("label", {}, "Your name (shown to friends)", name),
  ], () => { S.me.name = name.value.trim() || "Host"; localStorage.setItem("kl-name", S.me.name); sendPresence(); });
};

// ============================================================================ comments: @mention alerts

const baseOnRemote = onRemote;
onRemote = function (c) {
  if (c.kind === "item" && c.type === "comments" && c.author !== S.me.name && new RegExp(`@${S.me.name.replace(/\W/g, "")}\\b`, "i").test(c.item.text || "")) {
    const [t, id] = String(c.item.target).split(":");
    toast(`${c.author} mentioned you on ${label(t)} “${id}”`);
  }
  baseOnRemote(c);
};

// ============================================================================ first-run tour

window.afterStart = () => {
  if (S.role === "viewer") document.body.insertAdjacentHTML("afterbegin", `<div style="position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:70" class="chip gold">View only</div>`);
  if (localStorage.getItem("kl-tour") || location.search.includes("notour")) return;
  const steps = [
    ["Welcome to Fatewright", "Plan a story where the world remembers what the player did, what they didn't do, and what followed. This tour takes a minute."],
    ["Quests", "Each quest says what happens for every way it can go: completed, failed, another way, and when the player ignores it until time runs out. That last one is what makes the world feel alive."],
    ["Consequences", "Outcomes change world values, how characters and factions feel, what they remember, set off events days later, unlock or block quests, and give items."],
    ["Test it", "Simulator and Play mode play the story day by day. Auto-explore finds things that can never happen. The Consequence map shows what touches what."],
    ["Lore and links", "Write lore and type [[Name]] to underline a name. Click it to see everything about them: their quests, lore, and mentions."],
    ["Friends, AI and Roblox", "Share invites friends to edit live. AI helper works with any AI. The Roblox page and the Studio plugin put the story in your game. Press Ctrl+K any time to jump anywhere."],
  ];
  let i = 0;
  const show = () => {
    for (const b of document.querySelectorAll(".tour")) b.remove();
    const [t, text] = steps[i];
    const back = h("div", { class: "modal-back tour" });
    back.append(h("div", { class: "modal" }, h("div", { class: "muted" }, `${i + 1} / ${steps.length}`), h("h2", {}, t), h("p", {}, text),
      h("div", { class: "toolbar", style: { justifyContent: "flex-end" } },
        h("button", { onclick: () => { localStorage.setItem("kl-tour", "1"); back.remove(); } }, "Skip"),
        h("button", { class: "gold", onclick: () => { i++; if (i >= steps.length) { localStorage.setItem("kl-tour", "1"); back.remove(); } else show(); } }, i === steps.length - 1 ? "Start" : "Next"))));
    document.body.append(back);
  };
  show();
};

// ============================================================================ export page (all formats)

V.export = () => {
  const file = h("input", { type: "file", accept: ".json" });
  const dl = (name, path, type) => h("button", { onclick: async () => download(name, await api("GET", path), type) }, name);
  $("#main").innerHTML = "";
  $("#main").append(page(h("h1", {}, "Export / import"),
    h("div", { class: "card" }, h("h3", {}, "For Roblox"), h("p", { class: "muted" }, "The Studio plugin does this for you (see the Roblox page). Or download the files:"),
      h("div", { class: "toolbar" }, dl("StoryData.luau", "/api/export/luau", "text/plain"), dl("StoryRuntime.luau", "/api/roblox/runtime", "text/plain"))),
    h("div", { class: "card" }, h("h3", {}, "Dialogue for other engines and tools"),
      h("div", { class: "toolbar" }, dl("dialogue.ink", "/api/export/ink", "text/plain"), dl("dialogue.yarn", "/api/export/yarn", "text/plain"), dl("voice-script.csv", "/api/export/voice", "text/csv")),
      h("p", { class: "muted" }, "Ink (Inky / Unity), Yarn Spinner, and a voice-actor script you can open in Excel or Google Sheets.")),
    h("div", { class: "card" }, h("h3", {}, "Story bible (PDF)"), h("p", { class: "muted" }, "Every quest, outcome, character, faction, race, item, place, lore page and conversation on one page. Opens in a new window; print it and choose “Save as PDF”."),
      h("button", { class: "gold", onclick: async () => { const w = window.open(""); w.document.write(await api("GET", "/api/export/bible")); w.document.close(); } }, "Open the story bible")),
    h("div", { class: "card" }, h("h3", {}, "Backup"), h("p", { class: "muted" }, "The whole world as JSON. The app also keeps the last 40 saves in data/backups, and every change in History."),
      dl(`${slugify(S.world.meta.name)}.json`, "/api/export/json", "application/json")),
    S.host ? h("div", { class: "card" }, h("h3", {}, "Import"), h("p", { class: "muted" }, "Replace the whole world with a Fatewright JSON file (the current one is backed up first)."), file,
      h("button", { class: "danger", style: { marginTop: "8px" }, onclick: async () => {
        const f = file.files[0];
        if (!f || !confirm("Replace the whole world with this file?")) return;
        await api("POST", "/api/import", JSON.parse(await f.text()));
        toast("Imported");
      } }, "Import")) : null));
};

const baseHelp = renderHelp;
V.help = () => {
  baseHelp();
  $(".help").append(
    h("h3", {}, "Dialogue"),
    h("p", {}, "Conversations are trees: lines, player choices, and what each choice changes (attitudes, memories, items, starting or finishing a quest). Read through any conversation, or play it in Play mode where choices you can't make yet are hidden."),
    h("h3", {}, "Quest flow and world map"),
    h("p", {}, "Quest flow: drag an outcome's gold dot onto another quest to unlock/block it, or onto an event to make it happen days later. World map: upload your map image and pin quests, places, characters and events on it."),
    h("h3", {}, "Undo, history and comments"),
    h("p", {}, h("span", { class: "kbd" }, "Ctrl+Z"), " / ", h("span", { class: "kbd" }, "Ctrl+Y"), " undo and redo your changes. History shows every change by everyone, and any of them can be undone or restored. Comments sit on any entry; @name mentions a friend. ", h("span", { class: "kbd" }, "Ctrl+K"), " jumps anywhere."),
    h("h3", {}, "When two people edit the same thing"),
    h("p", {}, "Only the fields each person changed are saved, so both edits survive. Outcomes and dialogue lines merge one by one."),
    h("h3", {}, "AI"),
    h("p", {}, "AI helper works with OpenAI, Anthropic, Gemini, OpenRouter, Groq, Mistral, DeepSeek, any OpenAI-compatible service, or free local models with Ollama or LM Studio."),
    h("h3", {}, "Roblox"),
    h("p", {}, "The Fatewright Studio plugin syncs the story into your place (ReplicatedStorage.Fatewright) and StoryRuntime runs it in the game. See the Roblox page."));
};

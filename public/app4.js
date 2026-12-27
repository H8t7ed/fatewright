// Fatewright app, part 4: the Design tab. Board (cards from templates, "Copy for Discord"), templates,
// the stat database (moves and stats read from the game), How damage works (the formula read from the
// game's code), the damage calculator and Rebalance mode. Uses app.js / app2.js / app3.js helpers.
"use strict";

// ============================================================================ tab switch + nav

const inDesign = () => (location.hash || "").startsWith("#d-");
window.renderDesignNav = (nav) => {
  const item = (view, text, n) => h("a", { class: S.view === view ? "on" : "", href: `#${view}` }, text, n ? h("span", { class: "n" }, n) : null);
  const c = S.world.meta.combat;
  const openCards = (S.world.cards || []).filter((x) => x.column !== doneColumn()).length;
  nav.append(
    item("d-home", "Design overview"),
    h("div", { class: "group" }, "Plan"),
    item("d-board", "Board", openCards), item("d-roadmap", "Roadmap"), item("d-templates", "Templates"),
    h("div", { class: "group" }, "Numbers"),
    item("d-stats", "Stat database", c ? c.abilities.length : 0), item("d-damage", "How damage works"), item("d-calc", "Damage calculator"),
    item("d-rebalance", "Rebalance", (S.world.passes || []).filter((p) => p.status !== "approved").length),
  );
};

function addTabSwitch() {
  if ($("#tab-switch")) return paintTabs();
  const sw = h("div", { id: "tab-switch", class: "tab-switch" },
    h("button", { "data-tab": "story", onclick: () => go(localStorage.getItem("fw-story-view") || "dashboard") }, "Story"),
    h("button", { "data-tab": "design", onclick: () => go(localStorage.getItem("fw-design-view") || "d-home") }, "Design"));
  $(".top .brand").after(sw);
  paintTabs();
}
function paintTabs() {
  const home = window.isHomeView && window.isHomeView((location.hash || "#home").slice(1).split("/")[0]);
  for (const b of document.querySelectorAll("#tab-switch button")) b.classList.toggle("on", !home && (b.dataset.tab === "design") === inDesign());
}
window.addEventListener("hashchange", () => {
  const v = (location.hash || "#dashboard").slice(1).split("/")[0];
  if (!(window.isHomeView && window.isHomeView(v))) localStorage.setItem(inDesign() ? "fw-design-view" : "fw-story-view", v);
  paintTabs();
});

// ============================================================================ templates

const KEYS = ["Z", "X", "C", "V", "F"];
const BUILTIN_TEMPLATES = [
  { id: "content", name: "Content Request", sections: [
    { id: "moveset", title: "Moveset (if applicable)", repeat: KEYS, fields: [{ id: "name", label: "Name" }, { id: "effect", label: "Effect", kind: "long" }, { id: "video", label: "Video", kind: "link" }, { id: "cooldown", label: "Cooldown", kind: "number" }] },
    { id: "npc", title: "NPC Info (if applicable)", fields: [{ id: "name", label: "NPC Name" }, { id: "role", label: "Role", kind: "select", options: ["", "quest giver", "vendor", "boss", "skillset giver", "trainer", "other"] }, { id: "location", label: "Location" }, { id: "model", label: "Model Ref (image/link)", kind: "link", required: "if NPC" }, { id: "personality", label: "Personality / Dialogue Notes", kind: "long" }, { id: "voice", label: "Voice Lines (if any)", kind: "long" }] },
    { id: "quest", title: "Quest Info (if applicable)", fields: [{ id: "name", label: "Quest Name" }, { id: "giver", label: "Giver NPC" }, { id: "trigger", label: "Trigger / Unlock Condition" }, { id: "objectives", label: "Objectives (step by step, one per line)", kind: "long" }, { id: "rewards", label: "Rewards" }, { id: "repeatable", label: "Repeatable?", kind: "check" }] },
    { id: "assets", title: "Required Assets (check off as provided)", fields: [{ id: "models", label: "Model Images/Refs", kind: "check" }, { id: "anims", label: "Animation Videos", kind: "check" }, { id: "vfx", label: "VFX Refs | Not Required (usually in the same video as the skill refs)", kind: "check" }, { id: "sfx", label: "SFX Refs | Not Required (usually in the same video as the skill refs)", kind: "check" }, { id: "obtain", label: "Obtainment Method (drop, quest, shop, event...)", kind: "check" }, { id: "notable", label: "Anything Notable/Cool", kind: "check" }] },
    { id: "notes", title: "Additional Notes", fields: [{ id: "else", label: "Anything Else Devs Need to Know", kind: "long" }, { id: "links", label: "Reference Links", kind: "long" }] },
  ] },
  { id: "balance", name: "Balance Change", sections: [
    { id: "what", title: "What", fields: [{ id: "ability", label: "Move / skill (from the stat database)", kind: "ability", required: true }] },
    { id: "current", title: "Current Values (filled from the stat database)", fields: [{ id: "damage", label: "Current Damage", kind: "number", from: "damage" }, { id: "cooldown", label: "Current Cooldown", kind: "number", from: "cooldown" }, { id: "hitbox", label: "Current Hitbox (if applicable)", from: "range" }, { id: "other", label: "Other Current Stats", kind: "long" }] },
    { id: "change", title: "Requested Change", fields: [{ id: "damage", label: "Proposed Damage", kind: "number" }, { id: "cooldown", label: "Proposed Cooldown", kind: "number" }, { id: "other", label: "Other Proposed Values" }, { id: "reason", label: "Reason for Change", kind: "select", options: ["", "overtuned", "undertuned", "bugged", "doesn't match kit intent", "other"], required: true }, { id: "benchmark", label: "Comparison Benchmark (similar move this is compared against)", kind: "ability" }] },
    { id: "evidence", title: "Evidence | Not Needed", fields: [{ id: "method", label: "Testing Method", kind: "select", options: ["", "in-game combat log", "calculated formula", "community reports"] }, { id: "video", label: "Video/Clip Proof (REQUIRED if reporting a bug/exploit)", kind: "link" }, { id: "data", label: "Data/Numbers", kind: "long" }] },
  ] },
  { id: "bug", name: "Bug Report", sections: [
    { id: "bug", title: "Bug", fields: [{ id: "what", label: "What happened", kind: "long", required: true }, { id: "expected", label: "What should happen", kind: "long" }, { id: "steps", label: "Steps to reproduce (one per line)", kind: "long", required: true }, { id: "where", label: "Where (place / area)" }, { id: "platform", label: "Platform", kind: "select", options: ["", "PC", "Mobile", "Console", "Controller on PC", "All"] }, { id: "severity", label: "Severity", kind: "select", options: ["", "game-breaking", "major", "minor", "cosmetic"] }, { id: "video", label: "Video/Clip Proof", kind: "link", required: true }] },
  ] },
  { id: "feature", name: "Feature Request", sections: [
    { id: "feature", title: "Feature", fields: [{ id: "what", label: "What it is", kind: "long", required: true }, { id: "why", label: "Why players need it", kind: "long" }, { id: "how", label: "How it works", kind: "long" }, { id: "refs", label: "References", kind: "long" }, { id: "size", label: "Rough size", kind: "select", options: ["", "S", "M", "L", "XL"] }] },
  ] },
  { id: "system", name: "System Design Request", sections: [
    { id: "basic", title: "Basic Information", fields: [{ id: "name", label: "System Name", required: true }, { id: "category", label: "System Category" }, { id: "owner", label: "System Owner" }, { id: "related", label: "Related Systems" }] },
    { id: "purpose", title: "Purpose & Player Experience", fields: [{ id: "what", label: "What is this system?", kind: "long", required: true }, { id: "why", label: "Why does it exist / what problem does it solve?", kind: "long" }, { id: "feel", label: "What should the player experience?", kind: "long" }, { id: "required", label: "Required (not optional)?", kind: "check" }] },
    { id: "core", title: "Core Mechanics", fields: [{ id: "activation", label: "Activation Conditions" }, { id: "inputs", label: "Inputs / Controls" }, { id: "main", label: "Main Functionality", kind: "long" }, { id: "states", label: "States and Transitions", kind: "long" }, { id: "limits", label: "Restrictions / Failure / Reset", kind: "long" }, { id: "costs", label: "Cooldowns / Costs" }, { id: "interactions", label: "Interactions With Other Systems", kind: "long" }] },
    { id: "scaling", title: "Progression & Scaling", fields: [{ id: "start", label: "Starting Values" }, { id: "upgrade", label: "Upgrade Methods" }, { id: "rules", label: "Scaling Rules" }, { id: "max", label: "Maximum Limits" }, { id: "unlock", label: "Unlock Conditions" }] },
    { id: "feedback", title: "Player Feedback", fields: [{ id: "ui", label: "UI Requirements", kind: "long" }, { id: "fx", label: "Animations / VFX / SFX", kind: "long" }, { id: "notify", label: "Notifications / success and failure feedback", kind: "long" }] },
    { id: "tech", title: "Technical Requirements", fields: [{ id: "data", label: "Required Data / Save Data", kind: "long" }, { id: "deps", label: "Dependencies" }, { id: "net", label: "Multiplayer / Replication", kind: "long" }, { id: "perf", label: "Performance Considerations" }] },
    { id: "accept", title: "Testing & Acceptance", fields: [{ id: "expected", label: "Expected Behavior", kind: "long" }, { id: "edge", label: "Edge Cases", kind: "long" }, { id: "criteria", label: "Acceptance Criteria", kind: "long", required: true }, { id: "risks", label: "Known Risks" }] },
  ] },
  { id: "test", name: "Gameplay / UX Test Report", sections: [
    { id: "info", title: "Test Information", fields: [{ id: "name", label: "Test Name", required: true }, { id: "build", label: "Game Version / Build" }, { id: "platform", label: "Platform / Device" }, { id: "feature", label: "Feature Tested" }] },
    { id: "scenario", title: "Test Scenario", fields: [{ id: "start", label: "Starting Conditions / Level / Loadout", kind: "long" }, { id: "steps", label: "Steps Performed", kind: "long" }, { id: "expected", label: "Expected Result", kind: "long" }] },
    { id: "actual", title: "Actual Experience", fields: [{ id: "result", label: "Actual Result", kind: "long", required: true }, { id: "intended", label: "Worked as intended?", kind: "check" }, { id: "wrong", label: "What felt wrong?", kind: "long" }, { id: "difficulty", label: "Difficulty (1-10)", kind: "number" }, { id: "fun", label: "Fun (1-10)", kind: "number" }] },
    { id: "evidence", title: "Evidence", fields: [{ id: "video", label: "Gameplay Video", kind: "link" }, { id: "logs", label: "Raw Logs / Numbers", kind: "long" }] },
    { id: "final", title: "Final Result", fields: [{ id: "result", label: "Result", kind: "select", options: ["", "Pass", "Fail", "Needs review"], required: true }, { id: "retest", label: "Retest needed?", kind: "check" }, { id: "follow", label: "Follow-up Tasks", kind: "long" }] },
  ] },
  { id: "release", name: "Release / Update", sections: [
    { id: "info", title: "Release Information", fields: [{ id: "name", label: "Update Name", required: true }, { id: "version", label: "Version Number", required: true }, { id: "date", label: "Target Release Date" }, { id: "type", label: "Release Type", kind: "select", options: ["", "Major", "Minor", "Hotfix", "Seasonal"] }] },
    { id: "goals", title: "Update Goals", fields: [{ id: "purpose", label: "Main Purpose", kind: "long" }, { id: "success", label: "Success Criteria", kind: "long" }] },
    { id: "content", title: "Content & Changes", fields: [{ id: "new", label: "New Features", kind: "long" }, { id: "changed", label: "Modified / Removed Features", kind: "long" }, { id: "balance", label: "Balance / Economy Changes", kind: "long" }] },
    { id: "qa", title: "Quality Assurance", fields: [{ id: "tests", label: "Required Tests / Regression Tests", kind: "long" }, { id: "known", label: "Known Issues / Critical Bugs Remaining", kind: "long" }, { id: "tested", label: "All platforms tested", kind: "check", required: true }] },
    { id: "deploy", title: "Deployment", fields: [{ id: "migration", label: "Data Migration (old saves)", kind: "long" }, { id: "rollback", label: "Rollback Plan", kind: "long", required: true }] },
  ] },
];
const allTemplates = () => [...BUILTIN_TEMPLATES.filter((t) => !(S.world.templates || []).some((c) => c.id === t.id)), ...(S.world.templates || [])];
const templateOf = (id) => allTemplates().find((t) => t.id === id) || BUILTIN_TEMPLATES[0];
const fieldKey = (sec, key, f) => `${sec.id}.${key || ""}.${f.id}`;

// ============================================================================ abilities (the stat database)

// Every move / skill: scanned from the game, plus ones added by hand. key = stable id for passes.
function abilityList() {
  const c = S.world.meta.combat;
  const out = [];
  for (const a of (c && c.abilities) || []) out.push({ key: `game:${a.path}#${a.container}#${a.id}`, name: a.full || a.name, group: a.container, path: a.path, line: a.line, ...a.values, castEv: a.cast && a.cast.ev, castNote: a.cast && a.cast.note, fromGame: true });
  for (const a of S.world.abilities || []) out.push({ key: `app:${a.id}`, name: a.name || a.id, group: a.group || "Added by hand", damage: num(a.damage), cooldown: num(a.cooldown), range: num(a.range), cost: num(a.cost), duration: num(a.duration), manual: a });
  return out;
}
const num = (x) => (x === "" || x === undefined || x === null || isNaN(Number(x)) ? undefined : Number(x));
const dps = (a) => { const d = a.castDamage !== undefined ? a.castDamage : a.damage; return d !== undefined && a.cooldown ? d / a.cooldown : undefined; };
const fmt = (x, d = 2) => (x === undefined || x === null || isNaN(x) ? "–" : String(Math.round(x * 10 ** d) / 10 ** d));

// ============================================================================ board

const DEFAULT_COLUMNS = ["Requested", "Approved", "In progress", "Review", "Done"];
const columns = () => (S.world.meta.design && S.world.meta.design.columns && S.world.meta.design.columns.length ? S.world.meta.design.columns : DEFAULT_COLUMNS);
const doneColumn = () => columns()[columns().length - 1];
S.cardSel = null;

function missingRequired(card) {
  const t = templateOf(card.template), v = card.values || {};
  const out = [];
  for (const sec of t.sections) for (const key of sec.repeat || [""]) for (const f of sec.fields) {
    const required = f.required === true || (String(f.required || "").toLowerCase() === "if npc" && sec.id === "npc" && sec.fields.some((other) => other.id !== f.id && String(v[fieldKey(sec, key, other)] ?? "").trim()));
    if (!required) continue;
    if (sec.for && !(window.conceptForMatches ? window.conceptForMatches(sec.for, v["info..types"] || []) : (v["info..types"] || []).includes(sec.for))) continue; // a Concept section that doesn't apply
    const x = v[fieldKey(sec, key, f)];
    if (x === undefined || x === "" || x === false || (Array.isArray(x) && !x.length)) out.push(`${sec.title}${key ? ` ${key}` : ""}: ${f.label}`);
  }
  if (card.template === "bug" && !(v["bug..video"] || "").trim()) { /* already required */ }
  return out;
}

S.deletedCards = new Set(); // a card deleted here is never saved again (a late autosave used to bring it back)
S.cardBases = S.cardBases || new Map();
S.cardSaveStates = S.cardSaveStates || new Map();
function cardSaveState(id, state) {
  S.cardSaveStates.set(id, state);
  const el = [...document.querySelectorAll(".kcard")].find((x) => x.dataset.editKey === `cards:${id}`);
  const chip = el && el.querySelector(".card-save-state");
  if (chip) { chip.textContent = state === "saving" ? "Saving…" : state === "error" ? "Save failed" : "Saved"; chip.className = `chip card-save-state ${state === "error" ? "red" : "jade"}`; chip.style.display = ""; }
}
async function saveCard(card, baseOverride) {
  if (S.deletedCards.has(card.id)) return card;
  const base = baseOverride || S.cardBases.get(card.id) || (S.cardBase && S.cardBase.id === card.id ? S.cardBase : null);
  cardSaveState(card.id, "saving");
  let r;
  try { r = await api("PUT", "/api/item/cards", { ...card, __base: base || undefined }); }
  catch (e) { cardSaveState(card.id, "error"); throw e; }
  cardSaveState(card.id, "saved");
  S.cardBases.set(card.id, JSON.parse(JSON.stringify(r.item)));
  if (S.cardSel === card.id) S.cardBase = S.cardBases.get(card.id);
  const list = S.world.cards;
  const i = list.findIndex((x) => x.id === r.item.id);
  if (i >= 0) list[i] = r.item; else list.push(r.item);
  if (window.pushUndo) window.pushUndo(r.history);
  return r.item;
}

V["d-board"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const cards = S.world.cards || [];
  for (const c of cards) if (!S.cardBases.has(c.id)) S.cardBases.set(c.id, JSON.parse(JSON.stringify(c)));
  const linked = decodeURIComponent((location.hash.split("/")[1]) || "");
  if (linked && S._linkedCard !== linked && cards.some((c) => c.id === linked)) { S._linkedCard = linked; S.cardSel = linked; S.cardBase = JSON.parse(JSON.stringify(cards.find((c) => c.id === linked))); S.cardBases.set(linked, S.cardBase); }
  const filter = S.boardFilter || "";
  const shown = cards.filter((c) => !filter || JSON.stringify(c).toLowerCase().includes(filter.toLowerCase()));
  const sel = S.cardSel && cards.find((c) => c.id === S.cardSel);
  const board = h("div", { class: "kanban" });
  for (const col of columns()) {
    const list = h("div", { class: "kcol-cards" });
    const colEl = h("div", { class: "kcol", ondragover: (e) => { e.preventDefault(); colEl.classList.add("over"); }, ondragleave: () => colEl.classList.remove("over"),
      ondrop: async (e) => {
        e.preventDefault(); colEl.classList.remove("over");
        const card = cards.find((c) => c.id === e.dataTransfer.getData("text/plain"));
        if (!card || card.column === col) return;
        if (columns().indexOf(col) >= 1 && columns().indexOf(card.column) < 1) {
          const miss = missingRequired(card);
          if (miss.length) return toast(`Fill these first: ${miss.slice(0, 3).join(" · ")}${miss.length > 3 ? "..." : ""}`);
        }
        await saveCard({ ...card, column: col });
        V["d-board"]();
      } },
      h("div", { class: "kcol-head" }, col, h("span", { class: "n" }, shown.filter((c) => (c.column || columns()[0]) === col).length)), list);
    for (const c of shown.filter((x) => (x.column || columns()[0]) === col).sort((a, b) => prio(b) - prio(a) || (a.created || 0) - (b.created || 0))) {
      const miss = missingRequired(c).length;
      list.append(h("div", { class: `kcard ${S.cardSel === c.id ? "on" : ""} p-${c.priority || "normal"}`, draggable: "true", "data-edit-key": `cards:${c.id}`,
        ondragstart: (e) => e.dataTransfer.setData("text/plain", c.id), onclick: () => { S.cardSel = c.id; S.cardBase = JSON.parse(JSON.stringify(c)); S.cardBases.set(c.id, S.cardBase); V["d-board"](); } },
        h("div", { class: "kt" }, c.title || "(untitled)"),
        h("div", { class: "ks" }, h("span", { class: "chip" }, templateOf(c.template).name), h("span", { class: `chip card-save-state ${S.cardSaveStates.get(c.id) === "error" ? "red" : "jade"}`, style: { display: S.cardSaveStates.has(c.id) ? "" : "none" } }, S.cardSaveStates.get(c.id) === "error" ? "Save failed" : S.cardSaveStates.get(c.id) === "saving" ? "Saving…" : "Saved"), (c.labels || []).map((l) => h("span", { class: "chip gold" }, l)),
          c.assignee ? h("span", { class: "chip jade" }, c.assignee) : null, c.due ? h("span", { class: `chip ${c.due < today() && col !== doneColumn() ? "red" : ""}` }, c.due) : null,
          miss ? h("span", { class: "chip red", title: "required fields missing" }, `${miss} missing`) : null)));
    }
    board.append(colEl);
  }
  const newBtn = h("button", { class: "gold", onclick: () => newCardPicker() }, "+ New card");
  main.append(h("div", { class: "page wide" },
    h("div", { class: "toolbar" }, h("h1", { style: { margin: "0 12px 0 0" } }, "Board"), newBtn,
      h("input", { placeholder: "Filter cards...", value: filter, style: { maxWidth: "260px" }, oninput: (e) => { S.boardFilter = e.target.value; clearTimeout(S._bf); S._bf = setTimeout(() => { V["d-board"](); const i = $(".toolbar input"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } }),
      h("div", { class: "spacer" }),
      S.role !== "viewer" ? h("button", { class: "ghost", onclick: editColumns }, "Columns") : null),
    h("div", { class: "muted" }, "Drag cards between columns. A card can't leave the first column until its required fields are filled. Click a card to open it."),
    h("div", { class: sel ? "board-split" : "" }, board, sel ? cardEditor(sel) : null)));
};
const prio = (c) => ({ urgent: 3, high: 2, normal: 1, low: 0 }[c.priority || "normal"]);
const today = () => new Date().toISOString().slice(0, 10);

function newCardPicker() {
  const box = h("div", { class: "grid3" }, ...allTemplates().map((t) => h("button", { onclick: async () => {
    document.querySelector(".modal-back") && document.querySelector(".modal-back").remove();
    const card = { id: `card_${Date.now().toString(36)}`, title: t.name, template: t.id, column: columns()[0], labels: [], priority: "normal", values: {}, links: [], createdBy: S.me.name, created: Date.now() };
    const saved = await saveCard(card);
    S.cardSel = saved.id; S.cardBase = JSON.parse(JSON.stringify(saved));
    go("d-board"); V["d-board"]();
  } }, t.name)));
  modal("New card: pick a template", [box], null);
}

function editColumns() {
  const area = h("textarea", { rows: 7 }, columns().join("\n"));
  modal("Board columns (one per line, first = new cards, last = done)", [area], async () => {
    const cols = area.value.split("\n").map((x) => x.trim()).filter(Boolean);
    if (cols.length < 2) return toast("At least two columns");
    await api("PUT", "/api/meta", { design: { ...(S.world.meta.design || {}), columns: cols } });
    S.world.meta.design = { ...(S.world.meta.design || {}), columns: cols };
    V["d-board"]();
  });
}

function cardEditor(card) {
  const t = templateOf(card.template);
  const base = JSON.parse(JSON.stringify(S.cardBases.get(card.id) || card));
  // a redraw while a change is still on its way keeps what you typed (not the last saved copy)
  const local = S.cardLocal && S.cardLocal.id === card.id && S.cardLocal.pending ? S.cardLocal.d : card;
  const d = JSON.parse(JSON.stringify(local));
  d.values = d.values || {};
  let timer = null;
  const touchCard = () => {
    S.cardLocal = { id: d.id, d, pending: true };
    cardSaveState(d.id, "saving");
    clearTimeout(timer);
    timer = setTimeout(() => saveCard(d, base).then(() => { if (S.cardLocal && S.cardLocal.d === d) S.cardLocal.pending = false; const st = $("#card-saved"); if (st) st.textContent = "saved"; }).catch((e) => toast(e.message)), 600);
    const st = $("#card-saved"); if (st) st.textContent = "saving...";
  };
  const abilities = abilityList();
  const input = (key, f) => {
    const val = d.values[key];
    const set = (v) => { d.values[key] = v; touchCard(); };
    if (window.cardFieldKinds && window.cardFieldKinds[f.kind]) return window.cardFieldKinds[f.kind](key, f, d, set);
    const required = f.required === true || (String(f.required || "").toLowerCase() === "if npc" && sec.id === "npc" && sec.fields.some((other) => other.id !== f.id && String(d.values[fieldKey(sec, key, other)] ?? "").trim()));
    if (f.kind === "check") return h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: !!val, onchange: (e) => set(e.target.checked) }), f.label, required ? h("span", { class: "req" }, " *") : null);
    let el;
    if (f.kind === "long") el = h("textarea", { rows: 3, oninput: (e) => set(e.target.value) }, val || "");
    else if (f.kind === "select") { el = h("select", { onchange: (e) => set(e.target.value) }, ...(f.options || []).map((o) => h("option", { value: o }, o || "(pick)"))); el.value = val || ""; }
    else if (f.kind === "ability") {
      el = h("input", { list: "dl-abilities", value: val || "", placeholder: "type to search moves...", onchange: (e) => {
        set(e.target.value);
        // Balance Change: fill the current values from the stat database
        const a = abilities.find((x) => x.name === e.target.value);
        if (a) for (const sec of t.sections) for (const ff of sec.fields) if (ff.from && a[ff.from] !== undefined && f.id === "ability") d.values[fieldKey(sec, "", ff)] = a[ff.from];
        touchCard(); setTimeout(() => V["d-board"](), 650);
      } });
    } else el = h("input", { type: f.kind === "number" ? "number" : "text", value: val ?? "", oninput: (e) => { set(f.kind === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value); if (card.template === "concept" && f.id === "targetDamage") { clearTimeout(S._conceptPreview); S._conceptPreview = setTimeout(() => V["d-board"](), 650); } } });
    const preview = f.kind === "link" && val ? linkPreview(val) : null;
    return h("label", {}, f.label, required ? h("span", { class: "req" }, " *") : null, el, preview);
  };
  const sections = t.sections.map((sec) => h("div", { class: "card" }, h("h3", {}, sec.title),
    ...(sec.repeat || [""]).map((key) => h("div", { class: key ? "repeat" : "" }, key ? h("div", { class: "rkey" }, key) : null,
      h("div", { class: "grid2" }, ...sec.fields.map((f) => input(fieldKey(sec, key, f), f)))))));
  const people = [...new Set([S.me.name, ...S.presence.map((p) => p.name), ...(S.world.cards || []).map((c) => c.assignee).filter(Boolean)])];
  const miss = missingRequired(d);
  const balance = card.template === "balance" ? balancePreview(d, abilities) : null;
  return h("div", { class: "card-editor" },
    h("datalist", { id: "dl-abilities" }, ...abilities.map((a) => h("option", { value: a.name }))),
    h("datalist", { id: "dl-people" }, ...people.map((p) => h("option", { value: p }))),
    h("div", { class: "toolbar" }, h("span", { class: "chip" }, t.name), h("span", { id: "card-saved", class: "muted" }, "saved"), h("div", { class: "spacer" }),
      h("button", { class: "gold", onclick: () => copyDiscord(d) }, "Copy for Discord"),
      h("button", { class: "ghost", onclick: () => { S.cardSel = null; V["d-board"](); } }, "Close"),
      S.role !== "viewer" ? h("button", { class: "ghost danger", onclick: async () => {
        clearTimeout(timer); // a pending autosave must not bring the card back
        if (localStorage.getItem("fw-confirm-delete") !== "0" && !confirm("Delete this card?")) return;
        clearTimeout(timer);
        S.deletedCards.add(card.id);
        const del = await api("DELETE", `/api/item/cards/${encodeURIComponent(card.id)}`);
        if (window.pushUndo) window.pushUndo(del.history);
        S.deletedCards.delete(card.id); // undo may bring it back, and then it can be edited again
        S.world.cards = S.world.cards.filter((x) => x.id !== card.id);
        S.cardBases.delete(card.id);
        S.cardSel = null; S.cardBase = null;
        if (location.hash.includes(card.id)) history.replaceState(null, "", "#d-board");
        V["d-board"]();
        toast("Card deleted (Ctrl+Z brings it back)");
      } }, "Delete") : null),
    h("input", { class: "title-input", value: d.title || "", placeholder: "Card title", oninput: (e) => { d.title = e.target.value; touchCard(); } }),
    h("div", { class: "grid4" },
      h("label", {}, "Column", (() => { const s = h("select", { onchange: (e) => {
        const to = e.target.value;
        if (columns().indexOf(to) >= 1 && columns().indexOf(d.column) < 1 && missingRequired(d).length) { e.target.value = d.column; return toast("Fill the required fields (*) first"); }
        d.column = to; touchCard(); setTimeout(() => V["d-board"](), 650);
      } }, ...columns().map((c) => h("option", { value: c }, c))); s.value = d.column || columns()[0]; return s; })()),
      h("label", {}, "Priority", (() => { const s = h("select", { onchange: (e) => { d.priority = e.target.value; touchCard(); } }, ...["low", "normal", "high", "urgent"].map((c) => h("option", { value: c }, c))); s.value = d.priority || "normal"; return s; })()),
      h("label", {}, "Assigned to", h("input", { list: "dl-people", value: d.assignee || "", oninput: (e) => { d.assignee = e.target.value; touchCard(); } })),
      h("label", {}, "Due", h("input", { type: "date", value: d.due || "", onchange: (e) => { d.due = e.target.value; touchCard(); } }))),
    h("div", { class: "grid2" },
      h("label", {}, "Labels (comma)", h("input", { value: (d.labels || []).join(", "), oninput: (e) => { d.labels = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); touchCard(); } })),
      h("label", {}, "Update / version", h("input", { value: d.update || "", placeholder: "e.g. v0.2", oninput: (e) => { d.update = e.target.value; touchCard(); } }))),
    miss.length ? h("div", { class: "warnbox" }, `Required before it can be approved: ${miss.join(" · ")}`) : null,
    window.cardEditorExtras ? window.cardEditorExtras(card, d, touchCard) : null,
    balance, ...sections);
}

function linkPreview(url) {
  const u = String(url).trim();
  if (/\.(png|jpe?g|gif|webp)(\?|$)/i.test(u)) return h("img", { src: u, class: "lprev" });
  const yt = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(u);
  if (yt) return h("a", { href: u, target: "_blank" }, h("img", { src: `https://img.youtube.com/vi/${yt[1]}/mqdefault.jpg`, class: "lprev" }));
  if (/^https?:\/\//.test(u)) return h("a", { href: u, target: "_blank", class: "muted" }, "open link ↗");
  return null;
}

// Balance Change: before / after against the benchmark
function balancePreview(d, abilities) {
  const v = d.values || {};
  const a = abilities.find((x) => x.name === v["what..ability"]);
  if (!a) return h("div", { class: "muted" }, "Pick the move in “What” and its current numbers fill in from the stat database.");
  const newDmg = num(v["change..damage"]) ?? a.damage, newCd = num(v["change..cooldown"]) ?? a.cooldown;
  const before = dps(a), after = newDmg !== undefined && newCd ? newDmg / newCd : undefined;
  const bench = abilities.find((x) => x.name === v["change..benchmark"]);
  const row = (label, x, y) => h("tr", {}, h("td", {}, label), h("td", {}, fmt(x)), h("td", {}, fmt(y)), h("td", { class: pctClass(x, y) }, pct(x, y)));
  return h("div", { class: "card k-alternative" }, h("h3", {}, "Before / after"),
    h("table", { class: "tbl" }, h("tr", {}, h("th", {}, ""), h("th", {}, "Now"), h("th", {}, "Proposed"), h("th", {}, "Change")),
      row("Damage", a.damage, newDmg), row("Cooldown (s)", a.cooldown, newCd), row("Damage per second", before, after),
      bench ? h("tr", {}, h("td", {}, `Benchmark: ${bench.name}`), h("td", {}, fmt(dps(bench))), h("td", {}, ""), h("td", { class: "muted" }, after !== undefined && dps(bench) ? `${pct(dps(bench), after)} vs benchmark` : "")) : null));
}
const pct = (a, b) => (a === undefined || b === undefined || !a ? "" : `${b >= a ? "+" : ""}${Math.round(((b - a) / a) * 1000) / 10}%`);
const pctClass = (a, b) => (a === undefined || b === undefined || a === b ? "" : b > a ? "up" : "down");

// ============================================================================ Copy for Discord

function discordText(card) {
  const t = templateOf(card.template), v = { ...(card.values || {}) };
  // empty "current value" fields fall back to the stat database
  const picked = abilityList().find((x) => x.name === v["what..ability"]);
  if (picked) for (const sec of t.sections) for (const f of sec.fields) if (f.from && (v[fieldKey(sec, "", f)] === undefined || v[fieldKey(sec, "", f)] === "") && picked[f.from] !== undefined) v[fieldKey(sec, "", f)] = picked[f.from];
  const bar = "━━━━━━━━━━━━━━━━━━";
  const out = [`**${card.title || t.name}**`, `*${t.name}*${card.assignee ? ` · assigned to ${card.assignee}` : ""}${card.due ? ` · due ${card.due}` : ""}${card.update ? ` · ${card.update}` : ""}`];
  for (const sec of t.sections) {
    const blocks = [];
    for (const key of sec.repeat || [""]) {
      const lines = [];
      for (const f of sec.fields) {
        const x = v[fieldKey(sec, key, f)];
        if (f.kind === "check") { lines.push(`${x ? "☑" : "☐"} ${f.label}`); continue; }
        const text = x === undefined || x === "" || (Array.isArray(x) && !x.length) ? "TBD" : window.cardValueText ? window.cardValueText(f, x) : String(x);
        if (key && f.id === "name") { lines.unshift(`**${key}** – ${text}`); continue; }
        lines.push(text.includes("\n") ? `${f.label}:\n${text.split("\n").map((l, i) => (/objectives|steps/i.test(f.label) ? `${i + 1}. ${l}` : l)).join("\n")}` : `${f.label}: ${text}`);
      }
      blocks.push(lines.join("\n"));
    }
    out.push(`${bar}\n**${sec.title.toUpperCase()}**\n${bar}\n${blocks.join("\n\n")}`);
  }
  if (card.template === "concept" && (v["balance..preset"] || ["Z", "X", "C", "V", "F"].some((key) => Number(v[`moveset.${key}.targetDamage`]) > 0))) {
    const presetId = v["balance..preset"] || "current";
    const preset = presetId === "current" ? "Current damage calculator build" : ((S.world.loadouts || []).find((x) => x.id === presetId) || {}).name || "Saved build";
    const targets = ["Z", "X", "C", "V", "F"].map((key) => {
      const target = Number(v[`moveset.${key}.targetDamage`]);
      const ref = v[`moveset.${key}.gameMove`];
      const ability = abilityList().find((a) => a.key === ref || a.name === ref);
      return target > 0 && ability ? `${key}: ${fmt(target, 0)} target vs ${ability.name}` : null;
    }).filter(Boolean);
    out.push(`${bar}\n**DAMAGE SCENARIO**\n${bar}\nPlayer build / buff preset: ${preset}${targets.length ? `\n${targets.join("\n")}` : ""}`);
  }
  if (card.template === "balance") {
    const a = abilityList().find((x) => x.name === v["what..ability"]);
    if (a) {
      const nd = num(v["change..damage"]) ?? a.damage, nc = num(v["change..cooldown"]) ?? a.cooldown;
      out.push(`${bar}\n**BEFORE → AFTER**\n${bar}\nDamage: ${fmt(a.damage)} → ${fmt(nd)}\nCooldown: ${fmt(a.cooldown)} → ${fmt(nc)}\nDPS: ${fmt(dps(a))} → ${fmt(nd && nc ? nd / nc : undefined)} (${pct(dps(a), nd && nc ? nd / nc : undefined) || "no change"})`);
    }
  }
  return out.join("\n");
}
function splitDiscord(text, limit = 1900) {
  const parts = [];
  let cur = "";
  for (const block of text.split("\n")) {
    if ((cur + "\n" + block).length > limit && cur) { parts.push(cur); cur = block; } else cur = cur ? `${cur}\n${block}` : block;
  }
  if (cur) parts.push(cur);
  return parts;
}
function copyDiscord(card) { copyParts(discordText(card), "card"); }
function copyParts(text, what) {
  const parts = splitDiscord(text);
  if (parts.length === 1) { navigator.clipboard.writeText(parts[0]).then(() => toast(`Copied: paste it into Discord`)).catch(() => fallbackCopy(parts[0])); return; }
  modal(`Discord allows 2000 characters per message: this ${what} is ${parts.length} messages`, [h("div", { class: "muted" }, "Copy and paste them in order."),
    ...parts.map((p, i) => h("div", { class: "toolbar" }, h("button", { class: "gold", onclick: () => navigator.clipboard.writeText(p).then(() => toast(`Part ${i + 1} copied`)) }, `Copy part ${i + 1}`), h("span", { class: "muted" }, `${p.length} characters`)))], null);
}
function fallbackCopy(text) { const ta = h("textarea", { rows: 12 }, text); modal("Copy this into Discord", [ta], null); setTimeout(() => ta.select(), 50); }

// ============================================================================ templates view

V["d-templates"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const custom = S.world.templates || [];
  main.append(page(h("h1", {}, "Templates"),
    h("div", { class: "muted" }, "Cards are made from these. Built-in ones can be copied and changed; a copy with the same id replaces the built-in for this project."),
    ...allTemplates().map((t) => h("div", { class: "card" }, h("div", { class: "head" }, h("b", {}, t.name), h("span", { class: "chip" }, custom.some((c) => c.id === t.id) ? "custom" : "built-in"),
      h("span", { class: "muted" }, `${t.sections.length} sections · ${t.sections.reduce((a, s) => a + s.fields.length * (s.repeat || [""]).length, 0)} fields`), h("div", { class: "spacer" }),
      S.role !== "viewer" ? h("button", { onclick: () => editTemplate(t) }, custom.some((c) => c.id === t.id) ? "Edit" : "Copy and edit") : null,
      S.role !== "viewer" && custom.some((c) => c.id === t.id) ? h("button", { class: "ghost danger", onclick: async () => { if (!confirm(`Delete the template ${t.name}? Cards made from it keep their answers.`)) return; await api("DELETE", `/api/item/templates/${encodeURIComponent(t.id)}`); await loadWorld(); render(); } }, "Delete") : null),
      h("div", { class: "muted", style: { marginTop: "6px" } }, t.sections.map((s) => s.title).join(" · ")))),
    S.role !== "viewer" ? h("button", { class: "gold", onclick: () => editTemplate({ id: `t_${Date.now().toString(36)}`, name: "New template", sections: [{ id: "main", title: "Main", fields: [{ id: "what", label: "What", kind: "long", required: true }] }] }) }, "+ New template") : null));
};

// Templates are edited as simple text:  "## Section title [Z,X,C]"  and  "- Label (kind) *"  (* = required)
function templateToText(t) {
  return t.sections.map((s) => `## ${s.title}${s.repeat ? ` [${s.repeat.join(",")}]` : ""}\n${s.fields.map((f) => `- ${f.label}${f.kind && f.kind !== "text" ? ` (${f.kind}${f.options ? `: ${f.options.filter(Boolean).join(" / ")}` : ""})` : ""}${f.required === true ? " *" : ""}`).join("\n")}`).join("\n\n");
}
function textToTemplate(text, id, name) {
  const sections = [];
  const slugf = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "f";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    let m = /^##\s*(.+?)(?:\s*\[([^\]]+)\])?$/.exec(line);
    if (m) { sections.push({ id: slugf(m[1]), title: m[1].trim(), ...(m[2] ? { repeat: m[2].split(",").map((x) => x.trim()).filter(Boolean) } : {}), fields: [] }); continue; }
    m = /^-\s*(.+?)(?:\s*\((\w+)(?::\s*([^)]*))?\))?\s*(\*)?$/.exec(line);
    if (m) {
      if (!sections.length) sections.push({ id: "main", title: "Main", fields: [] });
      const sec = sections[sections.length - 1];
      let fid = slugf(m[1]); while (sec.fields.some((f) => f.id === fid)) fid += "_2";
      const kind = ["text", "long", "number", "check", "link", "select", "ability"].includes(m[2]) ? m[2] : "text";
      sec.fields.push({ id: fid, label: m[1].trim(), kind, ...(m[4] ? { required: true } : {}), ...(kind === "select" ? { options: ["", ...(m[3] || "").split("/").map((x) => x.trim()).filter(Boolean)] } : {}) });
    }
  }
  return { id, name, sections };
}
function editTemplate(t) {
  const name = h("input", { value: t.name });
  const area = h("textarea", { rows: 18, style: { fontFamily: "var(--mono)" } }, templateToText(t));
  modal(`Template: ${t.name}`, [h("label", {}, "Name", name),
    h("div", { class: "muted" }, "“## Section title” starts a section; add [Z,X,C,V,F] to repeat it per key. “- Label” is a field; add (long) (number) (check) (link) (ability) or (select: a / b / c); end with * if it's required."),
    area], async () => {
    const tpl = textToTemplate(area.value, t.id, name.value.trim() || t.name);
    if (!tpl.sections.length) return toast("A template needs at least one section");
    await api("PUT", "/api/item/templates", tpl);
    await loadWorld(); render();
  });
}

// ============================================================================ stat database

V["d-stats"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const c = S.world.meta.combat;
  const q = (S.statFilter || "").toLowerCase();
  const list = abilityList().filter((a) => !q || `${a.name} ${a.group}`.toLowerCase().includes(q));
  const sortKey = S.statSort || "name";
  list.sort((a, b) => sortKey === "name" ? String(a.name).localeCompare(b.name) : (num(b[sortKey] ?? (sortKey === "dps" ? dps(b) : undefined)) ?? -1) - (num(a[sortKey] ?? (sortKey === "dps" ? dps(a) : undefined)) ?? -1));
  const th = (k, label) => h("th", { class: "sortable", onclick: () => { S.statSort = k; V["d-stats"](); } }, label, sortKey === k ? " ▾" : "");
  const avgDps = avg(list.map(dps).filter((x) => x !== undefined));
  main.append(page(h("h1", {}, "Stat database"),
    h("div", { class: "muted" }, c ? `Read from the game ${ago(c.scanned)} (${c.scripts} scripts). Moves with damage and at least one more number (cooldown, range, timing...) are listed. Rescanning keeps this up to date; nothing here changes the game.` : "Scan the game first (Game quests: Studio plugin or folder scan) and every move with its numbers shows up here. You can also add moves by hand."),
    h("div", { class: "toolbar" }, h("input", { placeholder: "Filter moves...", value: S.statFilter || "", style: { maxWidth: "280px" }, oninput: (e) => { S.statFilter = e.target.value; clearTimeout(S._sf); S._sf = setTimeout(() => { V["d-stats"](); const i = $(".page input"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } }),
      h("span", { class: "muted" }, `${list.length} moves · average DPS ${fmt(avgDps)}`), h("div", { class: "spacer" }),
      S.role !== "viewer" ? h("button", { onclick: addAbility }, "+ Add a move by hand") : null),
    h("div", { class: "muted small" }, h("span", { class: "evdot ev-observed" }), "seen in the code  ", h("span", { class: "evdot ev-inferred" }), "worked out (ticks, phases, several hits)  ", h("span", { class: "evdot ev-unknown" }), "couldn't find the damage"),
    h("table", { class: "tbl" }, h("tr", {}, th("name", "Move"), h("th", {}, "Group"), th("damage", "Damage"), th("castDamage", "Per cast"), th("cooldown", "Cooldown"), th("castTime", "Busy for"), th("dps", "DPS"), th("range", "Range"), h("th", {}, "")),
      ...list.slice(0, 600).map((a) => {
        const d = dps(a), out = avgDps && d !== undefined ? d / avgDps : 1;
        return h("tr", {}, h("td", {}, a.name), h("td", { class: "muted" }, a.group), h("td", {}, fmt(a.damage)),
          h("td", { title: a.castNote || "" }, a.castEv ? h("span", { class: `evdot ev-${a.castEv}`, role: "img", "aria-label": EV_LABEL[a.castEv] || a.castEv, title: EV_LABEL[a.castEv] || a.castEv }) : null, fmt(a.castDamage)), h("td", {}, fmt(a.cooldown)), h("td", {}, a.castTime ? `${fmt(a.castTime, 1)} s` : "–"),
          h("td", { class: out > 1.5 ? "down" : out < 0.5 ? "up" : "", title: out > 1.5 ? "far above the average" : out < 0.5 ? "far below the average" : "" }, fmt(d)),
          h("td", {}, fmt(a.range)),
          h("td", {}, a.path ? h("button", { class: "ghost", onclick: () => openSource(a.path, a.line) }, "Open") : a.manual && S.role !== "viewer" ? h("button", { class: "ghost", onclick: () => addAbility(a.manual) }, "Edit") : null));
      })),
    c && c.stats.length ? h("div", { class: "card" }, h("h3", {}, "Stats the damage formula reads"), ...c.stats.map(statBlock)) : null,
    c && c.fixed.length ? h("details", { class: "card" }, h("summary", {}, `Fixed damage that skips the formula (${c.fixed.reduce((a, f) => a + f.hits.length, 0)} hits in ${c.fixed.length} scripts)`),
      h("div", { class: "muted" }, "Hits like TakeDamage(75): these ignore buffs, items and races. Often old code worth moving onto the formula."),
      ...c.fixed.slice(0, 80).map((f) => h("div", { class: "row", onclick: () => openSource(f.path, f.hits[0].line) }, h("div", { class: "t" }, f.path), h("div", { class: "s" }, f.hits.slice(0, 8).map((x) => `line ${x.line}: ${x.healing ? "heals " + -x.value : x.value}`).join(" · "))))) : null));
};
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

function statBlock(s) {
  const d = s.defaults[0];
  return h("div", { class: "statblock" },
    h("div", { class: "head" }, h("b", {}, s.name), d ? h("span", { class: "chip" }, `default ${d.value}`) : h("span", { class: "chip" }, "no default found"), h("span", { class: "muted" }, `${s.sources.length} things change it`)),
    s.sources.length ? h("div", { class: "muted" }, s.sources.slice(0, 30).map((x) => `${x.from}: ${x.multiplier !== undefined ? `×${x.multiplier}` : ""}${x.flat !== undefined ? ` ${x.flat >= 0 ? "+" : ""}${x.flat}` : ""}${x.expr && x.multiplier === undefined && x.flat === undefined ? ` ${x.expr}` : ""}`).join(" · ")) : null);
}

function addAbility(existing) {
  const a = existing || { id: `move_${Date.now().toString(36)}`, name: "", group: "" };
  const f = (k, label, type = "number") => { const i = h("input", { type, value: a[k] ?? "" }); i.dataset.k = k; return h("label", {}, label, i); };
  const body = h("div", { class: "grid3" }, f("name", "Name", "text"), f("group", "Group (weapon, class...)", "text"), f("damage", "Damage"), f("cooldown", "Cooldown (s)"), f("range", "Range"), f("cost", "Cost"), f("duration", "Timing (s)"));
  modal(existing ? "Edit move" : "Add a move", [body], async () => {
    const item = { ...a };
    for (const i of body.querySelectorAll("input")) item[i.dataset.k] = i.type === "number" ? (i.value === "" ? "" : Number(i.value)) : i.value;
    if (!item.name) return toast("Give it a name");
    await api("PUT", "/api/item/abilities", item);
    await loadWorld(); render();
  });
}

function openSource(path, line) {
  const c = S.world.meta.combat;
  if (c && c.origin === "folder" && S.world.meta.scan && S.world.meta.scan.folder) {
    const sep = S.world.meta.scan.folder.includes("\\") ? "\\" : "/";
    return openFile(`${S.world.meta.scan.folder.replace(/[\\/]+$/, "")}${sep}${String(path).replace(/\//g, sep)}`, line);
  }
  return openInStudio(path, line, c && c.place);
}

// ============================================================================ how damage works

const KIND_LABEL = { stat: "stat", config: "setting", number: "number", call: "worked out in code", field: "from the move / hit", name: "value", expr: "expression", registry: "a list of sources (registry)" };
const EV_LABEL = { observed: "Seen in the code", inferred: "Worked out from the code", assumed: "Assumed (set by someone)", unknown: "Fatewright couldn't follow this: check it" };
V["d-damage"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const c = S.world.meta.combat;
  if (!c) { main.append(page(h("h1", {}, "How damage works"), h("div", { class: "card muted" }, "Scan the game first (Game quests: the Studio plugin scans by itself, or scan a project folder). Fatewright then reads the code and shows how damage is worked out, which stats it uses and what changes them."))); return; }
  const pipes = c.pipelines || [];
  const show = S.pipeShow || 0;
  const p = pipes[show];
  main.append(page(h("h1", {}, "How damage works"),
    h("div", { class: "muted" }, `Read from the game's code ${ago(c.scanned)}. ${c.confidence === "high" ? "Found the main damage code and the stats it reads." : c.confidence === "medium" ? "Found damage code, but it doesn't read named stats: check it." : c.confidence === "low" ? "Only fixed damage numbers were found (no formula)." : "No damage code was found."} This is what the code does: check it's what you meant.`),
    pipes.length > 1 ? h("div", { class: "toolbar" }, h("span", { class: "muted" }, "Damage code found in:"), (() => { const s = h("select", { onchange: (e) => { S.pipeShow = Number(e.target.value); V["d-damage"](); } }, ...pipes.map((x, i) => h("option", { value: i }, `${x.fn || "(code)"} · ${x.path.split("/").pop()} (${x.branches.length} ways)`))); s.value = show; return s; })()) : null,
    p ? h("div", { class: "card" }, h("div", { class: "head" }, h("h3", { style: { margin: 0 } }, p.fn || "Damage"), h("span", { class: "chip", style: { fontFamily: "var(--mono)" } }, `${p.path}:${p.line}`), h("div", { class: "spacer" }), h("button", { class: "ghost", onclick: () => openSource(p.path, p.line) }, "Open the code")),
      ...p.branches.map((b) => h("div", { class: "branch" },
        h("div", { class: "when" }, b.label === "always" ? "Every hit" : `When ${prettyCond(b.label)}`),
        h("div", { class: "terms" }, b.terms.flatMap((t, i) => [i ? h("span", { class: "op" }, t.additive ? t.term[0] : "×") : null,
          h("span", { class: `term k-${t.kind}${t.cond ? " cond" : ""} ev-${t.ev || "inferred"}`, title: `${EV_LABEL[t.ev || "inferred"]}\n${KIND_LABEL[t.kind] || t.kind}: ${t.text}${t.line ? ` (line ${t.line})` : ""}${t.inFn ? `\nin ${t.inFn.name} (${t.inFn.path}:${t.inFn.line})` : ""}${t.reads && t.reads.length ? `\nreads ${t.reads.join(", ")}` : ""}${t.where ? `\nset in ${t.where}` : ""}${t.cond ? `\nonly when ${t.cond}` : ""}` }, t.cond ? h("span", { class: "condtag" }, "sometimes ") : null,
            t.kind === "stat" ? `${t.stat}${t.owner ? ` · ${t.owner}` : ""}` : t.kind === "config" ? `${t.name.split(".").pop()} = ${t.value}` : t.kind === "registry" ? `${t.stat} from ${t.sources.length} sources` : t.kind === "call" ? `${t.name}()${t.reads && t.reads.length ? ` → ${t.reads[0]}` : ""}` : t.kind === "number" ? String(t.value) : i === 0 ? `base (${t.text})` : t.text)])),
        b.terms.some((t) => t.kind === "registry") ? b.terms.filter((t) => t.kind === "registry").map((t) => h("details", { class: "registry" }, h("summary", {}, `${t.stat}: ${t.sources.length} sources, they ${t.rule === "multiplicative" ? "multiply each other" : t.rule === "additive" ? "add up" : "combine"}`),
          h("table", { class: "tbl" }, t.sources.map((s) => h("tr", {}, h("td", {}, s.source), h("td", { class: "muted" }, s.reads.join(", ") || "reads nothing the reader could name"), h("td", {}, h("button", { class: "ghost", onclick: () => openSource(s.path, s.line) }, "Open"))))))) : null,
        h("details", {}, h("summary", { class: "muted" }, `the code (${b.steps.length} steps)`), h("pre", { class: "code" }, [...b.steps.map((s) => `${String(s.line).padStart(5)}  ${s.text}`), `${String(b.line).padStart(5)}  ${b.code}`].join("\n")))))) : h("div", { class: "card muted" }, "No damage formula was found in the code."),
    c.evidence ? h("div", { class: "muted" }, `How sure: ${c.evidence.observed} steps seen in the code, ${c.evidence.inferred} worked out, ${c.evidence.unknown} unknown. Hover a step for where it comes from and what it reads.`) : null,
    (c.report || []).length ? h("div", { class: "card" }, h("h3", {}, `The code report (${c.report.length})`), h("div", { class: "muted" }, "Things in the game's code that change balance. Fatewright never edits them: make a card for each one you want fixed."),
      ...c.report.slice(0, 60).map((r) => h("div", { class: "row", onclick: () => r.where && r.where[0] && openSource(r.where[0].path, r.where[0].line) }, h("div", { class: "t" }, h("span", { class: "chip" }, r.kind), " ", r.text), h("div", { class: "s" }, (r.where || []).map((w) => `${w.path}:${w.line}`).join("  "))))) : null,
    c.stacking && c.stacking.length ? h("div", { class: "card" }, h("h3", {}, "How bonuses stack"), h("div", {}, `${c.stacking[0].rule}: `, h("code", {}, c.stacking[0].formula)), h("div", { class: "muted" }, `Read from ${c.stacking[0].path}:${c.stacking[0].line}`)) : null,
    c.stats.length ? h("div", { class: "card" }, h("h3", {}, "What changes each stat"), h("div", { class: "muted" }, "Races, bloodlines, items, traits, realms... anything in the game's data or code that sets one of these stats."), ...c.stats.map(statBlock)) : null,
    (c.dynamic || []).length ? h("details", { class: "card" }, h("summary", {}, `Code that picks the stat at run time (${c.dynamic.length})`), h("div", { class: "muted" }, "These change stats, but which stat is decided while the game runs, so the exact numbers can't be read from the code alone."),
      ...c.dynamic.slice(0, 30).map((d) => h("div", { class: "row", onclick: () => openSource(d.path, d.line) }, h("div", { class: "t" }, `${d.from} → ${d.statVar}`), h("div", { class: "s" }, `${d.path}:${d.line} · ${d.expr}`)))) : null));
};
function prettyCond(s) {
  return String(s).replace(/~=/g, "≠").replace(/\bnot\b/g, "not").replace(/\band\b/g, "and").replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").slice(0, 160);
}

// ============================================================================ damage calculator

V["d-calc"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const c = S.world.meta.combat;
  if (!c || !c.pipelines.length) { main.append(page(h("h1", {}, "Damage calculator"), h("div", { class: "card muted" }, "Scan the game first: the calculator uses the damage formula read from the game's code."))); return; }
  const st = S.calc || (S.calc = { pipeline: 0, move: "", base: 10, attacker: [], target: [], values: {}, health: 100 });
  const p = c.pipelines[st.pipeline] || c.pipelines[0];
  const abilities = abilityList();
  // every source that touches a stat the formula reads, grouped by what it is
  const srcs = [];
  for (const s of c.stats) for (const x of s.sources) if (x.multiplier !== undefined || x.flat !== undefined) srcs.push(x);
  const srcKey = (x) => `${x.from}|${x.stat}|${x.path}:${x.line}`;
  const pick = (side) => h("div", { class: "srcpick" }, srcs.length ? srcs.map((x) => h("label", { class: "checkline" },
    h("input", { type: "checkbox", checked: st[side].includes(srcKey(x)), onchange: (e) => { const k = srcKey(x); st[side] = e.target.checked ? [...st[side], k] : st[side].filter((y) => y !== k); run(); } }),
    `${x.from}: ${x.stat} ${x.multiplier !== undefined ? `×${x.multiplier}` : ""}${x.flat !== undefined ? ` ${x.flat >= 0 ? "+" : ""}${x.flat}` : ""}`)) : h("div", { class: "muted" }, "No race / item / trait values were found for the stats this formula reads."));
  const opaque = new Map(), conds = new Map();
  st.conds = st.conds || {};
  for (const b of p.branches) b.terms.forEach((t, i) => {
    if (t.cond) conds.set(`${t.text}|${t.cond}`, t);
    if (i > 0 && !["stat", "number", "config"].includes(t.kind)) opaque.set(t.text, t);
  });
  const out = h("div");
  const run = async () => {
    const setup = { base: Number(st.base) || 0, values: st.values, conds: st.conds, sources: {
      attacker: srcs.filter((x) => st.attacker.includes(srcKey(x))), target: srcs.filter((x) => st.target.includes(srcKey(x))) } };
    let r;
    try { r = await api("POST", "/api/design/calc", { pipeline: st.pipeline, setup }); } catch (e) { out.innerHTML = ""; out.append(h("div", { class: "error" }, e.message)); return; }
    const move = abilities.find((a) => a.name === st.move);
    out.innerHTML = "";
    out.append(...r.results.map((x) => {
      const hits = x.damage > 0 && st.health ? Math.ceil(Number(st.health) / x.damage) : undefined;
      const ttk = hits && move && move.cooldown ? (hits - 1) * move.cooldown : undefined;
      return h("div", { class: "card" }, h("div", { class: "head" }, h("b", {}, x.label === "always" ? "Every hit" : `When ${prettyCond(x.label)}`), h("div", { class: "spacer" }), h("span", { class: "big" }, fmt(x.damage))),
        h("pre", { class: "code" }, x.lines.join("\n") + `\n= ${fmt(x.damage, 3)}`),
        hits ? h("div", { class: "muted" }, `${hits} hits to kill ${st.health} health${ttk !== undefined ? ` · about ${fmt(ttk, 1)} s using only this move (cooldown ${move.cooldown} s)` : ""}`) : null);
    }));
  };
  main.append(page(h("h1", {}, "Damage calculator"),
    h("div", { class: "muted" }, "Uses the formula read from the game. Pick the move and what the attacker and target have; the math is shown step by step."),
    c.pipelines.length > 1 ? h("label", {}, "Damage code", (() => { const s = h("select", { onchange: (e) => { st.pipeline = Number(e.target.value); st.values = {}; V["d-calc"](); } }, ...c.pipelines.map((x, i) => h("option", { value: i }, `${x.fn} · ${x.path.split("/").pop()}`))); s.value = st.pipeline; return s; })()) : null,
    h("div", { class: "grid3" },
      h("label", {}, "Move (sets the base damage)", h("input", { list: "dl-calc-moves", value: st.move, placeholder: "type to search...", onchange: (e) => { st.move = e.target.value; const a = abilities.find((x) => x.name === st.move); if (a && a.damage !== undefined) { st.base = a.damage; const b = $("#calc-base"); if (b) b.value = a.damage; } run(); } }),
        h("datalist", { id: "dl-calc-moves" }, ...abilities.map((a) => h("option", { value: a.name })))),
      h("label", {}, "Base damage", h("input", { id: "calc-base", type: "number", value: st.base, oninput: (e) => { st.base = e.target.value; run(); } })),
      h("label", {}, "Target health (for hits to kill)", h("input", { type: "number", value: st.health, oninput: (e) => { st.health = e.target.value; run(); } }))),
    opaque.size ? h("div", { class: "card" }, h("h3", {}, "Values worked out while the game runs"), h("div", { class: "muted" }, "These come from code that runs during the fight (realm gap, combo scaling...). Set what they'd be for this hit; 1 = no change."),
      h("div", { class: "grid3" }, ...[...opaque.values()].map((t) => h("label", {}, t.kind === "call" ? `${t.name}()` : t.text, h("input", { type: "number", step: "0.05", value: st.values[t.text] ?? 1, oninput: (e) => { st.values[t.text] = e.target.value; run(); } }))))) : null,
    conds.size ? h("div", { class: "card" }, h("h3", {}, "Only sometimes"), h("div", { class: "muted" }, "Parts of the formula that only apply in some hits (a crit roll, a backstab...). Tick the ones that happen in this hit."),
      ...[...conds.entries()].map(([k, t]) => h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: !!st.conds[k], onchange: (e) => { st.conds[k] = e.target.checked; run(); } }),
        `${t.kind === "config" ? `${t.name.split(".").pop()} (${t.value})` : t.kind === "stat" ? t.stat : t.text}: only when ${prettyCond(t.cond)}`))) : null,
    h("div", { class: "grid2" }, h("div", { class: "card" }, h("h3", {}, "Attacker has"), pick("attacker")), h("div", { class: "card" }, h("h3", {}, "Target has"), pick("target"))),
    h("h2", {}, "Result"), out));
  run();
};

// ============================================================================ rebalance mode

V["d-rebalance"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const passes = S.world.passes || [];
  const linked = decodeURIComponent((location.hash.split("/")[1]) || "");
  if (linked && S._linkedPass !== linked) { S._linkedPass = linked; S.passSel = linked; }
  const sel = passes.find((p) => p.id === S.passSel);
  if (sel) return renderPass(sel);
  main.append(page(h("h1", {}, "Rebalance"),
    h("div", { class: "muted" }, "Redo many numbers at once on a safe copy. Nothing changes until you approve; then you get the patch notes and the new numbers. Several passes can exist side by side to compare ideas."),
    S.role !== "viewer" ? h("button", { class: "gold", onclick: async () => {
      const name = prompt("Name this pass", "Damage rework"); if (!name) return;
      const pass = { id: `pass_${Date.now().toString(36)}`, name, status: "draft", changes: {}, notes: "", targetHealth: 100, created: Date.now(), createdBy: S.me.name };
      await api("PUT", "/api/item/passes", pass); await loadWorld(); S.passSel = pass.id; V["d-rebalance"]();
    } }, "+ New rebalance pass") : null,
    ...passes.slice().sort((a, b) => b.created - a.created).map((p) => h("div", { class: `card ${p.status === "approved" ? "k-completed" : ""}`, onclick: () => { S.passSel = p.id; V["d-rebalance"](); }, style: { cursor: "pointer" } },
      h("div", { class: "head" }, h("b", {}, p.name), h("span", { class: `chip ${p.status === "approved" ? "jade" : "gold"}` }, p.status), h("span", { class: "muted" }, `${Object.keys(p.changes || {}).length} moves changed · ${ago(p.created)}${p.approvedBy ? ` · approved by ${p.approvedBy}` : ""}`))))));
};

function renderPass(pass) {
  const main = $("#main");
  const d = JSON.parse(JSON.stringify(pass));
  d.changes = d.changes || {};
  const locked = d.status === "approved" || S.role === "viewer";
  const all = abilityList();
  const fields = ["damage", "cooldown", "range", "cost"];
  const newOf = (a, f) => (d.changes[a.key] && d.changes[a.key][f] !== undefined ? d.changes[a.key][f] : a[f]);
  const save = async () => { await api("PUT", "/api/item/passes", d); const i = S.world.passes.findIndex((x) => x.id === d.id); if (i >= 0) S.world.passes[i] = d; };
  const q = (S.passFilter || "").toLowerCase();
  const list = all.filter((a) => !q || `${a.name} ${a.group}`.toLowerCase().includes(q));
  // bulk tool
  const bf = h("select", {}, ...fields.map((f) => h("option", { value: f }, f)));
  const bop = h("select", {}, h("option", { value: "mul" }, "× multiply"), h("option", { value: "add" }, "+ add"), h("option", { value: "set" }, "= set to"));
  const bval = h("input", { type: "number", step: "0.05", value: "0.9", style: { maxWidth: "110px" } });
  const apply = async () => {
    const f = bf.value, v = Number(bval.value);
    if (isNaN(v)) return toast("Type a number");
    let n = 0;
    for (const a of list) {
      const cur = newOf(a, f);
      if (cur === undefined) continue;
      const next = bop.value === "mul" ? cur * v : bop.value === "add" ? cur + v : v;
      d.changes[a.key] = { ...(d.changes[a.key] || {}), [f]: Math.round(next * 1000) / 1000, name: a.name };
      n++;
    }
    await save(); toast(`Changed ${f} on ${n} moves`); renderPass(d);
  };
  const before = all.map(dps).filter((x) => x !== undefined);
  const after = all.map((a) => { const dm = newOf(a, "damage"), cd = newOf(a, "cooldown"); return dm !== undefined && cd ? dm / cd : undefined; }).filter((x) => x !== undefined);
  const changed = all.filter((a) => d.changes[a.key] && fields.some((f) => d.changes[a.key][f] !== undefined && d.changes[a.key][f] !== a[f]));
  const moves = changed.map((a) => ({ a, from: dps(a), to: (() => { const dm = newOf(a, "damage"), cd = newOf(a, "cooldown"); return dm !== undefined && cd ? dm / cd : undefined; })() })).filter((x) => x.from && x.to);
  moves.sort((x, y) => (y.to / y.from) - (x.to / x.from));
  const health = Number(d.targetHealth) || 0;
  const cell = (a, f) => {
    const now = a[f], nv = newOf(a, f);
    if (locked) return h("td", { class: pctClass(now, nv) }, fmt(nv));
    return h("td", {}, h("input", { type: "number", class: `mini ${pctClass(now, nv)}`, value: nv ?? "", placeholder: "–", onchange: async (e) => {
      const v = e.target.value === "" ? undefined : Number(e.target.value);
      const ch = { ...(d.changes[a.key] || {}), name: a.name };
      if (v === undefined || v === now) delete ch[f]; else ch[f] = v;
      if (fields.every((x) => ch[x] === undefined)) delete d.changes[a.key]; else d.changes[a.key] = ch;
      await save(); renderPass(d);
    } }));
  };
  main.innerHTML = "";
  main.append(page(
    h("div", { class: "toolbar" }, h("button", { class: "ghost", onclick: () => { S.passSel = null; V["d-rebalance"](); } }, "← All passes"), h("h1", { style: { margin: "0 10px" } }, d.name), h("span", { class: `chip ${d.status === "approved" ? "jade" : "gold"}` }, d.status), h("div", { class: "spacer" }),
      h("button", { class: "gold", onclick: () => copyParts(patchNotes(d, all), "patch note") }, "Copy patch notes for Discord"),
      h("button", { onclick: () => copyLuau(d, all) }, "Copy new numbers (Luau)"),
      !locked ? h("button", { class: "gold", onclick: async () => { if (!changed.length) return toast("Nothing changed yet"); if (!confirm(`Approve "${d.name}"? ${changed.length} moves change. The pass locks; the game itself is only read, so put the new numbers in with the Luau copy or by hand.`)) return; d.status = "approved"; d.approvedBy = S.me.name; d.approvedAt = Date.now(); await save(); renderPass(d); } }, "Approve") : null,
      d.status === "approved" && S.host && !d.applied ? h("button", { class: "gold", onclick: () => putIntoGame(d) }, "Put into the game…") : null,
      d.applied && S.host ? h("button", { class: "ghost", onclick: () => putIntoGame(d, true) }, "Undo in the game") : null,
      d.status === "approved" && S.role !== "viewer" && !d.applied ? h("button", { class: "ghost", onclick: async () => { d.status = "draft"; await save(); renderPass(d); } }, "Reopen") : null),
    d.applied ? h("div", { class: "card k-completed" }, h("b", {}, `Put into the game ${ago(d.applied.at)} by ${d.applied.by}`), ": ",
      `${d.applied.results.filter((x) => x.done).length} numbers changed`, d.applied.results.some((x) => !x.done) ? `, ${d.applied.results.filter((x) => !x.done).length} couldn't be (${[...new Set(d.applied.results.filter((x) => !x.done).map((x) => x.reason))].join("; ")})` : "",
      h("div", { class: "muted" }, d.applied.origin === "plugin" ? "Changed in Studio: Ctrl+Z there undoes it too. Scan again and the stat database shows the new numbers." : "Changed in the project's files (a copy of each file from before is kept in the project's writeback folder).")) : null,
    h("div", { class: "stats" },
      statBox(changed.length, "moves changed"), statBox(fmt(avg(before)), "average DPS now"), statBox(fmt(avg(after)), "average DPS after"),
      statBox(moves.length && moves[moves.length - 1].to < moves[moves.length - 1].from ? pct(moves[moves.length - 1].from, moves[moves.length - 1].to) : "–", moves.length && moves[moves.length - 1].to < moves[moves.length - 1].from ? `biggest nerf: ${moves[moves.length - 1].a.name}` : "biggest nerf"),
      statBox(moves.length && moves[0].to > moves[0].from ? pct(moves[0].from, moves[0].to) : "–", moves.length && moves[0].to > moves[0].from ? `biggest buff: ${moves[0].a.name}` : "biggest buff")),
    !locked ? h("div", { class: "card" }, h("h3", {}, "Change many at once"), h("div", { class: "muted" }, "Applies to every move in the list below (use the filter to pick a group: a weapon, a class, a word in the name)."),
      h("div", { class: "toolbar inline-controls" }, "Set", bf, bop, bval, h("button", { class: "gold", onclick: apply }, `Apply to ${list.length} moves`))) : null,
    h("div", { class: "toolbar" }, h("input", { placeholder: "Filter moves (e.g. Sword, Heavy, fire)...", value: S.passFilter || "", style: { maxWidth: "320px" }, oninput: (e) => { S.passFilter = e.target.value; clearTimeout(S._pf); S._pf = setTimeout(() => { renderPass(d); const i = $(".page .toolbar input"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } }),
      h("label", { class: "inline" }, "Target health for hits-to-kill ", h("input", { type: "number", class: "mini", value: d.targetHealth || "", onchange: async (e) => { d.targetHealth = Number(e.target.value) || 0; await save(); renderPass(d); } }))),
    h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "Move"), h("th", {}, "Damage now"), h("th", {}, "→ new"), h("th", {}, "Cooldown now"), h("th", {}, "→ new"), h("th", {}, "DPS now → new"), health ? h("th", {}, `Hits to kill ${health}`) : null, h("th", {}, "Reason")),
      ...list.slice(0, 500).map((a) => {
        const dm = newOf(a, "damage"), cd = newOf(a, "cooldown"), nd = dm !== undefined && cd ? dm / cd : undefined;
        return h("tr", { class: d.changes[a.key] ? "changed" : "" }, h("td", {}, a.name, h("div", { class: "muted small" }, a.group)),
          h("td", {}, fmt(a.damage)), cell(a, "damage"), h("td", {}, fmt(a.cooldown)), cell(a, "cooldown"),
          h("td", { class: pctClass(dps(a), nd) }, `${fmt(dps(a))} → ${fmt(nd)} ${pct(dps(a), nd)}`),
          health ? h("td", {}, a.damage ? `${Math.ceil(health / a.damage)} → ${dm ? Math.ceil(health / dm) : "–"}` : "–") : null,
          h("td", {}, locked ? (d.changes[a.key] || {}).reason || "" : h("input", { class: "mini wide", value: (d.changes[a.key] || {}).reason || "", placeholder: d.changes[a.key] ? "why" : "", disabled: !d.changes[a.key], onchange: async (e) => { if (!d.changes[a.key]) return; d.changes[a.key].reason = e.target.value; await save(); } })));
      })),
    h("label", {}, "Notes for this pass", h("textarea", { rows: 3, disabled: locked, onchange: async (e) => { d.notes = e.target.value; await save(); } }, d.notes || ""))));
}
async function putIntoGame(pass, undo) {
  let plan;
  try { plan = await api("GET", `/api/design/plan?pass=${encodeURIComponent(pass.id)}`); } catch (e) { return toast(e.message); }
  const edits = undo ? (pass.applied.results || []).filter((x) => x.done).map((x) => ({ ...x, from: x.to, to: x.from, ok: true })) : plan.edits;
  const ok = edits.filter((e) => e.ok);
  const where = plan.origin === "folder" ? "the game's files on this PC" : plan.origin === "plugin" ? "the place open in Studio (the Fatewright plugin does it)" : "the game";
  const allow = h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: plan.allowed, onchange: async (e) => { await api("POST", "/api/design/allow", { allow: e.target.checked }); plan.allowed = e.target.checked; go2.disabled = !plan.allowed || !ok.length; } }),
    "Allow Fatewright to change numbers in this game's code (only the numbers listed here, nothing else; leave off for games it must only read)");
  const go2 = h("button", { class: "gold", disabled: !plan.allowed || !ok.length, onclick: async () => {
    try {
      const r = await api("POST", "/api/design/apply", { pass: pass.id, undo: !!undo });
      document.querySelector(".modal-back") && document.querySelector(".modal-back").remove();
      if (r.queued) toast("Sent to Studio: the plugin puts them in within a couple of seconds");
      else { toast(`${undo ? "Undid" : "Changed"} ${r.done} numbers`); await loadWorld(); S.passSel = pass.id; renderPass(S.world.passes.find((x) => x.id === pass.id)); }
    } catch (e) { toast(e.message); }
  } }, undo ? `Put the old ${ok.length} numbers back` : `Put ${ok.length} numbers into the game`);
  modal(undo ? "Undo in the game" : "Put into the game", [
    h("div", { class: "muted" }, `Changes these numbers in ${where}. Each one is checked first: if the game's number isn't what the scan saw, it's skipped.`),
    allow,
    h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "Move"), h("th", {}, "What"), h("th", {}, "Now"), h("th", {}, "New"), h("th", {}, "Where"), h("th", {}, "")),
      ...edits.map((e) => h("tr", {}, h("td", {}, e.move), h("td", {}, e.field), h("td", {}, fmt(e.from)), h("td", { class: pctClass(e.from, e.to) }, fmt(e.to)),
        h("td", { class: "muted small" }, e.path ? `${e.path}:${e.line}` : ""), h("td", { class: e.ok ? "up" : "down" }, e.ok ? "ok" : e.reason)))),
    h("div", { class: "toolbar" }, go2)], null);
}

function statBox(v, l) { return h("div", { class: "stat" }, h("div", { class: "v" }, v), h("div", { class: "l" }, l)); }

function patchNotes(pass, all) {
  const lines = [`**${pass.name}**${pass.status === "approved" ? "" : " (draft)"}`, "━━━━━━━━━━━━━━━━━━"];
  const groups = {};
  for (const a of all) {
    const ch = pass.changes[a.key];
    if (!ch) continue;
    const parts = [];
    for (const [f, label] of [["damage", "Damage"], ["cooldown", "Cooldown"], ["range", "Range"], ["cost", "Cost"]]) if (ch[f] !== undefined && ch[f] !== a[f]) parts.push(`${label} ${fmt(a[f])} → ${fmt(ch[f])}`);
    if (!parts.length) continue;
    const nd = (ch.damage ?? a.damage), nc = (ch.cooldown ?? a.cooldown);
    const tag = dps(a) && nd !== undefined && nc ? ((nd / nc) > dps(a) ? "🔺" : (nd / nc) < dps(a) ? "🔻" : "•") : "•";
    (groups[a.group || "Other"] = groups[a.group || "Other"] || []).push(`${tag} **${a.name}**: ${parts.join(", ")}${ch.reason ? ` *(${ch.reason})*` : ""}`);
  }
  for (const [g, items] of Object.entries(groups)) lines.push(`__${g || "Other"}__`, ...items, "");
  if (pass.notes) lines.push(pass.notes);
  return lines.join("\n");
}
function copyLuau(pass, all) {
  const rows = [];
  for (const a of all) {
    const ch = pass.changes[a.key];
    if (!ch) continue;
    const vals = ["damage", "cooldown", "range", "cost"].filter((f) => ch[f] !== undefined).map((f) => `${f[0].toUpperCase() + f.slice(1)} = ${ch[f]}`);
    if (vals.length) rows.push(`\t[${JSON.stringify(a.name)}] = { ${vals.join(", ")} }, -- ${a.path ? `${a.path}:${a.line}` : "added by hand"}`);
  }
  const text = `-- ${pass.name}: new numbers from Fatewright (${new Date().toISOString().slice(0, 10)})\nreturn {\n${rows.join("\n")}\n}\n`;
  navigator.clipboard.writeText(text).then(() => toast("Copied the new numbers as a Luau table")).catch(() => fallbackCopy(text));
}

// ============================================================================ roadmap (from the cards)

V["d-roadmap"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const cards = S.world.cards || [];
  const groups = {};
  for (const c of cards) (groups[c.update || "No update set"] = groups[c.update || "No update set"] || []).push(c);
  const keys = Object.keys(groups).sort((a, b) => (a === "No update set") - (b === "No update set") || a.localeCompare(b, undefined, { numeric: true }));
  main.append(page(h("h1", {}, "Roadmap"),
    h("div", { class: "muted" }, "Built from the board: cards grouped by their “Update / version”. Set it on a card to plan it into an update."),
    h("div", { class: "muted small" }, "For a complete release package, use Move update to roadmap on an Update concept. Its linked concepts and release date come with it."),
    ...keys.map((k) => {
      const list = groups[k], done = list.filter((c) => c.column === doneColumn()).length;
      const late = list.filter((c) => c.due && c.due < today() && c.column !== doneColumn()).length;
      const dueLast = list.map((c) => c.due).filter(Boolean).sort().pop();
      const updateCard = list.find((c) => c.template === "concept" && !c.parent && ((c.values || {})["info..types"] || []).includes("Update"));
      return h("div", { class: "card" }, h("div", { class: "head" }, h("h3", { style: { margin: 0 } }, k), h("span", { class: "chip" }, `${done}/${list.length} done`), late ? h("span", { class: "chip red" }, `${late} late`) : null, dueLast ? h("span", { class: "muted" }, `last due ${dueLast}`) : null, updateCard && updateCard.values && updateCard.values["update..target"] ? h("span", { class: "chip gold" }, `Release ${updateCard.values["update..target"]}`) : null, h("div", { class: "spacer" }),
        h("button", { class: "ghost", onclick: () => copyParts(`**${k}: what's in it**\n${list.map((c) => `${c.column === doneColumn() ? "✅" : "⬜"} ${c.title}${c.assignee ? ` (${c.assignee})` : ""}`).join("\n")}`, "roadmap") }, "Copy for Discord")),
        updateCard ? h("div", { class: "toolbar" }, h("button", { class: "ghost", onclick: () => { S.cardSel = updateCard.id; S.cardBase = JSON.parse(JSON.stringify(updateCard)); go("d-board", updateCard.id); } }, "Open update card")) : null,
        h("div", { class: "progress" }, h("div", { style: { width: `${list.length ? (done / list.length) * 100 : 0}%` } })),
        ...list.map((c) => h("div", { class: "row", onclick: () => { S.cardSel = c.id; S.cardBase = JSON.parse(JSON.stringify(c)); go("d-board"); } }, h("div", { class: "t" }, c.title, " ", h("span", { class: "chip" }, c.column || columns()[0])), h("div", { class: "s" }, [templateOf(c.template).name, c.assignee, c.due].filter(Boolean).join(" · ")))));
    }),
    !cards.length ? h("div", { class: "card muted" }, "No cards yet. Make some on the Board.") : null));
};

// ============================================================================ design overview

V["d-home"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const c = S.world.meta.combat;
  const cards = S.world.cards || [];
  const main1 = c && c.pipelines[0] && c.pipelines[0].branches.find((b) => /not\(|always/.test(b.label)) || (c && c.pipelines[0] && c.pipelines[0].branches[c.pipelines[0].branches.length - 1]);
  main.append(page(h("h1", {}, `Design · ${S.world.meta.name}`),
    h("div", { class: "muted" }, "Plan the game outside the story: tasks, moves and their numbers, damage, balance."),
    h("div", { class: "stats" },
      ...columns().map((col) => h("div", { class: "stat", onclick: () => go("d-board") }, h("div", { class: "v" }, cards.filter((x) => (x.column || columns()[0]) === col).length), h("div", { class: "l" }, col))),
      h("div", { class: "stat", onclick: () => go("d-stats") }, h("div", { class: "v" }, c ? c.abilities.length : 0), h("div", { class: "l" }, "moves read from the game"))),
    h("div", { class: "card" }, h("h3", {}, "Damage in this game"),
      main1 ? h("div", {}, h("code", {}, `damage = ${main1.formula}`), h("div", { class: "muted", style: { marginTop: "6px" } }, `${c.pipelines[0].fn} in ${c.pipelines[0].path}`), h("button", { class: "ghost", style: { marginTop: "8px" }, onclick: () => go("d-damage") }, "See how it works"))
        : h("div", { class: "muted" }, "Not read yet: scan the game (Game quests) and Fatewright works it out from the code.")),
    h("div", { class: "grid3" },
      h("button", { class: "gold", onclick: () => { go("d-board"); setTimeout(newCardPicker, 50); } }, "+ New card"),
      h("button", { onclick: () => go("d-calc") }, "Damage calculator"),
      h("button", { onclick: () => go("d-rebalance") }, "Start a rebalance"))));
};

// ============================================================================ hooks

const prevAfterStart4 = window.afterStart;
window.afterStart = () => {
  if (prevAfterStart4) prevAfterStart4();
  addTabSwitch();
  if (typeof es !== "undefined" && es) es.addEventListener("applied", async (e) => {
    const d = JSON.parse(e.data);
    toast(`Studio ${d.undo ? "undid" : "put in"} ${d.done} numbers${d.failed ? `, ${d.failed} couldn't be` : ""}`);
    await loadWorld(); if (S.view === "d-rebalance") V["d-rebalance"]();
  });
};
// Delete key on the Design board deletes the open card (not while typing)
window.addEventListener("keydown", (e) => {
  if (S.view !== "d-board" || !S.cardSel || (e.key !== "Delete" && e.key !== "Backspace")) return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement && document.activeElement.tagName) || document.querySelector(".modal-back")) return;
  const btn = [...document.querySelectorAll(".card-editor button")].find((b) => b.textContent.trim() === "Delete");
  if (btn) { e.preventDefault(); btn.click(); }
});

// live: refresh the board when a teammate moves a card (not while I'm typing in a card)
const prevRerender = rerenderAfterRemote;
rerenderAfterRemote = function () {
  prevRerender();
  const v = S.view;
  const typing = document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
  if (v === "d-board" && !typing) V["d-board"]();
  else if (["d-home", "d-roadmap"].includes(v)) V[v]();
};

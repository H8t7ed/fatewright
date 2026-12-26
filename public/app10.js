// Fatewright: teams and concepts. Card fields for images (phone camera or PC), video clips that play a set
// start-end, a pin on the world map, pick-several choices; the Concept card; your categories holding tabs;
// the "Needs your OK" inbox; decisions; people and teams (areas they may edit) and Discord pings.
"use strict";

// ============================================================================ uploads + video clips
const fileToDataUrl = (file) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
async function uploadFiles(files) {
  const out = [];
  for (const f of files) {
    if (f.size > 100e6) { toast(`${f.name} is over 100 MB`); continue; }
    try { const r = await api("POST", "/api/uploads", { name: f.name, dataUrl: await fileToDataUrl(f) }); out.push({ file: r.file, kind: r.kind, name: f.name }); } catch (e) { toast(e.message); }
  }
  return out;
}
const uploadUrl = (file) => `/uploads/${encodeURIComponent(file)}?code=${encodeURIComponent(S.me.code || "")}`;
// "20:00" / "1:02:03" / "75" -> seconds
function timeToSec(t) { const s = String(t || "").trim(); if (!s) return undefined; const p = s.split(":").map(Number); if (p.some(isNaN)) return undefined; return p.reduce((a, b) => a * 60 + b, 0); }
const secToTime = (n) => { if (n === undefined) return ""; const h2 = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = Math.floor(n % 60); return h2 ? `${h2}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`; };
function youtubeId(url) { const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/.exec(String(url || "")); return m ? m[1] : null; }
// The player for a clip: YouTube plays just start-end, an uploaded or direct video too (#t=start,end);
// other sites open at the start time where they allow it.
function clipPlayer(v) {
  if (!v) return null;
  const st = timeToSec(v.start), en = timeToSec(v.end);
  const yt = youtubeId(v.url);
  if (yt) return h("iframe", { class: "clip", src: `https://www.youtube-nocookie.com/embed/${yt}?${st !== undefined ? `start=${st}&` : ""}${en !== undefined ? `end=${en}&` : ""}rel=0`, allow: "encrypted-media; picture-in-picture; fullscreen", allowfullscreen: "true", loading: "lazy", title: "clip" });
  const src = v.file ? uploadUrl(v.file) : /\.(mp4|webm|mov)(\?|$)/i.test(v.url || "") ? v.url : null;
  if (src) { const vid = h("video", { class: "clip", controls: "true", preload: "metadata", src: `${src}${st !== undefined ? `#t=${st}${en !== undefined ? `,${en}` : ""}` : ""}` }); if (en !== undefined) vid.addEventListener("timeupdate", () => { if (vid.currentTime >= en) vid.pause(); }); return vid; }
  if (v.url) { let u = v.url; try { const x = new URL(v.url); if (st !== undefined && /youtube|youtu\.be|twitch|vimeo/.test(x.host)) x.searchParams.set("t", String(st)); u = x.toString(); } catch {} return h("a", { href: u, target: "_blank", rel: "noopener" }, `Open the clip${st !== undefined ? ` at ${secToTime(st)}` : ""}${en !== undefined ? ` (to ${secToTime(en)})` : ""}`); }
  return null;
}

// ============================================================================ new card field kinds
window.cardFieldKinds = {
  images(key, f, d, set) {
    const list = Array.isArray(d.values[key]) ? d.values[key] : [];
    const wrap = h("div", { class: "imgfield" });
    const pick = h("input", { type: "file", accept: "image/*", multiple: "true", style: { display: "none" }, onchange: async (e) => { const up = await uploadFiles([...e.target.files]); set([...list, ...up.filter((x) => x.kind === "image")]); V["d-board"](); } });
    wrap.append(...list.map((x, i) => h("div", { class: "thumb" }, h("img", { src: uploadUrl(x.file), alt: x.name || "", onclick: () => modal(x.name || "Image", [h("img", { src: uploadUrl(x.file), style: { maxWidth: "100%" } })], null) }),
      S.role !== "viewer" ? h("button", { class: "small danger", title: "Remove", onclick: () => { const n = list.slice(); n.splice(i, 1); set(n); V["d-board"](); } }, "✕") : null)));
    if (S.role !== "viewer") wrap.append(h("button", { class: "small", onclick: () => pick.click() }, "+ Add images"), pick);
    return h("label", {}, f.label, f.required === true ? h("span", { class: "req" }, " *") : null, wrap);
  },
  video(key, f, d, set) {
    const v = d.values[key] && typeof d.values[key] === "object" ? d.values[key] : {};
    const upd = (patch) => set({ ...v, ...patch });
    const url = h("input", { placeholder: "YouTube / Medal / link to the video", value: v.url || "", onchange: (e) => { upd({ url: e.target.value.trim(), file: undefined }); V["d-board"](); } });
    const st = h("input", { placeholder: "from (20:00)", value: v.start || "", style: { maxWidth: "110px" }, onchange: (e) => { upd({ start: e.target.value.trim() }); V["d-board"](); } });
    const en = h("input", { placeholder: "to (20:53)", value: v.end || "", style: { maxWidth: "110px" }, onchange: (e) => { upd({ end: e.target.value.trim() }); V["d-board"](); } });
    const pick = h("input", { type: "file", accept: "video/*", style: { display: "none" }, onchange: async (e) => { const up = await uploadFiles([...e.target.files]); if (up[0]) { upd({ file: up[0].file, url: "" }); V["d-board"](); } } });
    return h("label", {}, f.label, f.required === true ? h("span", { class: "req" }, " *") : null,
      h("div", { class: "toolbar" }, url, st, en, S.role !== "viewer" ? h("button", { class: "small", onclick: () => pick.click() }, "Upload") : null, pick),
      v.url || v.file ? clipPlayer(v) : null);
  },
  mappin(key, f, d, set) {
    const v = d.values[key] && typeof d.values[key] === "object" ? d.values[key] : null;
    const maps = S.world.maps || [];
    const m = v && maps.find((x) => x.id === v.map) || maps.find((x) => x.id.startsWith("studio_")) || maps[0];
    if (!m) return h("label", {}, f.label, h("div", { class: "muted small" }, "No world map yet: make one from Studio (World map)."));
    const place = () => {
      const img = h("img", { src: `/maps/${encodeURIComponent(m.image)}?code=${encodeURIComponent(S.me.code || "")}`, style: { width: "100%", cursor: "crosshair", display: "block" } });
      const box = h("div", { style: { position: "relative" } }, img);
      img.addEventListener("click", (e) => { const r = img.getBoundingClientRect(); set({ map: m.id, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); document.querySelector(".modal-back") && document.querySelector(".modal-back").remove(); V["d-board"](); });
      modal(`Where on ${m.name}? Click the spot`, [box], null);
    };
    const preview = v ? h("div", { class: "pinprev", onclick: place }, h("img", { src: `/maps/${encodeURIComponent(m.image)}?code=${encodeURIComponent(S.me.code || "")}` }), h("i", { style: { left: `${v.x * 100}%`, top: `${v.y * 100}%` } })) : null;
    return h("label", {}, f.label, preview, S.role !== "viewer" ? h("button", { class: "small", onclick: place }, v ? "Move the pin" : "Pin it on the map") : null);
  },
  multicheck(key, f, d, set) {
    const cur = Array.isArray(d.values[key]) ? d.values[key] : [];
    return h("div", {}, h("div", { class: "muted small" }, f.label, f.required === true ? h("span", { class: "req" }, " *") : null),
      h("div", { class: "toolbar" }, (f.options === CONCEPT_TYPES ? conceptKinds() : f.options || []).map((o) => h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: cur.includes(o), onchange: (e) => {
        const now = Array.isArray(d.values[key]) ? d.values[key] : []; // read it fresh: two quick ticks must both count
        set(e.target.checked ? [...new Set([...now, o])] : now.filter((x) => x !== o)); clearTimeout(S._mcRedraw); S._mcRedraw = setTimeout(() => V["d-board"](), 650); } }), ` ${o}`))));
  },
};
window.cardValueText = (f, x) => {
  if (f.kind === "images") return `${x.length} image${x.length === 1 ? "" : "s"} attached`;
  if (f.kind === "video") return [x.url || (x.file ? "uploaded video" : ""), x.start || x.end ? `(${x.start || "start"} to ${x.end || "end"})` : ""].filter(Boolean).join(" ") || "TBD";
  if (f.kind === "mappin") { const m = (S.world.maps || []).find((y) => y.id === x.map); return `pinned on ${m ? m.name : "the map"}`; }
  if (f.kind === "multicheck") return x.join(", ");
  return typeof x === "object" ? JSON.stringify(x) : String(x);
};

// ============================================================================ the Concept card
const CONCEPT_TYPES = ["Update", "Moveset", "Bloodline", "Race", "NPC", "Quest", "Item", "Boss", "Island", "Event"];
const BUFF_KINDS = ["Bloodline", "Race", "Clan", "Trait", "Aura", "Title", "Rune", "Artifact", "Spec passive", "Blessing", "Enchant", "Haki", "Passive", "Power"];
BUILTIN_TEMPLATES.push({ id: "concept", name: "Concept", sections: [
  { id: "info", title: "Concept", fields: [{ id: "name", label: "Name", required: true }, { id: "types", label: "What it is (pick all that fit)", kind: "multicheck", options: CONCEPT_TYPES, required: true }, { id: "pitch", label: "The idea in a few lines", kind: "long" }, { id: "similar", label: "Similar to (existing content)" }] },
  { id: "update", title: "Update", for: "Update", fields: [{ id: "version", label: "Version", required: true }, { id: "goal", label: "What this update is about", kind: "long" }, { id: "target", label: "Target release date" }, { id: "headline", label: "Headline feature (for the trailer / thumbnail)" }] },
  { id: "buff", title: "Buffs and rolls (if applicable)", for: BUFF_KINDS, fields: [{ id: "rarity", label: "Rarity", kind: "select", options: ["", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythical", "Secret"] }, { id: "chance", label: "Roll chance (%)" }, { id: "buffs", label: "What it gives (one per line, like +20% Damage)", kind: "long", required: true }, { id: "passive", label: "Passive or special effect", kind: "long" }, { id: "weapon", label: "Works best with (moveset)" }] },
  { id: "moveset", title: "Moveset (if applicable)", for: "Moveset", repeat: ["Z", "X", "C", "V", "F"], fields: [{ id: "name", label: "Move name" }, { id: "effect", label: "Effect", kind: "long" }, { id: "video", label: "Video", kind: "video" }, { id: "cooldown", label: "Cooldown" }, { id: "type", label: "Kind of move", kind: "select", options: ["", "instant", "cutscene", "aura", "projectile", "dash", "grab", "buff", "other"] }, { id: "tier", label: "Rough damage (like an existing move)" }] },
  { id: "movesetinfo", title: "Moveset type", for: "Moveset", fields: [{ id: "style", label: "Moveset type", kind: "select", options: ["", "Fist", "Sword", "Fruit", "Other"] }, { id: "m1", label: "M1 style" }, { id: "passive", label: "Passive", kind: "long" }] },
  { id: "npc", title: "NPC info (if applicable)", for: "NPC", fields: [{ id: "name", label: "NPC name" }, { id: "role", label: "Role", kind: "select", options: ["", "quest giver", "vendor", "boss", "skillset giver", "trainer", "other"] }, { id: "location", label: "Location" }, { id: "pin", label: "Where on the map", kind: "mappin" }, { id: "model", label: "Model refs (images)", kind: "images", required: true }, { id: "personality", label: "Personality / dialogue notes", kind: "long" }, { id: "voice", label: "Voice lines (if any)", kind: "long" }] },
  { id: "quest", title: "Quest info (if applicable)", for: "Quest", fields: [{ id: "name", label: "Quest name" }, { id: "giver", label: "Giver NPC" }, { id: "trigger", label: "Trigger / unlock condition" }, { id: "steps", label: "Objectives (one step per line)", kind: "long" }, { id: "rewards", label: "Rewards" }, { id: "repeat", label: "Repeatable?", kind: "select", options: ["", "Yes", "No"] }] },
  { id: "map", title: "Map", for: "Island", fields: [{ id: "pin", label: "Where it lives on the world map", kind: "mappin" }, { id: "area", label: "Area notes (size, landmarks)", kind: "long" }] },
  { id: "assets", title: "Required assets (check off as provided)", fields: [{ id: "models", label: "Model images / refs", kind: "check", required: true }, { id: "anim", label: "Animation videos", kind: "check", required: true }, { id: "vfx", label: "VFX refs (not required: usually in the skill videos)", kind: "check" }, { id: "sfx", label: "SFX refs (not required: usually in the skill videos)", kind: "check" }, { id: "obtain", label: "Obtainment method", kind: "check", required: true }, { id: "obtainHow", label: "How players get it (drop, quest, shop, event...)" }, { id: "notable", label: "Anything notable / cool", kind: "check" }, { id: "notableText", label: "The unique mechanic, gimmick or hidden detail", kind: "long" }] },
  { id: "notes", title: "Additional notes", fields: [{ id: "else", label: "Anything else devs need to know", kind: "long" }, { id: "links", label: "Reference links", kind: "long" }, { id: "refs", label: "Reference images", kind: "images" }] },
] });
// only the sections for what the concept is (Moveset, NPC, Quest...) are shown
const forMatches = (f, types) => [].concat(f).some((x) => types.includes(x)) || (Array.isArray(f) && f === BUFF_KINDS && types.some((t) => !CONCEPT_TYPES.includes(t)));
window.conceptForMatches = forMatches;
const baseBoard10 = V["d-board"];
V["d-board"] = (...args) => {
  baseBoard10(...args);
  const card = S.cardSel && (S.world.cards || []).find((c) => c.id === S.cardSel);
  if (!card || card.template !== "concept") return;
  const types = (card.values || {})["info..types"] || [];
  const t = BUILTIN_TEMPLATES.find((x) => x.id === "concept");
  for (const el of document.querySelectorAll(".card-editor .card > h3")) {
    const sec = t.sections.find((s) => s.title === el.textContent);
    if (sec && sec.for && !forMatches(sec.for, types) && !(sec.for === "Island" && types.some((x) => ["NPC", "Boss", "Island"].includes(x)))) el.parentElement.style.display = "none";
  }
  const ed = document.querySelector(".card-editor .toolbar");
  if (ed && S.role !== "viewer" && types.includes("Moveset") && !ed.querySelector(".to-balance")) ed.append(h("button", { class: "to-balance", onclick: () => sendToBalance(card) }, "Send to balance team"));
};
async function sendToBalance(card) {
  const v = card.values || {};
  const moves = ["Z", "X", "C", "V", "F"].map((k) => `${k}: ${v[`moveset.${k}.name`] || "TBD"}${v[`moveset.${k}.cooldown`] ? `, cooldown ${v[`moveset.${k}.cooldown`]}` : ""}${v[`moveset.${k}.tier`] ? `, like ${v[`moveset.${k}.tier`]}` : ""}`).join("\n");
  const nc = { id: `card_${Date.now().toString(36)}`, title: `Balance: ${v["info..name"] || card.title}`, template: "balance", column: columns()[0], labels: ["From a concept"], priority: "normal", values: { "current..other": moves, "change..reason": "doesn't match kit intent", "evidence..data": `Concept card: ${card.title}` }, links: [`cards:${card.id}`], createdBy: S.me.name, created: Date.now() };
  await saveCard(nc);
  toast("Made a Balance Change card for the balance team");
}

// ============================================================================ linked concepts
// A concept can be part of another one (card.parent): an Update concept holds a Moveset concept, which can hold the
// Bloodline or NPC that goes with it, and so on. The Concepts page shows every update as a tree.
const conceptCards = () => (S.world.cards || []).filter((c) => c.template === "concept");
const conceptTypes = (c) => ((c.values || {})["info..types"] || []);
const conceptName = (c) => (c.values || {})["info..name"] || c.title || "(untitled)";
const childrenOf = (id) => conceptCards().filter((c) => c.parent === id);
const parentChain = (c) => { const out = []; const seen = new Set(); let p = c; while (p && p.parent && !seen.has(p.parent)) { seen.add(p.parent); p = conceptCards().find((x) => x.id === p.parent); if (p) out.unshift(p); } return out; };
const descendants = (id, seen = new Set()) => childrenOf(id).flatMap((c) => (seen.has(c.id) ? [] : (seen.add(c.id), [c, ...descendants(c.id, seen)])));
function openCard(id) { const c = (S.world.cards || []).find((x) => x.id === id); if (!c) return; S.cardSel = id; S.cardBase = JSON.parse(JSON.stringify(c)); S._linkedCard = id; go("d-board", id); V["d-board"](); }
async function newLinkedConcept(parent, type) {
  const pv = parent.values || {};
  const nc = { id: `card_${Date.now().toString(36)}`, title: `${type} concept`, template: "concept", column: columns()[0], labels: [], priority: parent.priority || "normal", parent: parent.id,
    update: parent.update || (conceptTypes(parent).includes("Update") ? pv["update..version"] || conceptName(parent) : ""), values: { "info..types": [type], "info..name": "" }, links: [], createdBy: S.me.name, created: Date.now() };
  const saved = await saveCard(nc);
  toast(`New ${type} concept, part of “${conceptName(parent)}”`);
  openCard(saved.id);
}
const typeChip = (c) => conceptTypes(c).map((t) => h("span", { class: "chip" }, t));
function conceptRow(c, depth) {
  const miss = missingRequired(c).length;
  return h("div", { class: "ctree-row", style: { paddingLeft: `${depth * 22}px` } },
    depth ? h("span", { class: "ctree-branch" }, "└") : null,
    h("a", { href: `#d-board/${encodeURIComponent(c.id)}`, onclick: (e) => { e.preventDefault(); openCard(c.id); } }, conceptName(c)),
    ...typeChip(c), h("span", { class: "chip jade" }, c.column || columns()[0]), miss ? h("span", { class: "chip red" }, `${miss} missing`) : null);
}
function conceptTree(c, depth = 0, seen = new Set()) {
  if (seen.has(c.id)) return [];
  seen.add(c.id);
  return [conceptRow(c, depth), ...childrenOf(c.id).flatMap((k) => conceptTree(k, depth + 1, seen))];
}
// the "linked concepts" panel inside a concept card
window.cardEditorExtras = (card, d, touchCard) => {
  if (card.template !== "concept") return null;
  const viewer = S.role === "viewer";
  const others = conceptCards().filter((c) => c.id !== card.id && !descendants(card.id).some((x) => x.id === c.id));
  const chain = parentChain(card);
  const kids = childrenOf(card.id);
  const kinds = conceptKinds();
  const addSel = h("select", { onchange: (e) => { const t = e.target.value; e.target.value = ""; if (t) newLinkedConcept({ ...card, ...d }, t); } }, h("option", { value: "" }, "+ New linked concept…"), kinds.filter((k) => k !== "Update").map((k) => h("option", { value: k }, k)));
  const linkSel = h("select", { onchange: async (e) => {
    const id = e.target.value; e.target.value = "";
    const c = conceptCards().find((x) => x.id === id);
    if (!c) return;
    await saveCard({ ...c, parent: card.id, update: c.update || d.update || "" });
    toast(`“${conceptName(c)}” is now part of “${conceptName(d)}”`); V["d-board"]();
  } }, h("option", { value: "" }, "Link an existing concept…"), others.filter((c) => c.parent !== card.id).map((c) => h("option", { value: c.id }, `${conceptName(c)} (${conceptTypes(c).join(", ") || "concept"})`)));
  const partSel = h("select", { onchange: (e) => { d.parent = e.target.value || undefined; if (!d.parent) delete d.parent; touchCard(); setTimeout(() => V["d-board"](), 700); } },
    h("option", { value: "" }, "Nothing (stands on its own)"), others.map((c) => h("option", { value: c.id, selected: d.parent === c.id }, `${conceptName(c)} (${conceptTypes(c).join(", ") || "concept"})`)));
  return h("div", { class: "card linkbox" },
    h("h3", {}, "Linked concepts"),
    chain.length ? h("div", { class: "crumbs" }, ...chain.flatMap((c, i) => [i ? h("span", { class: "muted" }, " › ") : null, h("a", { href: "#", onclick: (e) => { e.preventDefault(); openCard(c.id); } }, conceptName(c))]), h("span", { class: "muted" }, " › "), h("b", {}, conceptName(d))) : null,
    h("div", { class: "grid2" }, h("label", {}, "Part of", viewer ? h("div", {}, chain.length ? conceptName(chain[chain.length - 1]) : "Nothing") : partSel)),
    kids.length ? h("div", { class: "ctree" }, ...kids.flatMap((k) => conceptTree(k, 0))) : h("div", { class: "muted small" }, conceptTypes(d).includes("Update") ? "Add the movesets, bloodlines, bosses and islands that come in this update." : "Nothing linked yet: add what comes with this (the NPC that gives it, its boss, its bloodline…)."),
    viewer ? null : h("div", { class: "toolbar" }, addSel, others.length ? linkSel : null));
};
// every kind a concept can be: the built-in ones and your own tabs (Bloodline, Clan, Trait…)
function conceptKinds() {
  const own = (S.world.meta.tabs || []).filter((t) => t.id !== "products").map((t) => (t.singular ? t.singular[0].toUpperCase() + t.singular.slice(1) : t.name.replace(/s$/, "")));
  return [...new Set([...CONCEPT_TYPES, ...own])];
}
// the board: a concept card says what it's part of and how many concepts it holds
const baseBoard10b = V["d-board"];
V["d-board"] = (...args) => {
  baseBoard10b(...args);
  for (const el of document.querySelectorAll(".kcard[data-edit-key]")) {
    const id = el.dataset.editKey.split(":")[1];
    const c = conceptCards().find((x) => x.id === id);
    if (!c) continue;
    const ks = el.querySelector(".ks");
    const p = c.parent && conceptCards().find((x) => x.id === c.parent);
    if (p) ks.append(h("span", { class: "chip", title: "part of" }, `↳ ${conceptName(p)}`));
    const n = descendants(c.id).length;
    if (n) ks.append(h("span", { class: "chip gold", title: "linked concepts" }, `${n} linked`));
  }
};
// Concepts page: every Update as a tree, then concepts that aren't part of anything
V["d-concepts"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const all = conceptCards();
  const roots = all.filter((c) => !c.parent || !all.some((x) => x.id === c.parent));
  const updates = roots.filter((c) => conceptTypes(c).includes("Update"));
  const loose = roots.filter((c) => !conceptTypes(c).includes("Update"));
  const newUpdate = async () => {
    const nc = { id: `card_${Date.now().toString(36)}`, title: "Update concept", template: "concept", column: columns()[0], labels: [], priority: "normal", values: { "info..types": ["Update"] }, links: [], createdBy: S.me.name, created: Date.now() };
    const saved = await saveCard(nc); openCard(saved.id);
  };
  const newLoose = async (type) => {
    const nc = { id: `card_${Date.now().toString(36)}`, title: `${type} concept`, template: "concept", column: columns()[0], labels: [], priority: "normal", values: { "info..types": [type] }, links: [], createdBy: S.me.name, created: Date.now() };
    const saved = await saveCard(nc); openCard(saved.id);
  };
  const progress = (c) => { const list = [c, ...descendants(c.id)]; const done = list.filter((x) => x.column === doneColumn()).length; const miss = list.reduce((a, x) => a + missingRequired(x).length, 0); return { list, done, miss }; };
  main.append(page(h("div", { class: "pagehead" }, h("h1", {}, "Concepts"),
      S.role !== "viewer" ? h("div", { class: "toolbar" }, h("button", { class: "gold", onclick: newUpdate }, "+ New update"),
        h("select", { onchange: (e) => { const t = e.target.value; e.target.value = ""; if (t) newLoose(t); } }, h("option", { value: "" }, "+ New concept on its own…"), conceptKinds().filter((k) => k !== "Update").map((k) => h("option", { value: k }, k)))) : null),
    h("div", { class: "muted" }, "An update holds its concepts: movesets, bloodlines, bosses, islands. Each concept can hold more (the NPC that gives a moveset, its quest). Open one to add or link concepts."),
    updates.length ? updates.map((u) => { const pr = progress(u); return h("div", { class: "card" },
      h("div", { class: "toolbar" }, h("h3", { style: { margin: 0 } }, conceptName(u)), u.update || (u.values || {})["update..version"] ? h("span", { class: "chip gold" }, u.update || u.values["update..version"]) : null, h("span", { class: "spacer" }),
        h("span", { class: "muted small" }, `${pr.list.length - 1} concepts · ${pr.done} done${pr.miss ? ` · ${pr.miss} fields missing` : ""}`)),
      h("div", { class: "ctree" }, ...childrenOf(u.id).flatMap((k) => conceptTree(k, 0))),
      childrenOf(u.id).length ? null : h("div", { class: "muted small" }, "Nothing in this update yet."),
      S.role !== "viewer" ? h("div", { class: "toolbar" }, h("select", { onchange: (e) => { const t = e.target.value; e.target.value = ""; if (t) newLinkedConcept(u, t); } }, h("option", { value: "" }, "+ Add a concept to this update…"), conceptKinds().filter((k) => k !== "Update").map((k) => h("option", { value: k }, k))), h("button", { class: "ghost", onclick: () => openCard(u.id) }, "Open update")) : null); })
      : h("div", { class: "card empty" }, h("h3", {}, "No updates yet"), h("div", { class: "muted" }, "Start with an update, then add the movesets, bloodlines and bosses that come in it.")),
    loose.length ? h("div", { class: "card" }, h("h3", {}, "Not part of an update"), h("div", { class: "ctree" }, ...loose.flatMap((c) => conceptTree(c, 0)))) : null));
};

// ============================================================================ your categories (at the top) holding tabs
// meta.categories = [{ id, name, tabs: [tab ids] }]. Tabs not in a category show under "Other tabs".
const cats = () => (S.world.meta.categories || []).filter((c) => c && c.id);
async function saveCats(list) { await api("PUT", "/api/meta", { categories: list }); S.world.meta.categories = list; render(); }
function categoryDialog10(cat) {
  const name = h("input", { value: cat ? cat.name : "", placeholder: "Buffs, Gear, Shop, Events..." });
  const body = [h("label", {}, "Category name", name)];
  if (cat) {
    const tabs = (cat.tabs || []).map((id) => (S.world.meta.tabs || []).find((t) => t.id === id)).filter(Boolean);
    const entries = tabs.reduce((a, t) => a + (S.world[t.id] || []).length, 0);
    body.push(h("div", { class: "toolbar", style: { marginTop: "8px" } }, h("button", { class: "small danger", onclick: async () => {
      if ((tabs.length || entries) && !confirm(`Delete the category “${cat.name}”? It has ${tabs.length} tab${tabs.length === 1 ? "" : "s"} (${tabs.map((t) => t.name).join(", ") || "none"}) with ${entries} entries, and they go too. (History can undo it.)`)) return;
      for (const t of tabs) for (const x of [...(S.world[t.id] || [])]) await api("DELETE", `/api/item/${t.id}/${encodeURIComponent(x.id)}`);
      await api("PUT", "/api/meta", { tabs: (S.world.meta.tabs || []).filter((t) => !tabs.includes(t)), categories: cats().filter((c) => c.id !== cat.id) });
      document.querySelector(".modal-back") && document.querySelector(".modal-back").remove();
      await loadWorld(); go("dashboard");
    } }, tabs.length ? `Delete it and its ${tabs.length} tabs` : "Delete category")));
  }
  modal(cat ? `Category: ${cat.name}` : "New category", body, async () => {
    const nm = name.value.trim();
    if (!nm) return toast("Give the category a name");
    if (cat) return saveCats(cats().map((c) => (c.id === cat.id ? { ...c, name: nm } : c)));
    await saveCats([{ id: `cat${Date.now().toString(36)}`, name: nm, tabs: [] }, ...cats()]); // new categories go on top
  }, cat ? "Save" : "Make it");
}
// "+ Add tab" inside a category: make the tab (Tab dialog), then file it there
function addTabTo(cat) {
  const before = new Set((S.world.meta.tabs || []).map((t) => t.id));
  tabDialog();
  const watch = setInterval(async () => {
    if (document.querySelector(".modal-back")) return;
    clearInterval(watch);
    await new Promise((r) => setTimeout(r, 400));
    const added = (S.world.meta.tabs || []).find((t) => !before.has(t.id));
    if (added) await saveCats(cats().map((c) => (c.id === cat.id ? { ...c, tabs: [...(c.tabs || []), added.id] } : c)));
  }, 300);
}
const baseNavItems = window.customNavItems;
window.customNavItems = (item) => {
  const sub = (el) => { el.style.paddingLeft = "30px"; el.style.fontSize = "13px"; return el; };
  const out = [];
  const inCat = new Set(cats().flatMap((c) => c.tabs || []));
  if (S.role !== "viewer") out.push(h("a", { href: "#", class: "gold-link", title: "Make your own category (it goes on top) and put tabs in it", onclick: (e) => { e.preventDefault(); categoryDialog10(); } }, "+ New category"));
  for (const c of cats()) {
    out.push(h("a", { href: "#", class: "cat-link", onclick: (e) => { e.preventDefault(); if (S.role !== "viewer") categoryDialog10(c); }, title: "Rename or delete" }, c.name));
    for (const id of c.tabs || []) { const t = (S.world.meta.tabs || []).find((x) => x.id === id); if (t && S.collections[t.id]) out.push(sub(item(t.id, t.name, (S.world[t.id] || []).length))); }
    if (S.role !== "viewer") out.push(sub(h("a", { href: "#", class: "muted", onclick: (e) => { e.preventDefault(); addTabTo(c); } }, "+ Add tab")));
  }
  const loose = (S.world.meta.tabs || []).filter((t) => !inCat.has(t.id) && S.collections[t.id]);
  if (loose.length) { out.push(h("div", { class: "group" }, "Other tabs")); for (const t of loose) out.push(item(t.id, t.name, (S.world[t.id] || []).length)); }
  if (S.role !== "viewer") out.push(h("a", { href: "#", class: "muted", onclick: (e) => { e.preventDefault(); tabDialog(); } }, "+ New tab"));
  return [...(window.itemsSubNav ? window.itemsSubNav(item) : []), ...out]; // item categories + movesets, then your categories
};

// ============================================================================ Needs your OK
V.inbox = async () => {
  const main = $("#main");
  main.innerHTML = "";
  const items = [];
  let sug = [], gs = { people: [], waiting: [] };
  try { sug = (await api("GET", "/api/suggestions")).suggestions || []; } catch {}
  if (S.host) { try { gs = await api("GET", "/api/guests"); } catch {} }
  for (const s of sug.filter((x) => x.status === "open")) items.push({ t: `${s.by} suggested a change`, s: `${s.type}: ${(s.item && (s.item.name || s.item.title)) || s.itemId} (${s.action === "delete" ? "delete it" : "edit"})`, acts: S.host ? [["Approve", async () => { await api("POST", "/api/suggestions/decide", { id: s.id, approve: true }); V.inbox(); }], ["Decline", async () => { const reason = prompt("Why? (they see this)", ""); if (reason === null) return; await api("POST", "/api/suggestions/decide", { id: s.id, approve: false, reason }); V.inbox(); }]] : [] });
  for (const w of (gs.pending || [])) items.push({ t: `${w.name} wants to join`, s: `with the ${w.codeRole || "?"} code`, acts: [["Let in to edit", async () => { await api("POST", "/api/guests/decide", { token: w.token, role: "editor" }); V.inbox(); }], ["Let in to suggest", async () => { await api("POST", "/api/guests/decide", { token: w.token, role: "suggester" }); V.inbox(); }], ["Deny", async () => { await api("POST", "/api/guests/decide", { token: w.token, role: "denied" }); V.inbox(); }]] });
  const pend = (S.world.meta.scan && S.world.meta.scan.pending) || [];
  if (pend.length) items.push({ t: `${pend.length} quests found in the game are waiting`, s: "Add them, or tell Fatewright what they are", acts: [["Open Game quests", () => go("scan")]] });
  for (const p of (S.world.passes || []).filter((x) => x.status !== "approved" && Object.keys(x.changes || {}).length)) items.push({ t: `Pass waiting for review: ${p.name}`, s: `${Object.keys(p.changes).length} changes, by ${p.createdBy || "?"}`, acts: [["Review", () => { S.passSel = p.id; go("d-rebalance"); }]] });
  const reviewCol = columns().find((c) => /review/i.test(c));
  for (const c of (S.world.cards || []).filter((x) => reviewCol && x.column === reviewCol)) items.push({ t: `Card in ${reviewCol}: ${c.title}`, s: `${templateOf(c.template).name}${c.assignee ? `, ${c.assignee}` : ""}`, acts: [["Open", () => { S.cardSel = c.id; go("d-board"); }]] });
  const me = (S.me.name || "").replace(/\W/g, "");
  for (const c of (S.world.comments || []).filter((x) => !x.resolved && me && new RegExp(`@${me}\\b`, "i").test(x.text || ""))) items.push({ t: `${c.author} mentioned you`, s: String(c.text).slice(0, 140), acts: [["Open", () => { const [type, id] = String(c.target).split(":"); go(type, id); }]] });
  const rep = (S.world.meta.combat && S.world.meta.combat.report) || [];
  if (rep.length) items.push({ t: `The code report has ${rep.length} findings`, s: "Things in the game's code that change balance", acts: [["Open", () => go("d-damage")]] });
  main.append(page(h("h1", {}, "Needs your OK"), h("div", { class: "muted" }, "Suggestions, people waiting to join, passes and cards waiting for review, mentions and questions from the scan. Decline asks for a reason, so nobody's work disappears silently."),
    items.length ? h("div", { class: "card" }, items.map((x) => h("div", { class: "inboxrow" }, h("div", {}, h("div", { class: "t" }, x.t), h("div", { class: "muted small" }, x.s)), h("div", { class: "toolbar" }, x.acts.map(([l, fn], i) => h("button", { class: i === 0 ? "gold small" : "small", onclick: fn }, l)))))) : h("div", { class: "card muted" }, "Nothing is waiting for you.")));
};

// ============================================================================ decisions
V["d-decisions"] = () => {
  const main = $("#main");
  main.innerHTML = "";
  const list = (S.world.decisions || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0));
  const edit = (d) => {
    const title = h("input", { value: d ? d.title : "", placeholder: "Bosses keep no damage reduction" });
    const dec = h("textarea", { rows: 2 }, d ? d.decision || "" : "");
    const alt = h("textarea", { rows: 2 }, d ? d.alternatives || "" : "");
    const why = h("textarea", { rows: 2 }, d ? d.why || "" : "");
    const status = h("select", {}, ["proposed", "decided", "replaced"].map((s) => h("option", { value: s, selected: d ? d.status === s : s === "proposed" }, s)));
    modal(d ? "Decision" : "New decision", [h("label", {}, "What was decided", title), h("label", {}, "The decision", dec), h("label", {}, "What else was considered", alt), h("label", {}, "Why", why), h("label", {}, "Status", status)], async () => {
      const item = { id: d ? d.id : `dec_${Date.now().toString(36)}`, title: title.value || "Decision", decision: dec.value, alternatives: alt.value, why: why.value, status: status.value, approvedBy: status.value === "decided" ? (d && d.approvedBy) || S.me.name : "", at: d ? d.at : Date.now(), links: d ? d.links || [] : [] };
      await api("PUT", "/api/item/decisions", item); await loadWorld(); V["d-decisions"]();
    });
  };
  main.append(page(h("h1", {}, "Decisions"), h("div", { class: "muted" }, "What was decided, what else was considered, who approved it and why. So old debates don't restart."),
    S.role !== "viewer" ? h("div", { class: "toolbar" }, h("button", { class: "gold", onclick: () => edit(null) }, "+ New decision")) : null,
    list.length ? h("div", { class: "card" }, list.map((d) => h("div", { class: "row", onclick: () => S.role !== "viewer" && edit(d) }, h("div", { class: "t" }, h("span", { class: `chip ${d.status === "decided" ? "jade" : d.status === "replaced" ? "" : "gold"}` }, d.status), " ", d.title), h("div", { class: "s" }, [d.decision, d.why && `Why: ${d.why}`, d.approvedBy && `Approved by ${d.approvedBy}`].filter(Boolean).join(" — "))))) : h("div", { class: "card muted" }, "No decisions written down yet.")));
};

// ============================================================================ people and teams + Discord
V.people = async () => {
  const main = $("#main");
  main.innerHTML = "";
  if (!S.host) { main.append(page(h("h1", {}, "People and teams"), h("div", { class: "card muted" }, "Only the host manages people."))); return; }
  const gs = await api("GET", "/api/guests").catch(() => ({ people: [] }));
  const AREAS = [["story", "Story"], ["world", "World"], ["balance", "Balance"], ["design", "Design"], ["game", "Game"]];
  const cfg = S.world.meta.config || {};
  const hook = h("input", { placeholder: "https://discord.com/api/webhooks/...", value: cfg.discordWebhook || "", style: { minWidth: "320px" } });
  const evs = [["cards", "New cards"], ["passes", "Passes approved"], ["decisions", "Decisions"]];
  const evSel = new Set(cfg.discordEvents && cfg.discordEvents.length ? cfg.discordEvents : evs.map(([k]) => k));
  main.append(page(h("h1", {}, "People and teams"),
    h("div", { class: "muted" }, "Put each person on a team and choose the areas they may edit. Their changes anywhere else become suggestions that wait in Needs your OK."),
    h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "Person"), h("th", {}, "Role"), h("th", {}, "Team"), h("th", {}, "May edit")),
      (gs.people || []).map((g) => {
        const team = h("input", { value: (g.team && g.team.team) || "", placeholder: "Balance team", style: { maxWidth: "150px" } });
        const cur = new Set((g.team && g.team.areas) || []);
        const save = () => api("POST", "/api/guests/team", { token: g.token, team: team.value, areas: [...cur] }).then(() => toast(`Saved ${g.name}`));
        team.onchange = save;
        return h("tr", {}, h("td", {}, g.name), h("td", { class: "muted" }, g.role || ""), h("td", {}, team),
          h("td", {}, h("div", { class: "toolbar" }, AREAS.map(([a, l]) => h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: cur.has(a), onchange: (e) => { if (e.target.checked) cur.add(a); else cur.delete(a); save(); } }), ` ${l}`)), h("span", { class: "muted small" }, cur.size ? "" : "(none ticked: everything)"))));
      })),
    (gs.people || []).length ? null : h("div", { class: "card muted" }, "Nobody has joined yet. Share the link (Share, top right)."),
    h("div", { class: "card" }, h("h3", {}, "Discord pings"), h("div", { class: "muted small" }, "In your Discord server: Server settings, Integrations, Webhooks, New webhook, Copy webhook URL. Paste it here. People joining and suggestions always ping."),
      h("div", { class: "toolbar" }, hook, ...evs.map(([k, l]) => h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: evSel.has(k), onchange: (e) => { if (e.target.checked) evSel.add(k); else evSel.delete(k); } }), ` ${l}`)),
        h("button", { class: "gold small", onclick: async () => { try { await api("POST", "/api/project/config", { discordWebhook: hook.value.trim(), discordEvents: [...evSel] }); await loadWorld(); toast(hook.value.trim() ? "Discord pings are on" : "Discord pings are off"); } catch (e) { toast(e.message); } } }, "Save")))));
};

// ============================================================================ menus
const prevExtraNav10 = window.extraBalanceNav;
window.extraBalanceNav = (item) => [...(prevExtraNav10 ? prevExtraNav10(item) : []), h("div", { class: "group" }, "Team"), item("d-decisions", "Decisions", (S.world.decisions || []).length || undefined)];
// the story-side menu gets "Needs your OK" and "People and teams" at the top
const baseRenderNav10 = renderNav;
renderNav = function () {
  baseRenderNav10();
  const nav = $("#nav");
  if (!nav || !S.world || (location.hash || "").startsWith("#d-") || (window.isHomeView && window.isHomeView(S.view))) return;
  if (nav.querySelector("a[href='#inbox']")) return;
  const dash = nav.querySelector("a[href='#dashboard']");
  const a = h("a", { class: S.view === "inbox" ? "on" : "", href: "#inbox" }, "Needs your OK");
  const pp = S.host ? h("a", { class: S.view === "people" ? "on" : "", href: "#people" }, "People and teams") : null;
  if (dash) { dash.after(a); if (pp) a.after(pp); }
};

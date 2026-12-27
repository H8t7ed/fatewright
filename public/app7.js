// Fatewright: your own tabs (Bloodlines, Clans, Products... next to Races and Items), the move sheet on an
// item (a sword or spec with every skill's damage, cooldown and DPS), and the world map taken from Studio.
"use strict";

// ============================================================================ your own tabs
// A tab = meta.tabs entry { id (lowercase letters), name, singular, fields: [{ id, label, kind, options }] }.
// Every entry in it: { id, name, rarity, description, buffs: [{ stat, value, note }], <fields>, notes }.

const tabsOf = () => ((S.world && S.world.meta && S.world.meta.tabs) || []).filter((t) => S.collections && S.collections[t.id]);
const tabDef = (type) => tabsOf().find((t) => t.id === type);
const RARITIES = ["", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythical", "Secret"];

window.syncTabs = () => {
  for (const t of (S.world.meta.tabs || [])) {
    LABELS[t.id] = t.name;
    SINGULAR[t.id] = t.singular || t.name.replace(/s$/i, "").toLowerCase();
    if (!Array.isArray(S.world[t.id])) S.world[t.id] = [];
  }
};

window.customNavItems = (item) => [
  ...(window.itemsSubNav ? window.itemsSubNav(item) : []),
  ...tabsOf().map((t) => item(t.id, t.name, (S.world[t.id] || []).length)),
  S.role === "viewer" ? null : h("a", { href: "#", class: "muted", title: "Add your own tab next to Races and Items (Bloodlines, Clans, Products...)", onclick: (e) => { e.preventDefault(); tabDialog(); } }, "+ New tab"),
].filter(Boolean);

window.customNewItem = (type, name) => {
  const t = tabDef(type);
  if (!t) return { name };
  const extra = Object.fromEntries((t.fields || []).map((f) => [f.id, f.kind === "number" ? "" : ""]));
  return { name, rarity: "", description: "", buffs: [], ...extra, notes: "" };
};

window.customRowSub = (type, x) => {
  if (!tabDef(type)) return "";
  const b = (x.buffs || []).filter((y) => y.stat).slice(0, 2).map((y) => `${y.stat} ${y.value}`).join(", ");
  return [x.rarity, b].filter(Boolean).join(" · ");
};

window.customEditor = (f, d, type) => {
  const t = tabDef(type) || { name: type, fields: [] };
  ensure(d, "buffs");
  const kindOpts = (fd) => fd.kind === "long" ? { type: "textarea", rows: 3 } : fd.kind === "number" ? { type: "number" } : fd.kind === "select" ? { type: "select", options: ["", ...(fd.options || [])] } : {};
  f.append(
    h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true }), field(d, "rarity", "Rarity", { list: "dl-rarity" })),
    h("datalist", { id: "dl-rarity" }, RARITIES.filter(Boolean).map((r) => h("option", { value: r }))),
    field(d, "description", "Description ([[Name]] makes a link)", { type: "textarea" }),
    h("div", { class: "card" }, h("h3", {}, "Buffs it gives"),
      h("div", { class: "muted" }, "One row per stat: what it changes, by how much (e.g. 25 for +25%, x1.5), and how it works."),
      rows(d.buffs, [{ key: "stat", ph: "stat (Damage, Max HP, Luck, Crit Chance…)", w: "1.2fr", list: "dl-buffstats" }, { key: "value", ph: "value", w: "0.6fr" }, { key: "note", ph: "how it works / when", w: "1.6fr" }], "buff", { stat: "", value: "", note: "" }),
      h("datalist", { id: "dl-buffstats" }, ["Damage", "Max HP", "Damage Reduction", "Crit Chance", "Crit Damage", "Luck", "Lifesteal", "Speed", "Jump", "Cooldown Reduction", "XP", "Money", "Gems", "Melee Damage", "Sword Damage", "Power Damage"].map((s) => h("option", { value: s })))),
    (t.fields || []).length ? h("div", { class: "grid2" }, (t.fields || []).map((fd) => field(d, fd.id, fd.label || fd.id, kindOpts(fd)))) : null,
    field(d, "notes", "Notes (where it is in the game's code, how to get it)", { type: "textarea" }),
  );
};

window.collectionBar = (type) => (tabDef(type) && S.role !== "viewer" ? h("button", { class: "small", title: "Rename this tab, change its fields or remove it", onclick: () => tabDialog(tabDef(type)) }, "Tab…") : null);

function tabDialog(existing) {
  const t = existing ? clone(existing) : { id: "", name: "", singular: "", fields: [] };
  const name = h("input", { value: t.name, placeholder: "Bloodlines" });
  const singular = h("input", { value: t.singular || "", placeholder: "bloodline" });
  const fieldsText = h("textarea", { rows: 4, placeholder: "One extra field per line: Label, or Label: number, or Label: long, or Label: a | b | c (a choice)" });
  fieldsText.value = (t.fields || []).map((f) => f.kind === "select" ? `${f.label}: ${(f.options || []).join(" | ")}` : f.kind && f.kind !== "text" ? `${f.label}: ${f.kind}` : f.label).join("\n");
  const parseFields = () => fieldsText.value.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [label, rest] = l.split(/:(.*)/).map((x) => (x || "").trim());
    const id = slugify(label).replace(/_(.)/g, (m, c) => c.toUpperCase());
    if (!rest) return { id, label, kind: "text" };
    if (["number", "long", "text"].includes(rest)) return { id, label, kind: rest };
    return { id, label, kind: "select", options: rest.split("|").map((x) => x.trim()).filter(Boolean) };
  });
  const body = [h("div", { class: "grid2" }, h("label", {}, "Tab name", name), h("label", {}, "One of them is a…", singular)),
    h("label", {}, "Extra fields (every entry already has name, rarity, description, buffs and notes)", fieldsText)];
  if (existing) {
    const n = (S.world[existing.id] || []).length;
    body.push(h("div", { class: "toolbar", style: { marginTop: "8px" } }, h("button", { class: "small danger", onclick: async () => {
      if (n && !confirm(`Remove the tab "${existing.name}" and its ${n} entries? (Undo with History, and backups are kept.)`)) return;
      for (const x of [...(S.world[existing.id] || [])]) await api("DELETE", `/api/item/${existing.id}/${encodeURIComponent(x.id)}`);
      await api("PUT", "/api/meta", { tabs: (S.world.meta.tabs || []).filter((x) => x.id !== existing.id) });
      document.querySelector(".modal-back") && document.querySelector(".modal-back").remove();
      await loadWorld(); go("dashboard");
    } }, n ? `Remove tab and its ${n} entries` : "Remove tab")));
  }
  modal(existing ? `Tab: ${existing.name}` : "New tab", body, async () => {
    const nm = name.value.trim();
    if (!nm) return toast("Give the tab a name");
    let id = existing ? existing.id : nm.toLowerCase().replace(/[^a-z]/g, "") || "tab";
    if (!existing) { const base = id; let i = 0; const letters = "abcdefghijklmnopqrstuvwxyz"; while (S.collections[id] || ["meta", "board", "plans", "suggestions", "map", "maps"].includes(id)) id = base + letters[i++ % 26]; }
    const tab = { id, name: nm, singular: singular.value.trim() || nm.replace(/s$/i, "").toLowerCase(), fields: parseFields() };
    const tabs = [...(S.world.meta.tabs || []).filter((x) => x.id !== id), tab];
    await api("PUT", "/api/meta", { tabs });
    await loadWorld();
    go(id);
  }, existing ? "Save" : "Add tab");
}

// ============================================================================ the move sheet on an item
// Everything linked to a sword / spec / fruit: each move with its damage, cooldown, DPS, range, where it is
// in the code (opens in Studio), and how the whole kit compares with the others of the same kind.

const MOVE_BACKUP = /BACKUP|Backup|_v1_|Pre[A-Z][A-Za-z0-9]*_20|^ServerStorage\/_/;
function movesOf(item, all) {
  const out = [];
  for (const nm of item.moves || []) {
    const hits = all.filter((a) => a.name === nm);
    const a = hits.find((x) => !MOVE_BACKUP.test(`${x.path || ""}${x.group || ""}`)) || hits[0];
    out.push(a ? { nm, a } : { nm, a: null });
  }
  return out;
}
const kitDps = (list) => list.reduce((s, x) => s + (x.a && x.a.damage !== undefined && x.a.cooldown ? x.a.damage / x.a.cooldown : 0), 0);

window.itemMovesCard = (d) => {
  if (!["moveset", "technique", "fruit", "weapon"].includes(d.kind) && !(d.moves || []).length) return null;
  if (typeof abilityList !== "function") return null;
  const all = abilityList();
  const mine = movesOf(d, all);
  const kit = kitDps(mine);
  const peers = (S.world.items || []).filter((x) => x.kind === d.kind && (x.moves || []).length).map((x) => kitDps(movesOf(x, all))).filter((x) => x > 0).sort((a, b) => a - b);
  const median = peers.length ? peers[Math.floor(peers.length / 2)] : 0;
  const n = (x, dg = 2) => (x === undefined || x === null || x === "" || isNaN(x) ? "–" : String(Math.round(Number(x) * 10 ** dg) / 10 ** dg));
  const open = (a) => api("POST", "/api/roblox/open", { path: a.path, line: a.line, placeId: S.world.meta.combat && S.world.meta.combat.place }).then(() => toast("Opening it in Studio (the plugin picks it up)"));
  const table = h("table", {},
    h("tr", {}, h("th", {}, "Move"), h("th", {}, "Damage"), h("th", {}, "Cooldown"), h("th", {}, "Damage / s"), h("th", {}, "Range"), h("th", {}, "Duration"), h("th", {}, "Where")),
    mine.map(({ nm, a }) => h("tr", {},
      h("td", {}, nm),
      a ? [h("td", {}, n(a.damage)), h("td", {}, a.cooldown ? `${n(a.cooldown)} s` : "–"), h("td", {}, a.damage !== undefined && a.cooldown ? n(a.damage / a.cooldown) : "–"), h("td", {}, n(a.range)), h("td", {}, n(a.duration)),
        h("td", {}, a.fromGame ? h("a", { href: "#", style: { color: "var(--gold)" }, title: "Open this line in Studio", onclick: (e) => { e.preventDefault(); open(a); } }, `${String(a.path).split("/").pop()}:${a.line}`) : h("span", { class: "muted" }, "added by hand"))]
        : h("td", { colspan: 6, class: "muted" }, "not in the stat database (rescan, or add it below)"))));
  const addMove = () => {
    const nm = h("input", { placeholder: "Skill name, e.g. Moon Slash" });
    const dmg = h("input", { type: "number", placeholder: "damage" });
    const cd = h("input", { type: "number", placeholder: "cooldown (s)" });
    const rg = h("input", { type: "number", placeholder: "range" });
    modal(`New move for ${d.name}`, [h("div", { class: "grid2" }, h("label", {}, "Name", nm), h("label", {}, "Damage", dmg), h("label", {}, "Cooldown (seconds)", cd), h("label", {}, "Range", rg))], async () => {
      if (!nm.value.trim()) return toast("Give the move a name");
      const full = `${d.name} › ${nm.value.trim()}`;
      const ab = { id: slugify(full), name: full, group: d.name, damage: dmg.value === "" ? "" : Number(dmg.value), cooldown: cd.value === "" ? "" : Number(cd.value), range: rg.value === "" ? "" : Number(rg.value), cost: "", duration: "", notes: `Move of ${d.name} (added by hand)` };
      const r = await api("PUT", "/api/item/abilities", ab);
      S.world.abilities = (S.world.abilities || []).filter((x) => x.id !== r.item.id).concat(r.item);
      ensure(d, "moves").push(full);
      touch(true);
    }, "Add move");
  };
  return h("div", { class: "card" },
    h("h3", {}, `Moves and numbers (${mine.length})`),
    mine.length ? table : h("div", { class: "muted" }, "No moves linked yet."),
    kit ? h("div", { class: "muted", style: { marginTop: "6px" } }, `Whole kit: ${n(kit, 1)} damage per second of cooldown${median ? ` · ${n(kit / median, 2)}x the middle ${d.kind} (${n(median, 1)})` : ""}. Damage here is the move's base number: the game multiplies it by stats, race, gear and the rest (Design › How damage works).`) : null,
    S.role !== "viewer" ? h("div", { class: "toolbar", style: { marginTop: "8px" } }, h("button", { class: "small", onclick: addMove }, "+ Add a move"), h("a", { href: "#d-abilities", class: "muted" }, "Stat database")) : null);
};

// ============================================================================ world map
// Zoom from the whole sea down to one building (0.05x - 40x), pins as small dots that keep their size on
// screen, names shown only where they don't cover each other (all names on hover), filters + search,
// and "Make map from Studio" (the plugin takes a top-down picture of the place, read only).

const wmView = { x: 20, y: 20, z: 0.6, fitted: null };
const wmShow = { locations: true, boss: true, giver: true, other: true, search: "" };
const pinKind = (pin) => {
  if (pin.type === "locations") return "locations";
  const n = pin.type === "npcs" ? (S.world.npcs || []).find((x) => x.id === pin.ref) : null;
  if (n && n.kind === "boss") return "boss";
  if (n && n.kind === "quest giver") return "giver";
  return "other";
};
const PIN_COLOR = { locations: "var(--jade)", boss: "#ff6b6b", giver: "var(--violet)", other: "var(--blue)" };
const PIN_RANK = { locations: 0, boss: 1, giver: 2, other: 3 };

V.map = async (mapId) => {
  const maps = S.world.maps || [];
  const main = $("#main");
  main.innerHTML = "";
  S.mapSel = mapId || S.mapSel || ((maps.find((x) => x.id.startsWith("studio_")) || maps[0]) || {}).id;
  const m = maps.find((x) => x.id === S.mapSel);
  if (wmView.fitted !== S.mapSel) wmView.fitted = null;
  const upload = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", style: { display: "none" }, onchange: async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(file); });
    const up = await api("POST", "/api/maps/image", { name: file.name, dataUrl });
    const item = { id: uniqueId("maps", slugify(file.name.replace(/\.\w+$/, ""))), name: file.name.replace(/\.\w+$/, ""), image: up.file, pins: [] };
    const r = await api("PUT", "/api/item/maps", item);
    pushUndo(r.history);
    S.world.maps.push(r.item);
    V.map(r.item.id);
  } });
  const quality = h("select", { title: "How sharp the Studio picture is (sharper takes longer in Studio)" }, [["1024", "Normal (1024)"], ["1536", "Sharp (1536)"], ["2048", "Very sharp (2048)"]].map(([v, t]) => h("option", { value: v, selected: v === (localStorage.getItem("fw-map-q") || "1536") }, t)));
  const fromStudio = async (island) => {
    localStorage.setItem("fw-map-q", quality.value);
    const place = (S.world.meta.places || [])[0];
    const r = await api("POST", "/api/maps/studio", { placeId: place ? place.placeId : "any", size: Number(quality.value), island: typeof island === "string" ? island : undefined });
    toast(r.seen ? `Asked Studio for ${typeof island === "string" ? "a close-up of " + island : "the map"}: it takes a moment (watch the plugin panel)` : "Open the place in Roblox Studio with the Fatewright plugin first");
    const at = Math.max(0, ...maps.filter((x) => x.id.startsWith("studio_") && x.studio).map((x) => x.studio.at || 0));
    for (let i = 0; i < 100; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      await loadWorld();
      const nm = (S.world.maps || []).find((x) => x.id.startsWith("studio_") && x.studio && x.studio.at > at);
      if (nm) { wmView.fitted = null; toast(`World map from Studio: ${(nm.pins || []).length} pins`); return V.map(nm.id); }
    }
  };
  const viewer = S.role === "viewer";
  const islandsKnown = [...new Set(maps.filter((x) => x.studio && !x.studio.area).flatMap((x) => (x.studio.islands || []).map((i) => i.name)))].sort();
  const search = h("input", { placeholder: "Find a pin…", value: wmShow.search, style: { width: "150px" }, oninput: (e) => { wmShow.search = e.target.value; draw(); } });
  const filt = (key, text) => h("label", { class: "inline", style: { color: PIN_COLOR[key], whiteSpace: "nowrap" } }, h("input", { type: "checkbox", checked: wmShow[key], style: { width: "auto" }, onchange: (e) => { wmShow[key] = e.target.checked; draw(); } }), ` ${text}`);
  const zoomBy = (f) => { const r = canvas.getBoundingClientRect(); const mx = r.width / 2, my = r.height / 2; const z = Math.min(40, Math.max(0.05, wmView.z * f)); wmView.x = mx - ((mx - wmView.x) * z) / wmView.z; wmView.y = my - ((my - wmView.y) * z) / wmView.z; wmView.z = z; apply(); };
  const bar = h("div", { class: "toolbar", style: { position: "absolute", top: "12px", left: "12px", right: "12px", zIndex: 3, background: "#0b0d12dd", padding: "8px", borderRadius: "8px", flexWrap: "wrap", gap: "6px" } },
    maps.length ? h("select", { onchange: (e) => { wmView.fitted = null; V.map(e.target.value); } }, maps.map((x) => h("option", { value: x.id, selected: x.id === S.mapSel }, x.name))) : null,
    !viewer ? h("button", { class: "gold", onclick: fromStudio, title: "The Fatewright plugin looks down on the open place and sends the picture, the islands and the NPCs (read only)" }, "Make map from Studio") : null, !viewer ? quality : null,
    !viewer && islandsKnown.length ? h("select", { title: "A sharper map of one island: Studio frames just that island", onchange: (e) => { const v = e.target.value; e.target.value = ""; if (v) fromStudio(v); } }, [h("option", { value: "" }, "Close-up of an island…"), ...islandsKnown.map((n) => h("option", { value: n }, n))]) : null,
    !viewer ? h("button", { onclick: () => upload.click() }, "Upload image") : null,
    m && !viewer ? h("button", { onclick: () => { S.pinMode = true; toast("Click the map where the pin goes"); } }, "+ Pin") : null,
    m ? [h("span", { class: "spacer" }), filt("locations", "Islands"), filt("boss", "Bosses"), filt("giver", "Quest givers"), filt("other", "Others"), search,
      h("button", { class: "small", onclick: () => zoomBy(1.6), title: "Zoom in" }, "+"), h("button", { class: "small", onclick: () => zoomBy(1 / 1.6), title: "Zoom out" }, "−"), h("button", { class: "small", onclick: () => fit(), title: "Show the whole map" }, "Fit")] : null, upload);
  const canvas = h("div", { class: "canvas" });
  main.append(canvas);
  canvas.append(bar);
  if (!m) { canvas.append(h("div", { class: "hint", style: { bottom: "auto", top: "80px" } }, "Press “Make map from Studio” (with the place open in Studio), or upload your own map image. Then pin quests, places, characters and events on it.")); return; }
  const layer = h("div", { class: "layer" });
  const img = h("img", { src: `/maps/${encodeURIComponent(m.image)}?code=${encodeURIComponent(S.me.code)}`, style: { display: "block", userSelect: "none", pointerEvents: "none" } });
  layer.append(img);
  const pinLayer = h("div", { style: { position: "absolute", inset: "0", pointerEvents: "none", overflow: "hidden" } }); // pins live in screen space: they never grow with the zoom
  canvas.append(layer, pinLayer);
  const scale = h("div", { class: "muted", style: { position: "absolute", bottom: "40px", left: "14px", zIndex: 3, background: "#0b0d12cc", padding: "3px 8px", borderRadius: "6px", fontSize: "12px" } });
  canvas.append(scale);
  const savePins = async () => { const r = await api("PUT", "/api/item/maps", m); pushUndo(r.history); };
  const studsPerPx = m.studio && m.studio.bounds ? (m.studio.bounds.maxX - m.studio.bounds.minX) / (m.studio.width || img.naturalWidth || 1) : 0;
  const els = [];
  const build = () => {
    pinLayer.innerHTML = ""; els.length = 0;
    for (const pin of m.pins || []) {
      const it = (S.world[pin.type] || []).find((x) => x.id === pin.ref);
      const kind = pinKind(pin), name = it ? it.name || it.title : pin.ref;
      const dot = h("div", { style: { position: "absolute", width: "10px", height: "10px", marginLeft: "-5px", marginTop: "-5px", borderRadius: "50%", background: PIN_COLOR[kind], border: "2px solid #111", boxShadow: "0 0 0 1px #fff8", cursor: "pointer", pointerEvents: "auto" } });
      const tag = h("div", { style: { position: "absolute", transform: "translate(-50%, calc(-100% - 8px))", background: PIN_COLOR[kind], color: "#111", padding: "2px 7px", borderRadius: "9px", fontSize: "12px", fontWeight: 700, whiteSpace: "nowrap", boxShadow: "0 3px 8px #000a", pointerEvents: "none" } }, name);
      const el = { pin, it, kind, name, dot, tag };
      dot.title = `${name} (${kind === "locations" ? "island" : kind === "giver" ? "quest giver" : kind})`;
      dot.addEventListener("mouseenter", () => { tag.style.display = ""; tag.style.zIndex = 5; });
      dot.addEventListener("mouseleave", () => { tag.style.zIndex = ""; place(); });
      let d = null;
      dot.addEventListener("mousedown", (e) => { e.stopPropagation(); e.preventDefault(); d = { x: e.clientX, y: e.clientY, px: pin.x, py: pin.y, moved: false }; });
      window.addEventListener("mousemove", (e) => { if (!d || viewer) return; d.moved = true; pin.x = d.px + (e.clientX - d.x) / wmView.z / img.naturalWidth; pin.y = d.py + (e.clientY - d.y) / wmView.z / img.naturalHeight; place(); }, { signal: psig });
      window.addEventListener("mouseup", () => { if (!d) return; const moved = d.moved; d = null; if (moved) { pin.auto = false; savePins(); } else if (it) popupPage({ type: pin.type, id: pin.ref }); }, { signal: psig });
      dot.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!viewer && confirm(`Remove the pin “${name}”?`)) { m.pins = m.pins.filter((x) => x !== pin); savePins(); build(); place(); } });
      pinLayer.append(dot, tag);
      els.push(el);
    }
  };
  // names only where there is room: islands first, then bosses, quest givers, the rest
  const place = () => {
    const W = img.naturalWidth || 1, H = img.naturalHeight || 1, q = wmShow.search.trim().toLowerCase();
    const taken = [];
    const sorted = [...els].sort((a, b) => PIN_RANK[a.kind] - PIN_RANK[b.kind]);
    for (const el of sorted) {
      const shown = wmShow[el.kind] && (!q || el.name.toLowerCase().includes(q));
      const sx = wmView.x + el.pin.x * W * wmView.z, sy = wmView.y + el.pin.y * H * wmView.z;
      el.dot.style.display = shown ? "" : "none";
      el.dot.style.left = `${sx}px`; el.dot.style.top = `${sy}px`;
      el.tag.style.left = `${sx}px`; el.tag.style.top = `${sy}px`;
      if (!shown) { el.tag.style.display = "none"; continue; }
      const w = el.name.length * 7 + 16, rect = [sx - w / 2, sy - 30, sx + w / 2, sy - 8];
      const free = !taken.some((r) => rect[0] < r[2] && rect[2] > r[0] && rect[1] < r[3] && rect[3] > r[1]);
      const force = q && el.name.toLowerCase().includes(q);
      el.tag.style.display = free || force ? "" : "none";
      if (free) taken.push(rect);
    }
    if (studsPerPx) { const s = studsPerPx / wmView.z; scale.textContent = `zoom ${Math.round(wmView.z * 100) / 100}x · 1 screen pixel ≈ ${s >= 1 ? Math.round(s) : Math.round(s * 10) / 10} studs · scroll to zoom, drag to move, double-click to zoom in`; }
    else scale.textContent = `zoom ${Math.round(wmView.z * 100) / 100}x · scroll to zoom, drag to move`;
    img.style.imageRendering = wmView.z > 3 ? "pixelated" : "auto";
  };
  const psig = scopeSignal("pins");
  const apply = () => { layer.style.transform = `translate(${wmView.x}px, ${wmView.y}px) scale(${wmView.z})`; place(); };
  const fit = () => {
    const r = canvas.getBoundingClientRect(); const W = img.naturalWidth || 1, H = img.naturalHeight || 1;
    const z = Math.min((r.width - 40) / W, (r.height - 110) / H);
    wmView.z = Math.max(0.05, Math.min(40, z)); wmView.x = (r.width - W * wmView.z) / 2; wmView.y = 70 + (r.height - 90 - H * wmView.z) / 2;
    wmView.fitted = S.mapSel; apply();
  };
  img.onload = () => { build(); if (wmView.fitted !== S.mapSel) fit(); else apply(); };
  canvas.addEventListener("dblclick", (e) => {
    if (e.target !== canvas && !e.target.classList.contains("layer")) return;
    const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.min(40, wmView.z * 2); wmView.x = mx - ((mx - wmView.x) * z) / wmView.z; wmView.y = my - ((my - wmView.y) * z) / wmView.z; wmView.z = z; apply();
  });
  canvas.addEventListener("click", (e) => {
    if (!S.pinMode) return;
    S.pinMode = false;
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left - wmView.x) / wmView.z / img.naturalWidth, y = (e.clientY - r.top - wmView.y) / wmView.z / img.naturalHeight;
    const type = h("select", {}, ["locations", "quests", "events", "npcs", "factions", "lore"].map((t) => h("option", { value: t }, label(t))));
    const ref = h("input", { list: "dl-pin" });
    const fill = () => datalist("dl-pin", (S.world[type.value] || []).map((x2) => ({ value: x2.id, label: x2.name || x2.title })));
    type.onchange = fill; fill();
    modal("Pin", [h("div", { class: "grid2" }, h("label", {}, "What", type), h("label", {}, "Which", ref))], () => { ensure(m, "pins").push({ id: `p${Date.now().toString(36)}`, type: type.value, ref: ref.value, x, y }); savePins(); build(); place(); }, "Add pin");
  });
  canvas.append(h("div", { class: "hint" }, "Scroll or + / − to zoom (up to 40x) · double-click to zoom in · drag to move · hover a dot for its name · click it to open · drag a dot to move it · right-click to remove"));
  panZoom(canvas, layer, wmView, place, undefined, { min: 0.05, max: 40, step: 1.2 });
};

// ============================================================================ movesets
// Every fist, sword and fruit moveset in one place: its moves with damage, cooldown and damage per
// second, and how the whole kit compares with the others of its group (from the stat database).

const MS_GROUPS = [["all", "All"], ["Melee", "Fists"], ["Sword", "Swords"], ["Fruit", "Fruits"], ["Other", "Other"]];
const msView = { group: "all", sort: "dps", search: "" };
function movesetGroup(it) {
  if (it.style) return it.style;
  if (it.kind === "fruit") return "Fruit";
  const m = /\((Melee|Sword|Power) scaling\)|^(Melee|Sword|Power) weapon/.exec(it.description || "");
  const g = m && (m[1] || m[2]);
  return g === "Power" ? "Fruit" : g || "Other";
}
const RARITY_ORDER = ["", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythical", "Secret"];

V.movesets = () => {
  const all = typeof abilityList === "function" ? abilityList() : [];
  const kits = (S.world.items || []).filter((x) => ["moveset", "weapon", "fruit"].includes(x.kind)).map((it) => {
    const moves = movesOf(it, all);
    return { it, group: movesetGroup(it), moves, dps: kitDps(moves) };
  });
  const medianOf = (g) => { const v = kits.filter((k) => k.group === g && k.dps > 0).map((k) => k.dps).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  const medians = Object.fromEntries(["Melee", "Sword", "Fruit", "Other"].map((g) => [g, medianOf(g)]));
  const n = (x, d = 2) => (x === undefined || x === null || x === "" || isNaN(x) ? "–" : String(Math.round(Number(x) * 10 ** d) / 10 ** d));
  const main = $("#main");
  main.innerHTML = "";
  const grid = h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: "12px" } });
  const counts = Object.fromEntries(MS_GROUPS.map(([g]) => [g, g === "all" ? kits.length : kits.filter((k) => k.group === g).length]));
  const seg = h("div", { class: "seg" }, MS_GROUPS.map(([g, t]) => h("button", { class: msView.group === g ? "on" : "", onclick: () => { msView.group = g; V.movesets(); } }, `${t} (${counts[g]})`)));
  const sort = h("select", { onchange: (e) => { msView.sort = e.target.value; draw(); } }, [["dps", "Strongest kit first"], ["weak", "Weakest kit first"], ["name", "Name"], ["rarity", "Rarity"]].map(([v, t]) => h("option", { value: v, selected: v === msView.sort }, t)));
  const search = h("input", { placeholder: "Search a moveset or move…", value: msView.search, style: { width: "220px" }, oninput: (e) => { msView.search = e.target.value; draw(); } });
  const newOne = S.role === "viewer" ? null : h("button", { class: "gold", onclick: () => {
    const name = h("input", { placeholder: "Moon Blade" });
    const style = h("select", {}, [["Melee", "Fist (Melee)"], ["Sword", "Sword"], ["Fruit", "Fruit"], ["Other", "Other"]].map(([v, t]) => h("option", { value: v, selected: v === (msView.group === "all" ? "Sword" : msView.group) }, t)));
    modal("New moveset", [h("div", { class: "grid2" }, h("label", {}, "Name", name), h("label", {}, "Type", style))], async () => {
      const nm = name.value.trim();
      if (!nm) return toast("Give it a name");
      const item = { id: uniqueId("items", slugify(nm)), name: nm, kind: style.value === "Fruit" ? "fruit" : "moveset", style: style.value, grade: "", moves: [], description: style.value === "Fruit" ? "Fruit power. Power scaling." : `Spec (${style.value} scaling).`, notes: "Made in Fatewright." };
      const r = await api("PUT", "/api/item/items", item);
      S.world.items.push(r.item);
      go("items", r.item.id);
      toast("Now add its moves with “+ Add a move”");
    }, "Make it");
  } }, "+ New moveset");
  const draw = () => {
    grid.innerHTML = "";
    const q = msView.search.trim().toLowerCase();
    let list = kits.filter((k) => (msView.group === "all" || k.group === msView.group) && (!q || k.it.name.toLowerCase().includes(q) || (k.it.moves || []).some((m) => m.toLowerCase().includes(q))));
    const rk = (k) => RARITY_ORDER.indexOf(k.it.grade || "");
    list.sort(msView.sort === "name" ? (a, b) => a.it.name.localeCompare(b.it.name) : msView.sort === "rarity" ? (a, b) => rk(b) - rk(a) || b.dps - a.dps : msView.sort === "weak" ? (a, b) => a.dps - b.dps : (a, b) => b.dps - a.dps);
    for (const k of list) {
      const med = medians[k.group];
      const ratio = med && k.dps ? k.dps / med : 0;
      const chip = ratio ? h("span", { class: `chip ${ratio >= 3 ? "red" : ratio <= 0.33 ? "gold" : "jade"}`, title: `whole kit compared with the middle ${k.group === "Melee" ? "fist" : k.group.toLowerCase()} moveset (${n(med, 1)} damage per second)` }, `${n(ratio, 2)}x`) : null;
      const groupName = (MS_GROUPS.find(([g]) => g === k.group) || [0, k.group])[1].replace(/s$/, "");
      grid.append(h("div", { class: "card", style: { margin: 0 } },
        h("div", { class: "toolbar", style: { marginBottom: "6px" } },
          h("a", { href: `#items/${encodeURIComponent(k.it.id)}`, style: { color: "var(--gold)", fontWeight: 700, fontSize: "16px" } }, k.it.name),
          k.it.grade ? h("span", { class: "chip" }, k.it.grade) : null, h("span", { class: "chip violet" }, groupName), h("span", { class: "spacer" }), chip),
        k.moves.length ? h("table", {}, h("tr", {}, h("th", {}, "Move"), h("th", {}, "Damage"), h("th", {}, "Cooldown"), h("th", {}, "Dmg/s")),
          k.moves.map(({ nm, a }) => h("tr", {}, h("td", { title: nm }, nm.replace(/^.*?›\s*/, "") + (a && a.manual ? " ✎" : "")),
            h("td", {}, a ? n(a.damage) : "–"), h("td", {}, a && a.cooldown ? `${n(a.cooldown)}s` : "–"), h("td", {}, a && a.damage !== undefined && a.cooldown ? n(a.damage / a.cooldown) : "–"))))
          : h("div", { class: "muted" }, "No moves linked yet: open it and press “+ Add a move”."),
        h("div", { class: "muted", style: { marginTop: "6px", fontSize: "12px" } }, k.dps ? `Kit: ${n(k.dps, 1)} damage per second of cooldown` : (k.it.description || "").slice(0, 140))));
    }
    if (!list.length) grid.append(h("div", { class: "muted" }, "Nothing here yet."));
  };
  main.append(page(
    h("h1", {}, "Movesets"),
    h("div", { class: "muted" }, "Every fist, sword and fruit with its moves. Damage is the move's base number (the game multiplies it by stats, race, gear and the rest: Design › How damage works). The chip compares the whole kit with the middle one of its group: red = 3x or more, gold = a third or less."),
    h("div", { class: "toolbar", style: { margin: "12px 0" } }, seg, h("span", { class: "spacer" }), search, sort, newOne),
    grid));
  draw();
};

// ============================================================================ item categories + menu
// Items get sub-tabs per category (pill, weapon, armor... and your own: meta.itemKinds [{ id, name }]),
// Movesets get Fists / Swords / Fruits sub-tabs.

const BUILTIN_KINDS = ["pill", "weapon", "armor", "material", "treasure", "technique", "moveset", "fruit", "key", "food", "other"];
const KIND_NAMES = { pill: "Consumables", weapon: "Weapons", armor: "Armor & accessories", material: "Materials", treasure: "Chests & crates", technique: "Techniques", moveset: "Movesets", fruit: "Fruits", key: "Keys & tokens", food: "Food", other: "Other" };
const customKinds = () => ((S.world && S.world.meta && S.world.meta.itemKinds) || []).filter((k) => k && k.id);
window.itemKinds = () => [...BUILTIN_KINDS, ...customKinds().map((k) => k.id).filter((id) => !BUILTIN_KINDS.includes(id))];
const kindName = (k) => (customKinds().find((x) => x.id === k) || {}).name || KIND_NAMES[k] || k;
S.itemKind = S.itemKind || null;

window.collectionFilter = (type, list) => (type === "items" && S.itemKind ? (list || []).filter((x) => (x.kind || "other") === S.itemKind) : list);
const prevBar = window.collectionBar;
window.collectionBar = (type) => {
  if (type === "items" && S.itemKind) return h("span", { class: "chip gold", style: { cursor: "pointer", whiteSpace: "nowrap" }, title: "Show every item", onclick: () => { S.itemKind = null; render(); } }, `${kindName(S.itemKind)} ✕`);
  return prevBar ? prevBar(type) : null;
};

const MS_VIEWS = { Melee: "fists", Sword: "swords", Fruit: "fruits" };
window.itemsSubNav = (item) => {
  const items = S.world.items || [];
  const count = (k) => items.filter((x) => (x.kind || "other") === k).length;
  const sub = (el) => { el.style.paddingLeft = "30px"; el.style.fontSize = "13px"; return el; };
  const kinds = window.itemKinds().filter((k) => count(k) || customKinds().some((c) => c.id === k));
  const out = kinds.map((k) => sub(h("a", { class: S.view === "items" && S.itemKind === k ? "on" : "", href: "#items", onclick: () => { S.itemKind = k; if (S.view === "items") setTimeout(render, 0); } }, kindName(k), h("span", { class: "n" }, count(k)))));
  if (S.role !== "viewer") out.push(sub(h("a", { href: "#", class: "muted", title: "Add your own item category", onclick: (e) => { e.preventDefault(); categoryDialog(); } }, "+ New category")));
  const ms = items.filter((x) => ["moveset", "weapon", "fruit"].includes(x.kind));
  out.push(item("movesets", "Movesets", ms.length));
  for (const [g, view] of Object.entries(MS_VIEWS)) out.push(sub(item(view, { Melee: "Fists", Sword: "Swords", Fruit: "Fruits" }[g], ms.filter((x) => movesetGroup(x) === g).length)));
  return out;
};

function categoryDialog() {
  const name = h("input", { placeholder: "Pets" });
  const list = customKinds().length ? h("div", { class: "card", style: { marginTop: "8px" } }, h("div", { class: "muted small" }, "Your item categories. Removing one moves its items to Other."), ...customKinds().map((k) => {
    const count = (S.world.items || []).filter((x) => x.kind === k.id).length;
    return h("div", { class: "toolbar", style: { marginTop: "6px" } }, h("span", {}, `${k.name} (${count})`), h("span", { class: "spacer" }), h("button", { class: "small danger", onclick: async () => {
      if (!confirm(`Remove “${k.name}”? Its ${count} item${count === 1 ? "" : "s"} will stay in Other.`)) return;
      const moved = (S.world.items || []).filter((x) => x.kind === k.id).map((x) => ({ ...x, kind: "other" }));
      if (moved.length) await api("POST", "/api/items/bulk", { type: "items", items: moved });
      await api("PUT", "/api/meta", { itemKinds: customKinds().filter((x) => x.id !== k.id) });
      if (S.itemKind === k.id) S.itemKind = null;
      await loadWorld(); categoryDialog();
      const old = document.querySelectorAll(".modal-back"); if (old.length > 1) old[0].remove();
      toast(`Removed ${k.name}; kept ${count} item${count === 1 ? "" : "s"} in Other`);
    } }, "Remove"));
  })) : h("div", { class: "muted small", style: { marginTop: "8px" } }, "No custom categories yet.");
  modal("New item category", [h("label", {}, "Name", name), list], async () => {
    const nm = name.value.trim();
    if (!nm) return toast("Give the category a name");
    const id = slugify(nm);
    if (window.itemKinds().includes(id)) { S.itemKind = id; return go("items"); }
    await api("PUT", "/api/meta", { itemKinds: [...customKinds(), { id, name: nm }] });
    await loadWorld();
    S.itemKind = id;
    go("items");
    toast(`“${nm}” added: pick it as an item's Category`);
  }, "Add category");
}

// the Fists / Swords / Fruits sub-tabs are the Movesets page with one group
for (const [g, view] of Object.entries(MS_VIEWS)) V[view] = () => { msView.group = g; V.movesets(true); };
const baseMovesets = V.movesets;
V.movesets = (keep) => {
  if (!keep && S.view === "movesets" && Object.keys(MS_VIEWS).includes(msView.group)) msView.group = "all";
  baseMovesets();
  // the group buttons go to the sub-tabs
  for (const b of document.querySelectorAll("#main .seg button")) {
    const g = (MS_GROUPS.find(([, t]) => b.textContent.startsWith(t)) || [])[0];
    if (!g) continue;
    b.onclick = () => { if (MS_VIEWS[g]) go(MS_VIEWS[g]); else { msView.group = g; if (S.view === "movesets") V.movesets(true); else go("movesets"); } };
  }
  const h1 = document.querySelector("#main h1");
  if (h1 && msView.group !== "all") h1.textContent = `Movesets: ${{ Melee: "Fists", Sword: "Swords", Fruit: "Fruits", Other: "Other" }[msView.group]}`;
};

// the item page: which moveset type it is (Fist / Sword / Fruit)
const baseMovesCard = window.itemMovesCard;
window.itemMovesCard = (d) => {
  const card = baseMovesCard(d);
  if (!card || !["moveset", "weapon", "fruit"].includes(d.kind)) return card;
  const sel = h("select", { onchange: (e) => { d.style = e.target.value; touch(); } }, [["Melee", "Fist (Melee)"], ["Sword", "Sword"], ["Fruit", "Fruit"], ["Other", "Other"]].map(([v, t]) => h("option", { value: v, selected: v === movesetGroup(d) }, t)));
  card.insertBefore(h("label", { style: { maxWidth: "260px", marginBottom: "8px" } }, "Moveset type (Movesets › Fists / Swords / Fruits)", sel), card.children[1] || null);
  return card;
};
// the main "Items" link shows every item again
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest('#nav a[href="#items"]');
  if (a && !a.style.paddingLeft) { S.itemKind = null; if (S.view === "items") setTimeout(render, 0); }
}, true);

// ============================================================================ Studio plugin card (Game quests page)
// Every plugin that checked in: version, place, state, last scan, last error; "Scan now"; skip folders.
async function studioCard() {
  let hl;
  try { hl = await api("GET", "/api/scan/health"); } catch { return null; }
  const place = (S.world.meta.places || [])[0];
  const ago = (t) => { if (!t) return "never"; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
  const rows = hl.plugins.length ? h("table", {}, h("tr", {}, h("th", {}, "Plugin"), h("th", {}, "Place"), h("th", {}, "State"), h("th", {}, "Last scan"), h("th", {}, "Last error")),
    hl.plugins.map((x) => h("tr", {}, h("td", {}, `${x.version || "?"}${x.online ? "" : " (offline)"}`), h("td", {}, x.place || "-"), h("td", {}, h("span", { class: `chip ${x.state === "ok" ? "jade" : x.state === "scanning" ? "gold" : x.online ? "red" : ""}` }, x.state || "-")), h("td", {}, x.lastScan ? `${ago(x.lastScan * 1000)}${x.scripts ? `, ${x.scripts} scripts` : ""}` : "never"), h("td", { class: "muted" }, x.error || ""))))
    : h("div", { class: "muted" }, "No Studio plugin has checked in since the app started. Open the place in Roblox Studio.");
  const skip = h("textarea", { rows: 4, class: "mono" });
  skip.value = (hl.skip || []).join("\n");
  const scanNow = (full) => api("POST", "/api/scan/request", { placeId: place ? place.placeId : "any", full }).then(() => toast(full ? "Asked Studio to scan everything" : "Asked Studio to scan what changed"));
  return h("div", { class: "card" },
    h("h3", {}, "Studio plugin"),
    rows,
    h("div", { class: "muted", style: { margin: "6px 0" } }, hl.stored ? "The last scan is kept on this PC, so restarting the app doesn't need a new one." : "No scan kept yet: the next scan sends everything."),
    S.role === "viewer" ? null : h("div", { class: "toolbar" }, h("button", { class: "gold", onclick: () => scanNow(false) }, "Scan now"), h("button", { onclick: () => scanNow(true) }, "Scan everything")),
    S.host ? h("details", { style: { marginTop: "8px" } }, h("summary", {}, "Folders the scan skips (backups, old copies)"),
      h("div", { class: "muted" }, "One per line. * means anything, ? one character. Matched against the script's path, like ServerStorage/AbilityServer_BACKUP."),
      skip,
      h("div", { class: "toolbar" }, h("button", { class: "small", onclick: async () => { await api("POST", "/api/scan/settings", { skip: skip.value.split("\n") }); toast("Saved: the next scan uses it"); } }, "Save"), h("button", { class: "small", onclick: () => { skip.value = (hl.defaultSkip || []).join("\n"); } }, "Back to the default"))) : null);
}
const baseScanView = V.scan;
V.scan = async (...args) => {
  await baseScanView(...args);
  const pg = document.querySelector("#main .page") || document.querySelector("#main");
  const card = await studioCard();
  if (card && pg) { const h1 = pg.querySelector("h1"); if (h1 && h1.nextSibling) pg.insertBefore(card, h1.nextSibling.nextSibling || null); else pg.prepend(card); }
};

// "Show in Studio" on characters the scan or the Studio map found in the place
const prevExtras7 = window.editorExtras;
window.editorExtras = (box, type, d) => {
  if (prevExtras7) prevExtras7(box, type, d);
  if (type === "npcs" && d.studioPath) {
    const place = (S.world.meta.places || [])[0];
    box.append(h("div", { class: "card" }, h("h3", {}, "In Studio"),
      h("div", { class: "muted" }, d.studioPath, d.studioPos ? ` (at ${d.studioPos.x}, ${d.studioPos.y}, ${d.studioPos.z})` : ""),
      h("div", { class: "toolbar" }, h("button", { class: "small", onclick: () => api("POST", "/api/roblox/show", { path: d.studioPath, placeId: place ? place.placeId : "any" }).then(() => toast("Showing it in Studio (the plugin picks it up)")) }, "Show in Studio"))));
  }
};

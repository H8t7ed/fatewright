// Fatewright app, part 5: the Home screen (pick a game, start a new one from a template, recently opened),
// Settings (look, you, start-up, Roblox Studio + plugin, data, shortcuts) and About / Privacy / Terms.
"use strict";

const HOME_VIEWS = ["home", "games", "gtemplates", "settings", "privacy", "terms", "licenses", "about-game"];
window.isHomeView = (v) => HOME_VIEWS.includes(v);

window.renderHomeNav = (nav) => {
  const item = (view, text, icon) => h("a", { class: S.view === view ? "on" : "", href: `#${view}` }, h("span", {}, h("span", { class: "nicon" }, icon), text));
  if (!S.host) { // someone who joined: only the shared game
    nav.append(h("div", { class: "group" }, S.world ? S.world.meta.name : "This game"),
      item("about-game", "About this game", "◆"), h("a", { href: "#dashboard" }, h("span", {}, h("span", { class: "nicon" }, "✎"), "Story")), h("a", { href: "#d-home" }, h("span", {}, h("span", { class: "nicon" }, "▦"), "Design")),
      h("div", { class: "group" }, "You"), item("settings", "Settings", "⚙"));
    return;
  }
  nav.append(
    item("home", "Home", "⌂"), item("games", "Games", "▦"), item("gtemplates", "Templates", "❐"), item("about-game", "About this game", "◆"),
    h("div", { class: "group" }, "Fatewright"),
    item("settings", "Settings", "⚙"), h("a", { href: "#help" }, h("span", {}, h("span", { class: "nicon" }, "?"), "Help")),
    h("div", { class: "group" }, "Open game"),
    h("a", { href: "#dashboard" }, h("span", {}, h("span", { class: "nicon" }, "◆"), S.world ? S.world.meta.name : "…")),
  );
};

// ---------------------------------------------------------------------------------------- covers

const COVER_COLORS = ["linear-gradient(135deg,#7a5a24,#2b1d0b)", "linear-gradient(135deg,#1d5f86,#0b1d33)", "linear-gradient(135deg,#5b3f8f,#1b1130)", "linear-gradient(135deg,#2f7a5c,#0c2a1f)",
  "linear-gradient(135deg,#8a2f2f,#2a0d0d)", "linear-gradient(135deg,#7f6a3a,#3a2b10)", "linear-gradient(135deg,#3b4a6b,#121826)", "linear-gradient(135deg,#9a4f7f,#2c1023)",
  "linear-gradient(135deg,#d8b46a,#6b4f1d)", "linear-gradient(135deg,#355f8a,#5b3f8f)", "linear-gradient(135deg,#1f1f1f,#3a3a3a)", "linear-gradient(135deg,#0f6b6b,#123044)"];
function coverStyle(p) {
  if (p.cover) return { backgroundImage: `url(/covers/${encodeURIComponent(p.id)}?code=${encodeURIComponent(S.me.code || "")}&v=${Math.round(p.changed)})`, backgroundSize: "cover", backgroundPosition: "center" };
  if (p.coverColor) return { background: p.coverColor };
  let n = 0; for (const c of p.id) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return { background: COVER_COLORS[n % COVER_COLORS.length] };
}

// Opening another game while people are in the shared one: ask, then they're let go (and must be let into
// the next game again: approvals are per game).
async function switchGame(id) {
  try { await api("POST", "/api/projects/open", { id }); return true; }
  catch (e) {
    if (!/people are in this game/.test(e.message)) { toast(e.message); return false; }
    const g = await api("GET", "/api/guests").catch(() => ({ online: [] }));
    const names = (g.online || []).filter((x) => x.role !== "host").map((x) => x.name);
    if (!confirm(`${names.join(", ") || "Someone"} ${names.length === 1 ? "is" : "are"} in ${S.world.meta.name} right now. Open the other game anyway? They'll be sent out, and you'd have to let them into the other game.`)) return false;
    await api("POST", "/api/projects/open", { id, force: true });
    return true;
  }
}
window.fwSwitchGame = switchGame;

async function openGame(p, view = "dashboard") {
  if (p.id !== (S.projectId || "")) {
    if (!S.host) return toast("Only the host can switch games");
    if (!(await switchGame(p.id))) return;
    S.sel = null; S.draft = null; S.dirty = false; S.undoStack = []; S.redoStack = [];
    await loadWorld();
    if (window.addPlaceFilter) window.addPlaceFilter();
  }
  go(view);
}

function gameCard(p, { big = false } = {}) {
  const menu = h("button", { class: "gc-menu", title: "More", onclick: (e) => { e.stopPropagation(); gameMenu(p, e.currentTarget); } }, "⋯");
  return h("div", { class: `gcard ${big ? "big" : ""} ${p.id === S.projectId ? "current" : ""}`, onclick: () => openGame(p) },
    h("div", { class: "gc-cover", style: coverStyle(p) }, p.id === S.projectId ? h("span", { class: "gc-badge" }, "open") : null, S.host ? menu : null),
    h("div", { class: "gc-body" }, h("div", { class: "gc-title" }, p.name),
      h("div", { class: "gc-sub" }, [p.places.length ? `${p.places.length} place${p.places.length > 1 ? "s" : ""}` : null, `${p.quests} quests`, p.cards ? `${p.cards} cards` : null, p.moves ? `${p.moves} moves` : null].filter(Boolean).join(" · "))));
}

function gameMenu(p, anchor) {
  document.querySelectorAll(".popmenu").forEach((x) => x.remove());
  const r = anchor.getBoundingClientRect();
  const close = () => box.remove();
  const it = (text, fn, cls = "") => h("button", { class: cls, onclick: async (e) => { e.stopPropagation(); close(); await fn(); } }, text);
  const box = h("div", { class: "popmenu", style: { left: `${Math.min(r.left, innerWidth - 230)}px`, top: `${r.bottom + 4}px` } },
    it("Open", () => openGame(p)),
    it("Open its Design tab", () => openGame(p, "d-home")),
    it("Rename", async () => { const name = prompt("Game name", p.name); if (name) { await api("POST", "/api/projects/rename", { id: p.id, name }); if (p.id === S.projectId) await loadWorld(); render(); } }),
    it("Change cover…", () => coverPicker(p)),
    it("New test place in Studio", () => newTestPlace(p)),
    it("Duplicate", async () => { const name = prompt("Name for the copy", `${p.name} copy`); if (name) { await api("POST", "/api/projects", { name, from: p.id, open: false }); render(); } }),
    it(p.archived ? "Unarchive" : "Archive", async () => { if (p.id === S.projectId) return toast("Open another game first"); await api("POST", "/api/projects/archive", { id: p.id, archived: !p.archived }); render(); }),
    it("Delete…", async () => {
      if (p.id === S.projectId) return toast("Open another game first");
      if (prompt(`Delete "${p.name}"? It's moved to the data/deleted folder (not erased). Type the name to confirm.`) !== p.name) return;
      const r2 = await api("POST", "/api/projects/delete", { id: p.id }); toast("Moved to the deleted folder"); console.log(r2.keptIn); render();
    }, "danger"));
  document.body.append(box);
  setTimeout(() => document.addEventListener("click", close, { once: true }), 0);
}

function coverPicker(p) {
  const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 15e6) return toast("Pick an image under 15 MB");
    const dataUrl = await new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(rd.result); rd.readAsDataURL(f); });
    await api("POST", "/api/projects/cover", { id: p.id, dataUrl });
    document.querySelector(".modal-back") && document.querySelector(".modal-back").remove(); toast("Cover changed"); render();
  } });
  const swatches = h("div", { class: "swatches" }, ...COVER_COLORS.map((c) => h("button", { class: "swatch", style: { background: c }, onclick: async () => {
    await api("POST", "/api/projects/cover", { id: p.id, color: c }); document.querySelector(".modal-back") && document.querySelector(".modal-back").remove(); render();
  } })));
  modal(`Cover for ${p.name}`, [h("label", {}, "A picture (your game's thumbnail works well)", file), h("label", {}, "Or a colour"), swatches], null);
}

async function newTestPlace(p) {
  const name = prompt("Name for the test place (Studio shows it as the place name)", `${p.name} test`);
  if (!name) return;
  try { const r = await api("POST", "/api/projects/testplace", { id: p.id, name }); toast(r.message); render(); } catch (e) { toast(e.message); }
}
window.fwNewTestPlace = newTestPlace;

// ---------------------------------------------------------------------------------------- home

async function homeData() {
  const [projects, templates] = await Promise.all([api("GET", "/api/projects"), api("GET", "/api/projects/templates")]);
  S.projectId = projects.current;
  return { list: projects.list, templates };
}

V.home = async () => {
  const main = $("#main");
  main.innerHTML = "";
  if (!S.host) return V["about-game"](); // people who joined: just the shared game
  const { list, templates } = await homeData();
  const live = list.filter((p) => !p.archived);
  const recent = live.filter((p) => p.lastOpened).sort((a, b) => b.lastOpened - a.lastOpened).slice(0, 4);
  main.append(h("div", { class: "home" },
    h("div", { class: "home-head" }, h("div", {}, h("h1", {}, "Welcome back"), h("div", { class: "muted" }, "Pick a game to work on, or start a new one.")),
      h("div", { class: "spacer" }), S.host ? h("button", { class: "gold", onclick: () => newGame(templates) }, "+ New game") : null),
    h("div", { class: "section" }, h("h2", {}, h("span", { class: "sicon" }, "◷"), "Recently opened"),
      h("div", { class: "ggrid" }, ...(recent.length ? recent : live.slice(0, 4)).map((p) => gameCard(p)))),
    h("div", { class: "section" }, h("div", { class: "section-head" }, h("h2", {}, "YOUR GAMES"), h("div", { class: "spacer" }),
        S.host ? h("button", { class: "ghost", onclick: () => go("settings") }, "⚙ Settings") : null),
      h("div", { class: "ggrid" }, ...live.sort((a, b) => a.name.localeCompare(b.name)).map((p) => gameCard(p)),
        S.host ? h("div", { class: "gcard new", onclick: () => newGame(templates) }, h("div", {}, "Create new game"), h("div", { class: "muted small" }, "from a template or empty")) : null)),
    h("div", { class: "section" }, h("h2", {}, h("span", { class: "sicon" }, "❐"), "Start from a template"),
      h("div", { class: "ggrid" }, ...templates.map((t) => h("div", { class: "gcard tpl", onclick: () => S.host && newGame(templates, t.id) },
        h("div", { class: "gc-cover", style: { background: t.cover } }, h("span", { class: "gc-tag" }, "Template")),
        h("div", { class: "gc-body" }, h("div", { class: "gc-title" }, t.name), h("div", { class: "gc-sub" }, t.tip)))))),
    list.some((p) => p.archived) ? h("details", { class: "section" }, h("summary", {}, `Archived games (${list.filter((p) => p.archived).length})`), h("div", { class: "ggrid" }, ...list.filter((p) => p.archived).map((p) => gameCard(p)))) : null));
};
V.games = V.home;

V.gtemplates = async () => {
  const main = $("#main");
  main.innerHTML = "";
  const { templates } = await homeData();
  main.append(h("div", { class: "home" }, h("h1", {}, "Game templates"), h("div", { class: "muted" }, "Every new game starts from one of these. You can change everything afterwards."),
    h("div", { class: "ggrid", style: { marginTop: "16px" } }, ...templates.map((t) => h("div", { class: "gcard tpl big", onclick: () => S.host && newGame(templates, t.id) },
      h("div", { class: "gc-cover", style: { background: t.cover } }), h("div", { class: "gc-body" }, h("div", { class: "gc-title" }, t.name), h("div", { class: "gc-sub" }, t.tip)))))));
};

function newGame(templates, pick) {
  const name = h("input", { placeholder: "Game name, e.g. Sailor Piece" });
  let chosen = pick || templates[0].id;
  let color = COVER_COLORS[Math.floor(Math.random() * COVER_COLORS.length)];
  const grid = h("div", { class: "ggrid small" });
  const paint = () => { grid.innerHTML = ""; grid.append(...templates.map((t) => h("div", { class: `gcard tpl ${t.id === chosen ? "picked" : ""}`, onclick: () => { chosen = t.id; paint(); } },
    h("div", { class: "gc-cover", style: { background: t.cover } }), h("div", { class: "gc-body" }, h("div", { class: "gc-title" }, t.name), h("div", { class: "gc-sub" }, t.tip))))); };
  paint();
  const sw = h("div", { class: "swatches" }, ...COVER_COLORS.map((c) => h("button", { class: `swatch ${c === color ? "on" : ""}`, style: { background: c }, onclick: (e) => { color = c; sw.querySelectorAll(".swatch").forEach((x) => x.classList.remove("on")); e.currentTarget.classList.add("on"); } })));
  const testPlace = h("input", { type: "checkbox" });
  modal("New game", [h("label", {}, "Name", name), h("label", {}, "Start from"), grid, h("label", {}, "Cover colour (a picture can be added later)"), sw,
    h("label", { class: "checkline" }, testPlace, "Also open a new test place in Roblox Studio for it")], async () => {
    if (!name.value.trim()) return toast("Give the game a name");
    const r = await api("POST", "/api/projects", { name: name.value.trim(), template: chosen });
    await api("POST", "/api/projects/cover", { id: r.id, color });
    S.projectId = r.id;
    await loadWorld(); if (window.addPlaceFilter) window.addPlaceFilter();
    if (testPlace.checked) { const t = await api("POST", "/api/projects/testplace", { id: r.id, name: `${name.value.trim()} test` }); toast(t.message); }
    go(chosen === "design" ? "d-home" : "dashboard");
  }, "Create");
  setTimeout(() => name.focus(), 50);
}

// ---------------------------------------------------------------------------------------- look (personal)

const LOOK_DEFAULTS = { theme: "auto", accent: "#d8b46a", bg: "none", bgImage: "", bgDim: 0.6, bgBlur: 0, font: 14, density: "comfortable", motion: true, glass: true, contrast: false, colourSafe: true, focusRings: false };
const look = () => ({ ...LOOK_DEFAULTS, ...JSON.parse(localStorage.getItem("fw-look") || "{}") });
const saveLook = (l) => { try { localStorage.setItem("fw-look", JSON.stringify(l)); } catch { toast("That picture is too big to keep: pick a smaller one"); } applyLook(); };
const BG_PRESETS = {
  none: "", dusk: "radial-gradient(ellipse at top, #3a2a14 0%, #07090c 60%)", ocean: "radial-gradient(ellipse at top, #0e3550 0%, #07090c 65%)",
  jade: "radial-gradient(ellipse at top, #123a2c 0%, #07090c 65%)", violet: "radial-gradient(ellipse at top, #2c1d4f 0%, #07090c 65%)", ember: "radial-gradient(ellipse at bottom, #4a1a10 0%, #07090c 60%)",
};
function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => Math.max(0, Math.min(255, Math.round(f > 0 ? x + (255 - x) * f : x * (1 + f))))); return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`; }
function applyLook() {
  const l = look(), root = document.documentElement, body = document.body;
  root.style.setProperty("--gold", l.accent); root.style.setProperty("--bright", shade(l.accent, 0.3)); root.style.setProperty("--golddark", shade(l.accent, -0.3));
  // phones read text at arm's length: at least 16 px there (Apple's phone default is 17 pt)
  const narrow = window.matchMedia && matchMedia("(max-width: 820px)").matches;
  const size = narrow ? Math.max(16, l.font) : l.font;
  root.style.fontSize = `${size}px`; body.style.fontSize = `${size}px`;
  if (!window._fwWidthWatch && window.matchMedia) { window._fwWidthWatch = true; matchMedia("(max-width: 820px)").addEventListener("change", () => applyLook()); }
  const sysLight = window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches;
  body.classList.toggle("light", l.theme === "light" || (l.theme === "auto" && sysLight)); body.classList.toggle("midnight", l.theme === "midnight");
  if (!window._fwSchemeWatch && window.matchMedia) { window._fwSchemeWatch = true; matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => applyLook()); }
  body.classList.toggle("compact", l.density === "dense" || !!l.compact); body.classList.toggle("spacious", l.density === "spacious"); body.classList.toggle("no-motion", !l.motion);
  body.classList.toggle("contrast", !!l.contrast); body.classList.toggle("colour-safe", !!l.colourSafe); body.classList.toggle("focus-rings", !!l.focusRings);
  const image = l.bg === "image" && l.bgImage ? `url(${l.bgImage})` : BG_PRESETS[l.bg] || "";
  body.classList.toggle("has-bg", !!image); body.classList.toggle("glass", !!image && l.glass);
  let layer = $("#bg-layer");
  if (!layer) { layer = h("div", { id: "bg-layer" }); document.body.prepend(layer); }
  layer.style.backgroundImage = image ? `linear-gradient(rgba(7,9,12,${l.bg === "image" ? l.bgDim : 0}), rgba(7,9,12,${l.bg === "image" ? l.bgDim : 0})), ${image}` : "none";
  layer.style.filter = l.bg === "image" && l.bgBlur ? `blur(${l.bgBlur}px)` : "none";
}
applyLook();

// ---------------------------------------------------------------------------------------- settings

V.settings = async () => {
  const main = $("#main");
  main.innerHTML = "";
  const l = look();
  let app = {}, st = {}, ppl = null;
  try { [app, st] = await Promise.all([api("GET", "/api/app"), S.host ? api("GET", "/api/settings") : Promise.resolve({})]); } catch { /* guest */ }
  if (S.host) { try { ppl = await api("GET", "/api/guests"); } catch { /* */ } }
  const meta = S.world.meta, cfg = meta.config || {}, locks = meta.locks || {};
  const setL = (k, v) => { const n = look(); n[k] = v; saveLook(n); };
  const seg = (cur, opts, fn, disabled) => h("div", { class: `seg ${disabled ? "dis" : ""}` }, ...opts.map(([v, t]) => h("button", { class: cur === v ? "on" : "", disabled, onclick: () => fn(v) }, t)));
  const segL = (k, opts) => seg(l[k], opts, (v) => { setL(k, v); V.settings(); });
  const toggle = (on, fn, text, disabled) => h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: on, disabled, onchange: (e) => fn(e.target.checked) }), text);
  const setS = async (k, v) => { st = await api("PUT", "/api/settings", { [k]: v }); toast("Saved"); };
  const setCfg = async (body) => { try { await api("POST", "/api/project/config", body); await loadWorld(); toast("Saved"); } catch (e) { toast(e.message); } V.settings(); };
  const lockBadge = (k) => (locks[k] ? h("span", { class: "chip gold", title: "The host locked this: only they can change it" }, "🔒 locked by host") : null);
  const canGame = S.host || (S.role !== "viewer" && !locks.gameSettings);
  const scope = (t) => h("span", { class: "scope" }, t);
  const sec = (id, title, sc, ...kids) => h("div", { class: "card setting", id: `set-${id}` }, h("h3", {}, title, " ", scope(sc)), ...kids);
  const row = (label, ...kids) => h("div", { class: "srow" }, h("div", { class: "slabel" }, label), h("div", { class: "sctl" }, ...kids));
  const accents = ["#d8b46a", "#6fbfa0", "#6fa8d6", "#b59cff", "#e07a5f", "#f2c14e", "#d98bb0", "#9aa5b1"];
  const bgFile = h("input", { type: "file", accept: "image/*", onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const url = await shrinkImage(f, 1920);
    const n = look(); n.bg = "image"; n.bgImage = url; saveLook(n); V.settings();
  } });
  const pl = app.plugin || {};
  const index = [["look", "Look & comfort"], ["access", "Accessibility"], ["you", "You"], ["game", "This game"], ["collab", "People & sharing"], ["studio", "Roblox Studio"], ["data", "Data & safety"], ["ai", "AI"], ["about", "About"]];
  main.append(h("div", { class: "settings-wrap" },
    h("nav", { class: "settings-index" }, ...index.map(([id, t]) => h("a", { onclick: () => document.getElementById(`set-${id}`).scrollIntoView({ behavior: "smooth" }) }, t))),
    h("div", { class: "page" }, h("h1", {}, "Settings"),
    h("div", { class: "muted" }, "“Just you” settings stay on this computer. “This game” settings belong to the open game and everyone in it. “This app” settings are the host's."),
    sec("look", "Look & comfort", "just you",
      row("Theme", segL("theme", [["auto", "Auto"], ["dark", "Dark"], ["midnight", "Midnight"], ["light", "Light"]])),
      row("Accent colour", h("div", { class: "swatches" }, ...accents.map((c) => h("button", { class: `swatch round ${l.accent === c ? "on" : ""}`, style: { background: c }, onclick: () => { setL("accent", c); V.settings(); } })),
        h("input", { type: "color", value: l.accent, onchange: (e) => { setL("accent", e.target.value); V.settings(); } }))),
      row("Background", h("div", { class: "swatches" }, ...Object.entries(BG_PRESETS).map(([k, v]) => h("button", { class: `swatch wide ${l.bg === k ? "on" : ""}`, title: k, style: { background: v || "var(--ink)" }, onclick: () => { setL("bg", k); V.settings(); } }, k === "none" ? "none" : "")),
        h("label", { class: "btnlike" }, "Your picture…", bgFile))),
      l.bg === "image" ? row("Picture", h("label", { class: "inline" }, "darken ", h("input", { type: "range", min: 0, max: 0.9, step: 0.05, value: l.bgDim, oninput: (e) => setL("bgDim", Number(e.target.value)) })),
        h("label", { class: "inline" }, " blur ", h("input", { type: "range", min: 0, max: 20, step: 1, value: l.bgBlur, oninput: (e) => setL("bgBlur", Number(e.target.value)) })),
        toggle(l.glass, (v) => setL("glass", v), "see-through panels")) : null,
      row("Text size", h("input", { type: "range", min: 12, max: 18, step: 1, value: l.font, oninput: (e) => setL("font", Number(e.target.value)) }), h("span", { class: "muted" }, ` ${l.font}px`)),
      row("Density", segL("density", [["spacious", "Spacious"], ["comfortable", "Comfortable"], ["dense", "Dense"]])),
      row("Motion", toggle(l.motion, (v) => setL("motion", v), "animations")),
      row("", h("button", { class: "ghost", onclick: () => { localStorage.removeItem("fw-look"); applyLook(); V.settings(); } }, "Reset the look"))),
    sec("access", "Accessibility", "just you",
      row("High contrast", toggle(l.contrast, (v) => setL("contrast", v), "stronger text, borders and focus outlines")),
      row("Colour-safe markers", toggle(l.colourSafe, (v) => setL("colourSafe", v), "▲ ▼ ✓ ✕ next to colours, so nothing relies on red / green alone")),
      row("Keyboard", toggle(l.focusRings, (v) => setL("focusRings", v), "always show where the keyboard focus is (Tab moves through everything)"))),
    sec("you", "You", "just you",
      row("Name others see", h("input", { value: S.me.name, onchange: (e) => { S.me.name = e.target.value.trim().slice(0, 24) || S.me.name; localStorage.setItem("kl-name", S.me.name); if (window.sendPresence) sendPresence(); toast("Saved"); } })),
      row("Your colour", h("input", { type: "color", value: S.me.color, onchange: (e) => { S.me.color = e.target.value; localStorage.setItem("kl-color", S.me.color); toast("Saved: rejoin to show it to others"); } })),
      row("Others can see", toggle(localStorage.getItem("fw-share-editing") !== "0", (v) => { localStorage.setItem("fw-share-editing", v ? "1" : "0"); sendPresence(); }, "what I'm editing right now (otherwise just that I'm online)")),
      row("Before deleting", toggle(localStorage.getItem("fw-confirm-delete") !== "0", (v) => localStorage.setItem("fw-confirm-delete", v ? "1" : "0"), "ask me first (cards, games, entries)")),
      row("Saving", h("span", { class: "muted" }, "Always on: every change saves within a second, and Ctrl+Z / History can undo it.")),
      S.host ? row("When the app opens", seg(st.startScreen, [["home", "Show Home"], ["last", "Open the last game"]], async (v) => { await setS("startScreen", v); V.settings(); })) : null,
      row("Tour", h("button", { class: "ghost", onclick: () => { localStorage.removeItem("kl-tour"); location.reload(); } }, "Show the first-run tour again"))),
    sec("game", `This game: ${meta.name}`, S.host ? "this game · you can lock it" : "this game",
      !canGame ? h("div", { class: "warnbox" }, "The host locked this game's settings. Ask them to change these.") : null,
      row("Plugin scans", lockBadge("gameSettings"), seg(cfg.scanMode || "watch", [["watch", "Whenever a script changes"], ["open", "Once when the place opens"], ["manual", "Only when I press Scan"]], (v) => setCfg({ scanMode: v }), !canGame)),
      row("New quests found", h("span", { class: "muted" }, meta.scan && meta.scan.autoAdd ? "added by themselves" : "wait in Game quests until someone adds them"), h("button", { class: "ghost", onclick: () => go("scan") }, "Change")),
      row("Read-only game", S.host ? toggle(!!(meta.config && meta.config.readOnly), async (v) => { await api("POST", "/api/project/config", { readOnly: v }); await loadWorld(); V.settings(); }, "Never put the story (ReplicatedStorage.Fatewright) into this game. The plugin only reads it, and Auto-sync stays off.") : h("span", { class: "muted" }, meta.config && meta.config.readOnly ? "on (host)" : "off (host)")),
      row("Changing the game's code", S.host ? toggle(!!meta.allowCodeEdits, async (v) => { await api("POST", "/api/design/allow", { allow: v }); await loadWorld(); V.settings(); }, "Rebalance may put approved numbers into this game (always with a preview and undo)") : h("span", { class: "muted" }, meta.allowCodeEdits ? "allowed (host)" : "off (host)")),
      row("Rebalance approvals", S.host ? toggle(!!cfg.hostApprovesPasses, (v) => setCfg({ hostApprovesPasses: v }), "only the host can approve rebalance passes") : h("span", { class: "muted" }, cfg.hostApprovesPasses ? "only the host approves" : "editors can approve")),
      row("AI and this game", toggle(cfg.aiCode !== false, (v) => setCfg({ aiCode: v }), "the AI may read the game's scripts (Game quests → Let the AI read them)", !canGame),
        seg(cfg.aiScope || "full", [["full", "AI sees the whole story"], ["names", "AI sees only names"]], (v) => setCfg({ aiScope: v }), !canGame)),
      S.host ? row("Locks", h("div", { class: "locks" }, ...[["gameSettings", "This game's settings (above, places, name)"], ["templates", "Card templates"], ["board", "Board columns"], ["mappings", "How the game's quests are read"]].map(([k, t]) =>
        toggle(!!locks[k], async (v) => { await api("POST", "/api/project/locks", { [k]: v }); await loadWorld(); V.settings(); }, `🔒 ${t}`))),
        h("div", { class: "muted" }, "Locked things can only be changed by you; the app refuses changes from anyone else, even a modified page.")) : null),
    sec("collab", "People & sharing", "this app (host)",
      S.host ? row("Joining", toggle(st.joinApproval, async (v) => { await setS("joinApproval", v); V.settings(); }, "people with a code wait until I let them in (recommended)")) : null,
      S.host && ppl ? row("People", h("div", { class: "people" },
        ...ppl.pending.map((g) => personRow(g, true)),
        ...ppl.people.map((g) => personRow(g, false)),
        !ppl.pending.length && !ppl.people.length ? h("span", { class: "muted" }, "Nobody has joined yet.") : null)) : null,
      S.host ? row("Network", seg(st.networkMode || "both", [["both", "Wi-Fi + online link"], ["online", "Online link only (hide this PC)"]], async (v) => {
        await setS("networkMode", v);
        if (confirm("Restart Fatewright now so this takes effect? (About 3 seconds.)")) { await api("POST", "/api/app/restart", {}); window.fwWaitForVersion(app.version); }
      }), h("div", { class: "muted", style: { width: "100%" } }, "Online link only: your PC doesn't answer anyone on the network directly. People (and your phone) come in through the masked online link, which hides your address and takes floods for you.")) : null,
      row("Invite", h("button", { class: "ghost", onclick: () => (window.openShare2 || openShare)() }, "Share / invite a friend")),
      row("Your PC's folders", h("span", { class: "muted" }, "Never shown to people who join: they don't see where your games or files are on this PC."))),
    S.host ? sec("studio", "Roblox Studio", "this app (host)",
      row("Plugin", h("span", { class: `chip ${pl.installed && pl.upToDate ? "jade" : pl.installed ? "gold" : "red"}` }, pl.installed ? (pl.upToDate ? `installed, up to date (${pl.bundled})` : "installed, an update is ready") : "not installed"),
        h("button", { class: "gold", onclick: async () => { const r = await api("POST", "/api/plugin/install", {}); toast(r.message); V.settings(); } }, pl.installed && pl.upToDate ? "Reinstall" : "Install / update now")),
      row("Install on start", seg(st.pluginInstall, [["always", "Always"], ["ask", "Ask me"], ["never", "Never"]], async (v) => { await setS("pluginInstall", v); V.settings(); })),
      row("Last connected", h("span", { class: "muted" }, pl.seen ? `${ago(pl.seen.at)} · plugin ${pl.seen.version}${pl.seen.name ? ` · ${pl.seen.name}` : ""}${pl.seen.version !== pl.bundled ? " (restart Studio to load the new one)" : ""}` : "not yet (open a place in Studio)")),
      row("What it can do", h("div", { class: "muted" },
        h("div", {}, "Reads: scripts that mention quests, combat or stats, and folders named like quests. It never runs them."),
        h("div", {}, "Changes: only ReplicatedStorage.Fatewright when you press Sync (or turn on Auto-sync), and, only if you allow it for a game, the approved rebalance numbers (one Ctrl+Z step)."),
        h("div", {}, "Talks to: only this app on this PC (localhost)."))),
      row("Roblox Studio", h("span", { class: "muted mono" }, app.studio || "not found"), h("input", { placeholder: "custom path to RobloxStudioBeta.exe (empty = find it)", value: st.studioPath || "", onchange: (e) => setS("studioPath", e.target.value.trim()) })),
      row("Test places", h("button", { onclick: () => newTestPlace({ id: S.projectId, name: meta.name }) }, `+ New test place for ${meta.name}`))) : null,
    S.host ? sec("data", "Data & safety", "this app (host)",
      row("Where it's saved", h("span", { class: "muted mono" }, app.dataDir || ""), h("button", { class: "ghost", onclick: () => api("POST", "/api/open-data-folder", {}) }, "Open the folder")),
      row("Copies per save", h("input", { type: "number", min: 5, max: 500, value: st.backupsKept, style: { width: "80px" }, onchange: (e) => setS("backupsKept", Number(e.target.value)) }), h("span", { class: "muted" }, "copies kept per game, inside its folder")),
      row("Extra backups", h("input", { placeholder: "a folder, e.g. on another drive or a USB stick", value: st.backupFolder || "", onchange: (e) => setS("backupFolder", e.target.value.trim()) }),
        seg(st.backupEvery, [["off", "Off"], ["1h", "Every hour"], ["6h", "Every 6 hours"], ["24h", "Daily"]], async (v) => { await setS("backupEvery", v); V.settings(); }),
        h("label", { class: "inline" }, "keep ", h("input", { type: "number", min: 1, max: 100, value: st.backupCopies, style: { width: "64px" }, onchange: (e) => setS("backupCopies", Number(e.target.value)) })),
        h("button", { onclick: async () => { const r = await api("POST", "/api/backup/now", {}); toast(r.ok ? `Backed up to ${r.to}` : r.error); } }, "Back up now")),
      row("Before changing a game", h("span", { class: "muted" }, "Always: a copy of each file is kept before Rebalance changes it (Studio: one Ctrl+Z step), and Undo in the game puts the old numbers back.")),
      row("Export", h("a", { class: "btnlike", href: `/api/export/json?code=${encodeURIComponent(S.me.code || "")}`, download: "fatewright-game.json" }, "Export this game (Fatewright file)"), h("button", { class: "ghost", onclick: () => go("export") }, "Other exports"))) : null,
    sec("ai", "AI", "this app (host)",
      row("Provider", h("button", { class: "ghost", onclick: () => go("ai") }, "Choose an AI")),
      row("Keys", h("span", { class: "muted" }, "Your API key stays on the host's PC. People who join can use the AI but never see the key.")),
      row("Per game", h("span", { class: "muted" }, "What the AI may see is set under This game."))),
    sec("about", "About", "",
      row("Version", h("span", {}, `Fatewright ${app.version || ""}`), h("span", { class: "muted" }, ` · Node ${app.node || ""}`)),
      S.host ? updatesRow(st, setS) : null,
      row("Shortcuts", h("span", { class: "muted" }, h("span", { class: "kbd" }, "Ctrl+K"), " jump anywhere  ", h("span", { class: "kbd" }, "Ctrl+Z"), " / ", h("span", { class: "kbd" }, "Ctrl+Y"), " undo / redo  ", h("span", { class: "kbd" }, "Ctrl+S"), " save now")),
      row("Legal", h("a", { href: "#privacy" }, "Privacy policy"), " · ", h("a", { href: "#terms" }, "Terms of use"), " · ", h("a", { href: "#licenses" }, "Licenses"))))));
};

function updatesRow(st, setS) {
  const box = h("div", { class: "sctl" });
  const paint = async (u) => {
    u = u || await api("GET", "/api/update");
    box.innerHTML = "";
    box.append(
      h("input", { placeholder: "GitHub repo, e.g. yourname/fatewright", value: st.updateRepo || "", style: { maxWidth: "280px" }, onchange: async (e) => { st = await api("PUT", "/api/settings", { updateRepo: e.target.value.trim() }); toast("Saved"); } }),
      h("button", { onclick: async () => { box.querySelector("button").disabled = true; paint(await api("POST", "/api/update/check", {})); } }, "Check now"),
      h("label", { class: "checkline" }, h("input", { type: "checkbox", checked: st.updateCheck, onchange: (e) => setS("updateCheck", e.target.checked) }), "check by itself"),
      h("div", { class: "muted", style: { width: "100%" } }, u.error ? u.error : u.available ? `Fatewright ${u.latest} is ready (you have ${u.current}).` : u.checked ? `Up to date (${u.current}), checked ${ago(u.checked)}.` : "Not checked yet."),
      u.available ? h("button", { class: "gold", onclick: () => installUpdate(u) }, `Install ${u.latest} and restart`) : null,
      u.available && u.notes ? h("pre", { class: "code", style: { width: "100%", whiteSpace: "pre-wrap" } }, u.notes) : null);
  };
  paint();
  return h("div", { class: "srow" }, h("div", { class: "slabel" }, "Updates"), box);
}
async function installUpdate(u) {
  if (!u.ready && !confirm(`Download Fatewright ${u.latest}? You can restart later to install it.`)) return;
  toast("Downloading the update…");
  const r = await api("POST", "/api/update/install", {});
  if (r.cancelled) return;
  if (!r.ok) return toast(r.error || "The update failed");
  if (r.restarting) waitForVersion(r.to || u.latest);
  else if (r.downloading) toast("The update is downloading. You can keep working and restart when it is ready.");
}
function waitForVersion(v) {
  const cover = h("div", { class: "modal-back" }, h("div", { class: "modal" }, h("h2", {}, "Updating…"), h("div", { class: "muted" }, `Restarting Fatewright ${v}. This page reloads by itself.`)));
  document.body.append(cover);
  const tick = async () => { try { const a = await (await fetch("/api/app", { headers: helloHeaders() })).json(); if (a.version === v) return location.reload(); } catch { /* still restarting */ } setTimeout(tick, 1000); };
  setTimeout(tick, 1500);
}
window.fwWaitForVersion = waitForVersion;

function personRow(g, waiting) {
  const set = async (role) => { await api("POST", "/api/guests/decide", { token: g.token, role }); V.settings(); };
  return h("div", { class: "person" }, h("b", {}, g.name || "Someone"), g.account ? h("span", { class: "chip" }, `account: ${g.account}`) : null, " ",
    h("span", { class: `chip ${waiting ? "gold" : g.role === "denied" ? "red" : "jade"}` }, waiting ? "waiting to join" : ({ editor: "can edit", suggester: "look + suggest", viewer: "look only", denied: "removed" }[g.role] || g.role)),
    g.last ? h("span", { class: "muted small" }, ` last seen ${ago(g.last)}`) : null, " ",
    h("button", { class: `small ${g.role === "editor" ? "gold" : ""}`, onclick: () => set("editor") }, "Can edit"), h("button", { class: `small ${g.role === "suggester" ? "gold" : ""}`, onclick: () => set("suggester") }, "Look + suggest"), h("button", { class: `small ${g.role === "viewer" ? "gold" : ""}`, onclick: () => set("viewer") }, "Look only"),
    h("button", { class: "small danger", onclick: () => set("denied") }, waiting ? "Don't let in" : "Remove"),
    !waiting ? h("button", { class: "small ghost", onclick: () => set("forget"), title: "They'll have to ask again next time" }, "Forget") : null);
}

// Someone with a code is waiting: ask the host (stays until answered)
window.fwKnock = (k) => {
  const box = h("div", { class: "knock" }, h("div", {}, h("b", {}, k.name || "Someone"), ` wants to join ${S.world ? S.world.meta.name : ""} (${k.codeRole} code)`),
    h("div", { class: "toolbar" },
      k.codeRole === "editor" ? h("button", { class: "gold small", onclick: async () => { await api("POST", "/api/guests/decide", { token: k.token, role: "editor" }); box.remove(); toast(`${k.name} can edit`); } }, "Let in to edit") : null,
      h("button", { class: "small", onclick: async () => { await api("POST", "/api/guests/decide", { token: k.token, role: "viewer" }); box.remove(); toast(`${k.name} can look`); } }, "Let in to look only"),
      h("button", { class: "small danger", onclick: async () => { await api("POST", "/api/guests/decide", { token: k.token, role: "denied" }); box.remove(); } }, "Don't let in")));
  let stack = $("#knocks");
  if (!stack) { stack = h("div", { id: "knocks" }); document.body.append(stack); }
  stack.append(box);
};

function shrinkImage(file, max) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.src = URL.createObjectURL(file);
  });
}

// ---------------------------------------------------------------------------------------- legal

const LEGAL_DATE = "26 December 2026";
const legal = (title, ...parts) => () => { $("#main").innerHTML = ""; $("#main").append(page(h("h1", {}, title), h("div", { class: "muted" }, `Last updated ${LEGAL_DATE}. Draft: have it checked before you publish Fatewright to others.`), ...parts)); };
const P2 = (t) => h("p", {}, t);
const H3 = (t) => h("h3", {}, t);
V.privacy = legal("Privacy policy",
  H3("The short version"), P2("Fatewright runs on your own computer. It has no ads, analytics or central account service. Optional collaboration accounts are saved only on the host PC and let an already-approved teammate sign in on another device. Your games and account records stay in the app's data folder."),
  H3("What is stored, and where"), P2("Everything you make (games, quests, cards, settings, change history and backups) is stored in the app's \"data\" folder on the computer running it. Your look settings (theme, background) are stored in your browser on your own computer. Nothing is stored on our servers: there are none."),
  H3("What leaves your computer, and only when you choose it"),
  h("ul", {},
    h("li", {}, "Friends you invite: when you share your session code or press \"Invite a friend online\", the people you give the link to can see and (with the edit code) change the open game. \"Invite a friend online\" uses Cloudflare's free tunnel service; traffic passes through Cloudflare (see Cloudflare's privacy policy)."),
    h("li", {}, "The AI helper: if you choose an AI provider, the parts of your game you ask about (and, for \"Let the AI read them\", script text) are sent to that provider under its own privacy policy. With Ollama or LM Studio, nothing leaves your computer. Your API key stays in data/ai.json on the host's PC."),
    h("li", {}, "Roblox Studio: the plugin talks only to the Fatewright app on your computer (localhost). Playtest results stay on your computer."),
    h("li", {}, "The first time you invite a friend online, the app downloads the cloudflared tool from GitHub.")),
  H3("Children"), P2("Fatewright is a tool for game developers and isn't directed at children under 13. It collects no personal information from anyone."),
  H3("Deleting your data"), P2("Removing a person in People and teams revokes their access to this game. To remove all local guest accounts and projects, delete the app's \"data\" folder. A deleted game is first moved to data/deleted, which you can empty yourself. Settings → Data → Open the folder shows where it is."),
  H3("Changes and contact"), P2("If this policy changes, the new version comes with the app update. Questions: contact the developer through the place you downloaded Fatewright from."));
V.terms = legal("Terms of use",
  H3("Using Fatewright"), P2("Fatewright is provided free of charge, as is, without warranty of any kind. You use it at your own risk. Keep backups of your games and your game projects."),
  H3("Your work is yours"), P2("Everything you create with Fatewright (your games, stories, quests, cards and numbers) belongs to you. Fatewright claims no rights over it."),
  H3("Changing your game's code"), P2("Fatewright only reads a game's code unless you turn on \"Allow Fatewright to change numbers in this game's code\" for that game and confirm each change. You are responsible for checking changes before you publish your game."),
  H3("Other services"), P2("Roblox, AI providers and Cloudflare are separate services with their own terms. Fatewright isn't made by or affiliated with Roblox Corporation. You must follow Roblox's terms for your games."),
  H3("Acceptable use"), P2("Don't use Fatewright to break the law, to harm others, or to get into games or accounts you aren't allowed to."),
  H3("Limitation of liability"), P2("To the extent the law allows, the developer isn't liable for any loss of data, profits or anything else that comes from using Fatewright."),
  H3("Changes"), P2("These terms can change with an update; the version that comes with your copy applies."));
V.licenses = legal("Licenses",
  P2("Fatewright: © its developer. All rights reserved unless a licence file says otherwise."),
  P2("Node.js (included in the download as node.exe): MIT licence, © OpenJS Foundation and contributors."),
  P2("cloudflared (downloaded on first use of \"Invite a friend online\"): Apache License 2.0, © Cloudflare, Inc."),
  P2("Rojo (used to build the Studio plugin, not included): MPL-2.0. Luau (used for tests, not included): MIT licence, © Roblox Corporation."));

// start screen: Home, or straight into the last game (Settings > Start-up)
const prevAfterStart5 = window.afterStart;
window.afterStart = () => {
  if (prevAfterStart5) prevAfterStart5();
  if (typeof es !== "undefined" && es) {
    es.addEventListener("knock", (e) => window.fwKnock(JSON.parse(e.data)));
    es.addEventListener("update", (e) => { const d = JSON.parse(e.data); toast(`Fatewright ${d.latest} is ready: Settings → About → Updates`); });
    es.addEventListener("restarting", (e) => { if (!S.host) waitForVersion(JSON.parse(e.data).to); });
  }
  if (S.host) api("GET", "/api/guests").then((g) => g.pending.forEach((k) => window.fwKnock(k))).catch(() => {});
  if (S.host) api("GET", "/api/app").then((a) => { if (a.plugin && a.plugin.updateReady) api("GET", "/api/settings").then((st) => { if (st.pluginInstall === "ask") toast("A Studio plugin update is ready: Settings → Roblox Studio"); }); }).catch(() => {});
  if (!location.hash && S.host) api("GET", "/api/settings").then((st) => { if (st.startScreen === "last" && !location.hash) go("dashboard"); }).catch(() => {});
};

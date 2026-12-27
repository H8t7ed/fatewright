// Fatewright: the new layout. Seven workspaces (Home, Story, World, Balance, Design, Game, Team), each with
// its own short menu; on phones a bar at the bottom switches workspace and the menu opens from the top.
// The dashboard starts with "your desk": what's waiting for you, the balance team and the concept team.
"use strict";

const n = (type) => (S.world && S.world[type] ? S.world[type].length : 0);
const WORKSPACES = [
  { id: "home", glyph: "✦", name: "Home", items: () => [["dashboard", "Dashboard"], ["inbox", "Needs your OK", inboxCount()],
    "Game", ["scan", "Game quests and scans", (S.world.quests || []).filter((q) => q.source && q.source.key).length || undefined], ["projects", "Projects and places", (S.world.meta.places || []).length || undefined], ["roblox", "Roblox"], ["export", "Export and import"], ["history", "History"],
    "Team", ["people", "People and teams"], ["ai", "AI helper"], ["settings", "Settings"], ["help", "Help"]] },
  { id: "story", glyph: "❦", name: "Story", items: () => [["quests", "Quests", n("quests")], ["flow", "Quest flow"], ["d-progress", "Player journey"], ["events", "Events", n("events")], ["dialogues", "Dialogue", n("dialogues")], ["timeline", "Timeline"], ["board", "Storyboard", S.world.board ? S.world.board.cards.length : 0], ["lore", "Lore", n("lore")], ["variables", "World state", n("variables")], ["notes", "Dev notes", n("notes")], "Test", ["simulator", "Story simulator"], ["play", "Play mode"], ["graph", "Consequence map"], ["players", "Playtest inbox"], ["problems", "Problems", problemsLabel()]] },
  { id: "world", glyph: "⌘", name: "World", items: () => [["npcs", "Characters", n("npcs")], ["locations", "Places", n("locations")], ["map", "World map", n("maps")], ["factions", "Factions", n("factions")], ["races", "Races", n("races")], "Items and tabs"] },
  { id: "balance", glyph: "⚔", name: "Balance", items: () => [["d-loadout", "Damage calculator", n("loadouts") || undefined], ["d-fight", "Fight simulator"], ["d-bosses", "Boss check"], ["d-rebalance", "Rebalance passes", (S.world.passes || []).filter((p) => p.status !== "approved").length], ["d-targets", "Targets and outliers", window.checkTargets ? checkTargets().length : undefined], ["d-economy", "Rolls and economy"], ["d-snapshots", "Snapshots and changes", n("snapshots") || undefined], "From the game", ["d-stats", "Stat database", S.world.meta.combat ? S.world.meta.combat.abilities.length : 0], ["d-damage", "How damage works"], ["d-calc", "Formula calculator"]] },
  { id: "design", glyph: "✎", name: "Design", items: () => [["d-home", "Design overview"], ["d-concepts", "Concepts", (S.world.cards || []).filter((c) => c.template === "concept").length || undefined], ["d-board", "Board", (S.world.cards || []).filter((c) => c.column !== doneColumn()).length], ["d-mywork", "My work"], ["d-readiness", "Release readiness"], ["d-decisions", "Decisions", n("decisions") || undefined], ["d-roadmap", "Roadmap"], ["d-templates", "Card templates"]] },
];
function inboxCount() {
  const pend = (S.world.meta.scan && S.world.meta.scan.pending) || [];
  const sug = (S.world.suggestions || []).filter((x) => x.status === "open").length;
  const passes = (S.world.passes || []).filter((x) => x.status !== "approved" && Object.keys(x.changes || {}).length).length;
  return sug + passes + (pend.length ? 1 : 0) || undefined;
}
function problemsLabel() { const e = (S.issues || []).filter((i) => i.level === "error").length; const w = (S.issues || []).filter((i) => i.level === "warning").length; return e ? `${e} errors` : w ? `${w} warn` : "✓"; }
const WORLD_VIEWS = new Set(["npcs", "locations", "map", "factions", "races", "items", "movesets", "fists", "swords", "fruits"]);
function workspaceOf(view) {
  if (!view || view === "home") return "home";
  if (WORLD_VIEWS.has(view) || (S.world && (S.world.meta.tabs || []).some((t) => t.id === view))) return "world";
  for (const w of WORKSPACES) if (w.items().some((x) => Array.isArray(x) && x[0] === view)) return w.id;
  if (/^d-/.test(view)) return "design";
  return "story";
}
// one icon family, drawn as SVG (24 grid, 1.75 stroke)
const ICONS = {
  home: '<path d="M3.5 10.5 12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-6v6H5A1.5 1.5 0 0 1 3.5 19z"/>',
  story: '<path d="M3 5.5A1.5 1.5 0 0 1 4.5 4H9a3 3 0 0 1 3 3v13a2.5 2.5 0 0 0-2.5-2.5H3z"/><path d="M21 5.5A1.5 1.5 0 0 0 19.5 4H15a3 3 0 0 0-3 3v13a2.5 2.5 0 0 1 2.5-2.5H21z"/>',
  world: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"/>',
  balance: '<path d="M12 4v16"/><path d="M7 20h10"/><path d="M5 7h14"/><path d="M5 7 2.5 13a3 3 0 0 0 5 0z"/><path d="M19 7l-2.5 6a3 3 0 0 0 5 0z"/>',
  design: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  game: '<path d="M7.5 6.5h9a4 4 0 0 1 4 3.6l.6 5.6a2.6 2.6 0 0 1-4.6 2l-1.8-2.2H9.3l-1.8 2.2a2.6 2.6 0 0 1-4.6-2l.6-5.6a4 4 0 0 1 4-3.6z"/><path d="M8 10v3.5M6.25 11.75h3.5"/><path d="M15.5 11h.01M17.5 13h.01"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.7a3.5 3.5 0 0 1 0 6.6"/><path d="M18.5 14.2A6.5 6.5 0 0 1 21.5 20"/>',
  more: '<circle cx="5.5" cy="12" r="1.25"/><circle cx="12" cy="12" r="1.25"/><circle cx="18.5" cy="12" r="1.25"/>',
};
function icon(name) { const s = h("span", { class: "ico", "aria-hidden": "true" }); s.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`; return s; }
window.fwIcon = icon;
const lastIn = (ws) => localStorage.getItem(`fw-ws-${ws}`);
function goWorkspace(ws) { const w = WORKSPACES.find((x) => x.id === ws); const first = w.items().find((x) => Array.isArray(x)); go(lastIn(ws) || first[0]); }

renderNav = function () {
  const nav = $("#nav");
  if (!S.world || !nav) return;
  nav.innerHTML = "";
  nav.classList.remove("railnav"); // the home and settings menus are a plain list
  if (window.isHomeView && window.isHomeView(S.view)) { if (window.renderHomeNav) window.renderHomeNav(nav); paintPhoneBar("home"); return; }
  const ws = workspaceOf(S.view);
  localStorage.setItem(`fw-ws-${ws}`, S.view);
  const item = (view, text, cnt) => h("a", { class: S.view === view ? "on" : "", href: `#${view}` }, text, cnt !== undefined && cnt !== "" ? h("span", { class: `n${/errors/.test(String(cnt)) ? " bad" : ""}` }, cnt) : null);
  const bar = h("div", { class: "wsbar", role: "tablist", "aria-label": "Workspaces" }, WORKSPACES.map((w) => h("button", { class: w.id === ws ? "on" : "", role: "tab", "aria-selected": String(w.id === ws), title: w.name, onclick: () => goWorkspace(w.id) }, icon(w.id), h("span", { class: "wslabel" }, w.name), w.id === "home" && inboxCount() ? h("i", { class: "pip", "aria-label": "needs your OK" }) : null)));
  const w = WORKSPACES.find((x) => x.id === ws);
  const pages = h("div", { class: "wspages" }, h("div", { class: "wsname" }, w.name));
  for (const x of w.items()) pages.append(typeof x === "string" ? h("div", { class: "group" }, x) : item(...x));
  if (ws === "world" && window.customNavItems) pages.append(...customNavItems(item)); // item categories, movesets, your categories and tabs
  nav.append(bar, pages);
  nav.classList.add("railnav");
  paintPhoneBar(ws);
};
// phones: the workspaces as a bar at the bottom of the screen
function paintPhoneBar(ws) {
  let bar = $("#wsbar-phone");
  if (!bar) { bar = h("nav", { id: "wsbar-phone", "aria-label": "Workspaces" }); document.body.append(bar); }
  bar.innerHTML = "";
  // five tabs fit a phone: the last one opens the rest
  const MAIN = WORKSPACES.map((w) => w.id);
  for (const id of MAIN) { const w = WORKSPACES.find((x) => x.id === id); bar.append(h("button", { class: id === ws ? "on" : "", "aria-current": id === ws ? "page" : null, onclick: () => { document.body.classList.remove("nav-open"); closeMore(); goWorkspace(id); } }, icon(id), h("span", {}, w.name), id === "home" && inboxCount() ? h("i", { class: "pip" }) : null)); }
}
function closeMore() { const s = $("#more-sheet"); if (s) s.remove(); }

// ============================================================================ your desk (top of the dashboard)
const baseDashboard = renderDashboard;
renderDashboard = function () {
  baseDashboard();
  const pg = document.querySelector("#main .page");
  if (!pg || !S.world) return;
  const cards = S.world.cards || [];
  const concepts = cards.filter((c) => c.template === "concept" && c.column !== doneColumn());
  const outliers = window.checkTargets ? checkTargets() : [];
  const drafts = (S.world.passes || []).filter((p) => p.status !== "approved");
  const tile = (v, l, view, tone) => h("button", { class: "stat", onclick: () => go(view) }, h("div", { class: "v", style: tone && Number(v) ? { color: `var(--${tone})` } : {} }, v), h("div", { class: "l" }, l));
  const desk = h("section", { class: "desk" }, h("h2", {}, S.host ? "Your desk" : "What's going on"),
    h("div", { class: "stats" },
      S.host ? tile(inboxCount() || 0, "need your OK", "inbox", inboxCount() ? "bright" : "") : null,
      tile(outliers.length, "balance outliers", "d-targets", outliers.length ? "red" : "jade"),
      tile(drafts.length, "rebalance passes in draft", "d-rebalance"),
      tile(concepts.length, "concepts in progress", "d-board"),
      tile(n("loadouts"), "saved builds", "d-loadout")),
    outliers.length ? h("div", { class: "muted small" }, `Biggest: ${outliers.slice(0, 3).map((o) => o.what).join(", ")}`) : null);
  const h1 = pg.querySelector("h1");
  if (h1 && h1.nextSibling) pg.insertBefore(desk, h1.nextSibling.nextSibling || null); else pg.prepend(desk);
};

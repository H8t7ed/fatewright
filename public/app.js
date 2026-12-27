// Fatewright app (browser). Talks to server.js; live updates over Server-Sent Events.
"use strict";

const hadGuestToken = !!localStorage.getItem("fw-guest");
const S = {
  world: null, version: 0, view: "dashboard", sel: null, draft: null, dirty: false, saveTimer: null,
  me: { id: null, name: localStorage.getItem("kl-name") || "", color: localStorage.getItem("kl-color") || pickColor(), code: localStorage.getItem("kl-code") || "", guest: guestToken() },
  host: false, presence: [], activity: [], issues: [], collections: {}, outcomeKinds: [], remoteBanner: null,
  planId: null, plan: null, simResult: null, tlPlan: null,
};

// Each person's guest id: the host lets this id in (or not), so a code alone isn't enough.
function guestToken() {
  let t = localStorage.getItem("fw-guest");
  if (!t) { t = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join(""); localStorage.setItem("fw-guest", t); }
  return t;
}
const helloHeaders = () => ({ "x-fate-code": S.me.code, "x-fate-guest": S.me.guest, "x-fate-name": encodeURIComponent(S.me.name || "Guest") });

function pickColor() {
  const c = ["#d8b46a", "#6fbfa0", "#6fa8d6", "#b59cff", "#d0614f", "#e0b84f", "#d98bb0"][Math.floor(Math.random() * 7)];
  localStorage.setItem("kl-color", c);
  return c;
}

const $ = (sel, root = document) => root.querySelector(sel);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function api(method, path, body) {
  const r = await fetch(path, {
    method, headers: { "Content-Type": "application/json", "x-fate-code": S.me.code, "x-fate-name": encodeURIComponent(S.me.name || "someone"), "x-fate-guest": S.me.guest, "x-fate-client": S.me.id || "" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = r.headers.get("content-type") || "";
  const data = type.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.error) || r.statusText);
  if (data && data.suggested) window.dispatchEvent(new Event("fw-suggested"));
  return data;
}

function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.classList.add("on");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("on"), 2600);
}

// ------------------------------------------------------------------------------------------ boot

async function boot() {
  const join = new URLSearchParams(location.search).get("join");
  if (join) { S.me.code = join.toUpperCase(); localStorage.setItem("kl-code", S.me.code); history.replaceState(null, "", location.pathname + location.hash); }
  if (!hadGuestToken && !["localhost", "127.0.0.1", "::1"].includes(location.hostname)) return showJoin();
  const hello = await (await fetch("/api/hello", { headers: helloHeaders() })).json();
  S.host = hello.host;
  if (hello.pending || hello.denied) return showWaiting(hello);
  if (!hello.host && !hello.ok) return showJoin();
  if (!S.me.name) S.me.name = hello.host ? "Host" : "Guest";
  start();
}

function showJoin(error) {
  $("#join").classList.remove("hidden");
  $("#join-name").value = S.me.name;
  $("#join-code").value = S.me.code;
  $("#join-error").textContent = error || "";
  let account = $("#account-login");
  if (!account) {
    const username = h("input", { autocomplete: "username", maxlength: 24, placeholder: "Your account username" });
    const password = h("input", { type: "password", autocomplete: "current-password", maxlength: 128, placeholder: "Your password" });
    const message = h("div", { class: "muted small" }, "Already approved on another device? Sign in to restore your saved role and team. You only need the host's Fatewright link.");
    const login = h("button", { class: "small", onclick: async () => {
      if (!username.value || !password.value) { $("#join-error").textContent = "Enter your account username and password."; return; }
      login.disabled = true;
      try {
        const r = await fetch("/api/account/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: username.value, password: password.value }) });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Sign in failed");
        S.me.code = ""; S.me.guest = d.token; S.me.name = d.name || $("#join-name").value.trim() || "Guest";
        localStorage.removeItem("kl-code"); localStorage.setItem("fw-guest", d.token); localStorage.setItem("kl-name", S.me.name);
        const hello = await (await fetch("/api/hello", { headers: helloHeaders() })).json();
        if (!hello.ok) throw new Error(hello.pending ? "This account is waiting for approval in this game." : "This account cannot join this game with that code.");
        $("#join").classList.add("hidden"); start();
      } catch (e) { $("#join-error").textContent = e.message; }
      finally { login.disabled = false; }
    } }, "Sign in on this device");
    account = h("div", { id: "account-login", class: "card", style: { marginTop: "18px" } }, h("h3", {}, "Already have an account?"), message,
      h("label", {}, "Username", username), h("label", {}, "Password", password), login);
    $(".join-card").append(account);
  }
  $("#join-go").onclick = async () => {
    S.me.name = $("#join-name").value.trim() || "Guest";
    S.me.code = $("#join-code").value.trim().toUpperCase();
    localStorage.setItem("kl-name", S.me.name);
    localStorage.setItem("kl-code", S.me.code);
    const hello = await (await fetch("/api/hello", { headers: helloHeaders() })).json();
    if (hello.pending || hello.denied) return showWaiting(hello);
    if (!hello.ok) return showJoin("That code doesn't match. Codes change each time the host restarts the app.");
    $("#join").classList.add("hidden");
    start();
  };
}

// A valid code, but the host hasn't let this person in yet (Settings > Collaboration > host approval).
function showWaiting(hello) {
  $("#join").classList.remove("hidden");
  $("#join-error").textContent = hello.denied ? "The host didn't let you in. Ask them, then try again." : "Waiting for the host to let you in…";
  if (hello.denied) return;
  clearTimeout(S._waitTimer);
  S._waitTimer = setTimeout(async () => {
    const h2 = await (await fetch("/api/hello", { headers: helloHeaders() })).json();
    if (h2.ok) { $("#join").classList.add("hidden"); S.host = h2.host; start(); } else if (h2.pending || h2.denied) showWaiting(h2); else showJoin("The code changed: ask the host for the new one.");
  }, 2000);
}

async function start() {
  $("#app").classList.remove("hidden");
  await loadWorld();
  if (!location.search.includes("nolive")) connectLive(); // ?nolive: screenshots / tests
  $("#share-btn").onclick = () => (window.openShare2 || openShare)();
  $("#world-name").onclick = async () => {
    const name = prompt("World name", S.world.meta.name);
    if (name) { await api("PUT", "/api/meta", { name }); }
  };
  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); saveNow(); }
    const inText = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement && document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey && !inText) { e.preventDefault(); undo(); }
    if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey)) && !inText) { e.preventDefault(); redo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (window.openPalette) window.openPalette(); }
  });
  route();
  if (window.afterStart) window.afterStart();
}

async function loadWorld() {
  const r = await api("GET", "/api/world");
  S.world = r.world;
  S.role = r.role;
  document.body.classList.toggle("viewer", r.role === "viewer");
  for (const k of ["dialogues", "comments", "maps", "races", "items", "lore", "loadouts", "decisions", "snapshots", "targets", "cards", "passes", "abilities", "playtests"]) if (!S.world[k]) S.world[k] = [];
  S.version = r.version;
  S.projectId = r.project;
  S.collections = r.collections;
  if (window.syncTabs) window.syncTabs();
  S.outcomeKinds = r.outcomeKinds;
  refreshIssues();
  $("#world-name").textContent = S.world.meta.name;
}

async function refreshIssues() {
  try { S.issues = await api("GET", "/api/validate"); } catch { S.issues = []; }
  renderNav();
}

// ------------------------------------------------------------------------------------------ undo / redo
// Every save returns a history number; undo restores the "before" of my last change, redo the "after".
S.undoStack = []; S.redoStack = [];
function pushUndo(n) { if (n) { S.undoStack.push(n); S.redoStack = []; if (S.undoStack.length > 200) S.undoStack.shift(); } }
async function undo() {
  if (S.dirty) await saveNow();
  const n = S.undoStack.pop();
  if (!n) return toast("Nothing to undo");
  await api("POST", "/api/restore", { n, side: "before" });
  S.redoStack.push(n);
  S.draft = null; S.dirty = false;
  await loadWorld(); render();
  toast("Undone (Ctrl+Y to redo)");
}
async function redo() {
  const n = S.redoStack.pop();
  if (!n) return toast("Nothing to redo");
  await api("POST", "/api/restore", { n, side: "after" });
  S.undoStack.push(n);
  S.draft = null; S.dirty = false;
  await loadWorld(); render();
  toast("Redone");
}

// ------------------------------------------------------------------------------------------ live

let es = null;
function connectLive() {
  const q = new URLSearchParams({ name: S.me.name, color: S.me.color, code: S.me.code, guest: S.me.guest });
  es = new EventSource(`/api/live?${q}`);
  es.addEventListener("hello", (e) => {
    const d = JSON.parse(e.data);
    // the app was updated (or restarted with new code) since this page loaded: load the new version
    if (S.appVersion && d.app && d.app !== S.appVersion) { es.close(); location.reload(); return; }
    S.appVersion = S.appVersion || d.app;
    S.me.id = d.id; $("#live").classList.remove("off"); sendPresence();
  });
  es.addEventListener("takeover", () => { // Fatewright was opened in another window: this one steps aside
    es.close();
    document.body.append(h("div", { class: "modal-back takeover" }, h("div", { class: "modal" },
      h("h2", {}, "Fatewright is open in another window"),
      h("div", { class: "muted" }, "Only one window works at a time, so nothing gets saved twice or from an old version."),
      h("div", { class: "toolbar", style: { marginTop: "14px" } }, h("button", { class: "gold", onclick: () => location.reload() }, "Use this window instead")))));
  });
  es.addEventListener("presence", (e) => { S.presence = JSON.parse(e.data); renderPresence(); markEditors(); });
  es.addEventListener("change", (e) => onRemote(JSON.parse(e.data)));
  es.onerror = () => { $("#live").classList.add("off"); $("#live").textContent = "● reconnecting"; };
  es.onopen = () => { $("#live").textContent = "● live"; };
}

function sendPresence() {
  if (!S.me.id) return;
  const editing = S.sel && localStorage.getItem("fw-share-editing") !== "0" ? `${S.sel.type}:${S.sel.id}` : null;
  api("POST", "/api/presence", { id: S.me.id, editing, name: S.me.name }).catch(() => {});
}

function renderPresence() {
  const box = $("#presence");
  box.innerHTML = "";
  for (const p of S.presence) {
    box.append(h("div", { class: "who", title: p.editing ? `editing ${p.editing}` : "" },
      h("span", { class: "dot", style: { background: p.color } }, (p.name || "?")[0].toUpperCase()),
      p.id === S.me.id ? `${p.name} (you)` : p.name));
  }
}

function othersEditing(type, id) {
  return S.presence.filter((p) => p.id !== S.me.id && p.editing === `${type}:${id}`).map((p) => p.name);
}

function markEditors() {
  for (const row of document.querySelectorAll("[data-edit-key]")) {
    const [type, id] = row.dataset.editKey.split(":");
    const names = othersEditing(type, id);
    let tag = row.querySelector(".editing-by");
    if (names.length) {
      if (!tag) { tag = h("span", { class: "editing-by" }); row.append(tag); }
      tag.textContent = `${names.join(", ")} editing`;
    } else if (tag) tag.remove();
  }
}

function onRemote(c) {
  S.version = c.version;
  const mine = c.client ? c.client === S.me.id : c.author === S.me.name; // this window's own change (names can repeat)
  if (c.kind === "reload") { loadWorld().then(() => { rerenderAfterRemote(); toast(`World reloaded (${c.author})`); }); return; }
  if (c.kind === "item") {
    const list = S.world[c.type] || (S.world[c.type] = []); // a tab made a moment ago
    const i = list.findIndex((x) => x.id === (c.oldId || c.id));
    const j = list.findIndex((x) => x.id === c.id);
    if (i >= 0) list[i] = c.item; else if (j >= 0) list[j] = c.item; else list.push(c.item);
    if (c.oldId && c.oldId !== c.id) S.world[c.type] = list.filter((x, k) => x.id !== c.oldId || x === c.item);
    if (!mine) {
      S.activity.unshift({ t: Date.now(), text: `${c.author} edited ${label(c.type)} “${c.item.name || c.item.title || c.id}”` });
      if (S.sel && S.sel.type === c.type && (S.sel.id === c.id || S.sel.id === c.oldId)) {
        if (S.dirty) S.remoteBanner = c.author;
        else { S.sel.id = c.id; if (S.draft) mergeInto(S.draft, c.item); else S.draft = clone(c.item); S.draft.__origId = c.id; S.draftBase = clone(c.item); }
      }
    }
  } else if (c.kind === "delete") {
    S.world[c.type] = (S.world[c.type] || []).filter((x) => x.id !== c.id);
    if (!mine) S.activity.unshift({ t: Date.now(), text: `${c.author} deleted ${label(c.type)} “${c.id}”` });
    if (S.sel && S.sel.type === c.type && S.sel.id === c.id && !mine) { S.sel = null; S.draft = null; }
  } else if (c.kind === "board") { if (mine || boardDragging) return; S.world.board = c.board; } // my own board is already up to date (and the screen is tied to it)
  else if (c.kind === "meta") { const tabsChanged = JSON.stringify(S.world.meta.tabs || []) !== JSON.stringify(c.meta.tabs || []); S.world.meta = c.meta; if (tabsChanged) loadWorld().then(() => rerenderAfterRemote()); $("#world-name").textContent = c.meta.name; if (window.addPlaceFilter) window.addPlaceFilter(); }
  else if (c.kind === "plans") { S.world.plans = c.plans; }
  if (!mine && c.kind !== "item" && c.kind !== "delete") S.activity.unshift({ t: Date.now(), text: `${c.author} changed the ${c.kind}` });
  S.activity = S.activity.slice(0, 40);
  if (!mine) rerenderAfterRemote();
  else refreshIssues();
}

function rerenderAfterRemote() {
  refreshIssues();
  const v = S.view;
  if (S.collections[v]) renderCollection(v, true);
  else if (v === "board" && !boardDragging) renderBoard();
  else if (["dashboard", "graph", "timeline", "problems", "simulator"].includes(v)) render();
}

// ------------------------------------------------------------------------------------------ nav + routing

const LABELS = { quests: "Quests", events: "Events", variables: "World state", npcs: "Characters", factions: "Factions", locations: "Places", races: "Races", items: "Items", lore: "Lore", notes: "Dev notes", dialogues: "Dialogue", comments: "Comments", maps: "Maps" };
const SINGULAR = { quests: "quest", events: "event", variables: "world value", npcs: "character", factions: "faction", locations: "place", races: "race", items: "item", lore: "lore page", notes: "note", dialogues: "dialogue", comments: "comment", maps: "map" };
const label = (type) => SINGULAR[type] || type;

function renderNav() {
  const nav = $("#nav");
  if (!S.world) return;
  const errors = S.issues.filter((i) => i.level === "error").length;
  const warns = S.issues.filter((i) => i.level === "warning").length;
  const item = (view, text, n) => h("a", { class: S.view === view ? "on" : "", href: `#${view}` }, text, n !== undefined ? h("span", { class: "n" }, n) : null);
  nav.innerHTML = "";
  if (window.isHomeView && window.isHomeView(S.view) && window.renderHomeNav) return window.renderHomeNav(nav);
  if ((location.hash || "").startsWith("#d-") && window.renderDesignNav) return window.renderDesignNav(nav);
  nav.append(
    item("dashboard", "Dashboard"),
    h("div", { class: "group" }, "Game"),
    item("projects", "Projects & places", (S.world.meta.places || []).length || undefined),
    item("scan", "Game quests", S.world.quests.filter((q) => q.source && q.source.key).length || undefined),
    h("div", { class: "group" }, "Story"),
    item("quests", "Quests", S.world.quests.length), item("flow", "Quest flow"), item("events", "Events", S.world.events.length),
    item("dialogues", "Dialogue", (S.world.dialogues || []).length),
    item("timeline", "Timeline"), item("board", "Storyboard", S.world.board.cards.length), item("lore", "Lore", S.world.lore.length),
    h("div", { class: "group" }, "World"),
    item("variables", "World state", S.world.variables.length), item("npcs", "Characters", S.world.npcs.length),
    item("map", "World map", (S.world.maps || []).length), item("races", "Races", S.world.races.length), item("items", "Items", S.world.items.length),
    ...(window.customNavItems ? window.customNavItems(item) : []),
    item("factions", "Factions", S.world.factions.length), item("locations", "Places", S.world.locations.length),
    item("notes", "Dev notes", S.world.notes.length),
    h("div", { class: "group" }, "Test"),
    item("simulator", "Simulator"), item("play", "Play mode"), item("graph", "Consequence map"), item("players", "Playtest inbox"),
    h("a", { class: S.view === "problems" ? "on" : "", href: "#problems" }, "Problems", h("span", { class: errors ? "n bad" : "n" }, errors ? `${errors} errors` : warns ? `${warns} warn` : "✓")),
    h("div", { class: "group" }, "More"),
    item("ai", "AI helper"), item("roblox", "Roblox"), item("history", "History"),
    item("export", "Export / import"), item("help", "Help"),
  );
}

function route() {
  const [view, id] = decodeURIComponent(location.hash.slice(1) || "home").split("/");
  if (S.dirty) saveNow();
  S.view = view;
  if (view === "page") { S.sel = null; S.pageRef = { type: id, id: decodeURIComponent(location.hash.slice(1)).split("/")[2] }; sendPresence(); return render(); }
  if (S.collections[view] && !["comments", "maps"].includes(view)) {
    S.sel = id ? { type: view, id } : null;
    S.draft = null;
    S.remoteBanner = null;
  } else S.sel = null;
  sendPresence();
  render();
}

function go(view, id) { location.hash = id ? `${view}/${encodeURIComponent(id)}` : view; }

function render() {
  renderNav();
  const main = $("#main");
  main.innerHTML = "";
  const v = S.view;
  if (S.collections[v] && !["comments", "maps"].includes(v)) return renderCollection(v);
  const views = { page: () => renderPage($("#main"), S.pageRef), dashboard: renderDashboard, simulator: renderSimulator, graph: renderGraph, timeline: renderTimeline, board: renderBoard, problems: renderProblems, export: renderExport, help: renderHelp };
  Object.assign(views, window.EXTRA_VIEWS || {});
  (views[v] || renderDashboard)();
}

// ------------------------------------------------------------------------------------------ dashboard

function renderDashboard() {
  const w = S.world;
  const errors = S.issues.filter((i) => i.level === "error");
  const timed = w.quests.filter((q) => Number(q.deadlineDays) > 0);
  const stat = (v, l, view) => h("div", { class: "stat", onclick: () => go(view) }, h("div", { class: "v" }, v), h("div", { class: "l" }, l));
  $("#main").append(h("div", { class: "page" },
    h("h1", {}, w.meta.name),
    h("div", { class: "muted" }, "Plan what the world remembers: what the player did, what they didn't do, and what followed."),
    h("div", { class: "stats" },
      stat(w.quests.length, "Quests", "quests"), stat(timed.length, "Timed quests", "quests"), stat(w.events.length, "Events", "events"),
      stat(w.variables.length, "World values", "variables"), stat(w.npcs.length, "Characters", "npcs"), stat(w.factions.length, "Factions", "factions"),
      stat(errors.length, "Errors", "problems"), stat((w.plans || []).length, "Test plans", "simulator")),
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h3", {}, "Limited-time quests"),
        timed.length ? h("table", {}, h("tr", {}, h("th", {}, "Quest"), h("th", {}, "Window"), h("th", {}, "If ignored")),
          timed.map((q) => {
            const exp = (q.outcomes || []).find((o) => o.kind === "expired" || o.kind === "ignored");
            return h("tr", { class: "click", onclick: () => go("quests", q.id) }, h("td", {}, q.name), h("td", {}, `${q.deadlineDays} ${dayWord()}s from ${q.startCondition ? "its condition" : `${dayWord()} ${q.startDay || 0}`}`),
              h("td", {}, exp ? exp.label || exp.id : h("span", { style: { color: "var(--red)" } }, "nothing written!")));
          })) : h("div", { class: "muted" }, "No quests with a deadline yet.")),
      h("div", { class: "card" }, h("h3", {}, "Live activity"),
        S.activity.length ? S.activity.slice(0, 12).map((a) => h("div", { class: "muted" }, `${new Date(a.t).toLocaleTimeString()}  ${a.text}`)) : h("div", { class: "muted" }, "Edits by friends (and Claude) show here as they happen."))),
    errors.length ? h("div", { class: "card" }, h("h3", {}, "Fix these first"), errors.slice(0, 6).map(issueRow)) : null,
  ));
}

const dayWord = () => S.world.meta.dayName || "day";

// ------------------------------------------------------------------------------------------ collections (list + editor)

function renderCollection(type, keepScroll) {
  const main = $("#main");
  const oldScroll = keepScroll && $(".editor") ? $(".editor").scrollTop : 0;
  main.innerHTML = "";
  const list = window.collectionFilter ? window.collectionFilter(type, S.world[type]) : S.world[type];
  const search = h("input", { placeholder: `Search ${(LABELS[type] || type).toLowerCase()}…`, value: S.search || "", oninput: (e) => { S.search = e.target.value; fill(); } });
  const rows = h("div");
  const fill = () => {
    rows.innerHTML = "";
    const q = (S.search || "").toLowerCase();
    for (const x of list.filter((x) => !S.placeFilter || !x.place || String(x.place) === S.placeFilter).filter((x) => JSON.stringify(x).toLowerCase().includes(q)).sort((a, b) => String(a.name || a.title || a.id).localeCompare(b.name || b.title || b.id))) {
      rows.append(h("div", { class: `row ${S.sel && S.sel.id === x.id ? "on" : ""}`, "data-edit-key": `${type}:${x.id}`, onclick: () => go(type, x.id) },
        h("div", { class: "t" }, x.name || x.title || x.id, rowChips(type, x)), h("div", { class: "s" }, rowSub(type, x))));
    }
    markEditors();
  };
  const add = h("button", { class: "gold", style: { whiteSpace: "nowrap" }, onclick: () => newItem(type) }, "+ New");
  main.append(h("div", { class: "split" },
    h("div", { class: "list" }, h("div", { class: "bar" }, search, add, window.collectionBar ? window.collectionBar(type) : null), rows),
    h("div", { class: "editor", id: "editor" })));
  fill();
  renderEditor(type);
  if (oldScroll) $(".editor").scrollTop = oldScroll;
}

function rowChips(type, x) {
  if (type === "quests") return [x.source && x.source.key ? h("span", { class: `chip ${x.source.missing ? "red" : "jade"}`, style: { marginLeft: "6px" }, title: `${x.source.missing ? "Gone from the game" : "From the game"}: ${x.source.path || "unknown script"}${x.source.line ? `:${x.source.line}` : ""}${x.source.place ? ` · place ${x.source.place}` : ""}` }, x.source.missing ? "gone" : "game") : null, Number(x.deadlineDays) > 0 ? h("span", { class: "chip violet", style: { marginLeft: "6px" } }, `${x.deadlineDays}d`) : null, x.locked ? h("span", { class: "chip", style: { marginLeft: "6px" } }, "locked") : null];
  if (type === "events") return h("span", { class: "chip gold", style: { marginLeft: "6px" } }, (x.trigger || {}).kind || "?");
  return null;
}
function rowSub(type, x) {
  if (type === "quests") return [x.type, x.region].filter(Boolean).join(" · ") || x.id;
  if (type === "events") { const t = x.trigger || {}; return t.kind === "day" ? `${dayWord()} ${t.day}` : t.kind === "condition" ? t.condition : "when something schedules it"; }
  if (type === "variables") return `${x.type || "number"} = ${JSON.stringify(x.initial)}${x.category ? " · " + x.category : ""}`;
  if (type === "npcs") return [x.race && nameIn("races", x.race), x.role, x.faction].filter(Boolean).join(" · ") || x.id;
  if (type === "items") return [x.kind, x.grade].filter(Boolean).join(" · ") || x.id;
  if (type === "races") return x.epithet || x.id;
  if (type === "lore") return (x.tags || []).join(", ") || x.id;
  return (window.customRowSub && window.customRowSub(type, x)) || x.id;
}

async function newItem(type) {
  if (window.newItemHook && (await window.newItemHook(type))) return;
  const name = prompt(`Name of the new ${label(type)}`);
  if (!name) return;
  const base = {
    quests: { name, type: "side", summary: "", startDay: 0, startCondition: "", locked: false, deadlineDays: 0, objectives: [], outcomes: [
      { id: "completed", label: "Completed", kind: "completed", effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], rewards: "" },
      { id: "ignored", label: "Ignored", kind: "ignored", effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], rewards: "" }], tags: [], notes: "" },
    events: { name, description: "", trigger: { kind: "scheduled" }, once: true, outcome: { effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [] }, notes: "" },
    variables: { name, type: "number", initial: 0, category: "", description: "" },
    npcs: { name, race: "", faction: "", location: "", role: "", attitude: 0, items: [], description: "", dialogue: [], notes: "" },
    races: { name, epithet: "", description: "", passive: "", limitation: "", traits: [], notes: "" },
    items: { name, kind: "other", grade: "", description: "", notes: "" },
    lore: { title: name, body: "", tags: [] },
    dialogues: { name, npc: "", startCondition: "", priority: 0, once: false, start: "n1", nodes: [{ id: "n1", speaker: "npc", text: "…", x: 40, y: 60, next: "", choices: [] }], notes: "" },
    factions: { name, attitude: 0, description: "", notes: "" },
    locations: { name, region: "", description: "", notes: "" },
    notes: { title: name, body: "", tags: [] },
  }[type] || (window.customNewItem ? window.customNewItem(type, name) : { name });
  base.id = uniqueId(type, slugify(name));
  const r = await api("PUT", `/api/item/${type}`, base);
  S.world[type].push(r.item);
  go(type, r.item.id);
}

function slugify(t) { return String(t).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "item"; }
function uniqueId(type, id) {
  let n = id, i = 2;
  while (S.world[type].some((x) => x.id === n)) n = `${id}_${i++}`;
  return n;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
// Copies src into dst WITHOUT replacing dst (or the objects inside it): the fields on screen hold references to
// the draft and its parts, so replacing it would make everything typed after a save go into a lost copy.
function mergeInto(dst, src) {
  const plain = (x) => x && typeof x === "object";
  if (Array.isArray(dst) && Array.isArray(src)) {
    src.forEach((v, i) => { if (plain(dst[i]) && plain(v) && Array.isArray(dst[i]) === Array.isArray(v)) mergeInto(dst[i], v); else dst[i] = clone(v); });
    dst.length = src.length;
    return dst;
  }
  for (const k of Object.keys(dst)) if (!(k in src) && !k.startsWith("__")) delete dst[k];
  for (const [k, v] of Object.entries(src)) { if (plain(dst[k]) && plain(v) && Array.isArray(dst[k]) === Array.isArray(v)) mergeInto(dst[k], v); else dst[k] = plain(v) ? clone(v) : v; }
  return dst;
}

// Saving: edits save themselves shortly after you stop typing (and on Ctrl+S).
function touch(rerender) {
  S.dirty = true;
  const st = $("#save-state");
  if (st) st.textContent = "editing…";
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(saveNow, 700);
  if (rerender) renderEditor(S.sel.type, true);
}

async function saveNow() {
  clearTimeout(S.saveTimer);
  if (!S.dirty || !S.draft || !S.sel) return;
  const type = S.sel.type;
  const body = clone(S.draft);
  const origId = body.__origId;
  delete body.__origId;
  if (!body.id) body.id = slugify(body.name || body.title);
  if (Array.isArray(body.appearDays)) body.appearDays = body.appearDays.map(Number).filter((x) => !isNaN(x));
  if (origId && origId !== body.id) body.__oldId = origId;
  if (S.draftBase) body.__base = S.draftBase; // only my changed fields win over a friend's (server merges)
  S.dirty = false;
  try {
    const r = await api("PUT", `/api/item/${type}`, body);
    S.draftBase = clone(r.item);
    pushUndo(r.history);
    // the server may have merged in a friend's edits: show them without losing what I'm typing now
    if (!S.dirty && S.draft) { const keep = S.draft.__origId; mergeInto(S.draft, r.item); S.draft.__origId = keep === origId ? r.item.id : keep; }
    const list = S.world[type];
    const i = list.findIndex((x) => x.id === (origId || r.item.id));
    if (i >= 0) list[i] = r.item; else list.push(r.item);
    if (origId && origId !== r.item.id) {
      S.world[type] = S.world[type].filter((x) => x.id !== origId || x === r.item);
      S.sel.id = r.item.id;
      S.draft.__origId = r.item.id;
      history.replaceState(null, "", `#${type}/${encodeURIComponent(r.item.id)}`);
      sendPresence();
    }
    const st = $("#save-state");
    if (st) st.textContent = `saved ${new Date().toLocaleTimeString()}`;
    refreshIssues();
  } catch (e) {
    S.dirty = true;
    toast(`Save failed: ${e.message}`);
  }
}

// Field helpers ---------------------------------------------------------------------------------

function getPath(obj, path) { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setPath(obj, path, v) {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) { if (o[k] == null) o[k] = {}; o = o[k]; }
  o[keys[keys.length - 1]] = v;
}

function datalist(id, values) {
  let dl = document.getElementById(id);
  if (!dl) { dl = h("datalist", { id }); document.body.append(dl); }
  dl.innerHTML = "";
  for (const v of values) dl.append(h("option", { value: v.value ?? v }, v.label ?? ""));
  return id;
}

function refreshDatalists() {
  const w = S.world;
  datalist("dl-npcs", w.npcs.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-factions", w.factions.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-locations", w.locations.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-quests", w.quests.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-events", w.events.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-targets", [...w.variables.map((v) => ({ value: v.id, label: v.name })), ...w.npcs.map((n) => ({ value: `npc.${n.id}`, label: `${n.name} attitude` })), ...w.factions.map((f) => ({ value: `faction.${f.id}`, label: `${f.name} attitude` }))]);
  datalist("dl-races", w.races.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-items", w.items.map((n) => ({ value: n.id, label: n.name })));
  datalist("dl-who", [...w.npcs.map((n) => ({ value: `npc.${n.id}`, label: n.name })), ...w.factions.map((f) => ({ value: `faction.${f.id}`, label: f.name }))]);
}

function field(obj, path, lab, opts = {}) {
  const v = getPath(obj, path);
  let input;
  const onChange = (val) => { setPath(obj, path, val); touch(opts.rerender); };
  if (opts.type === "select") {
    input = h("select", { onchange: (e) => onChange(e.target.value) }, opts.options.map((o) => h("option", { value: o, selected: o === v }, o)));
  } else if (opts.type === "check") {
    input = h("input", { type: "checkbox", checked: !!v, style: { width: "auto" }, onchange: (e) => onChange(e.target.checked) });
  } else if (opts.type === "textarea") {
    input = h("textarea", { class: opts.mono ? "mono" : "", rows: opts.rows || 3, oninput: (e) => onChange(e.target.value) });
    input.value = v ?? "";
  } else {
    input = h("input", { type: opts.type === "number" ? "number" : "text", class: opts.mono ? "mono" : "", list: opts.list, placeholder: opts.ph || "",
      oninput: (e) => onChange(opts.type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : opts.csv ? e.target.value.split(",").map((s) => s.trim()).filter(Boolean) : e.target.value) });
    input.value = opts.csv ? (v || []).join(", ") : v ?? "";
    if (opts.condition) conditionCheck(input);
  }
  return h("label", { title: opts.tip || "" }, lab, input);
}

// Conditions are checked as you type.
function conditionCheck(input) {
  let t;
  const check = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      if (!input.value.trim()) { input.classList.remove("bad"); input.title = ""; return; }
      const r = await api("GET", `/api/condition?src=${encodeURIComponent(input.value)}`);
      input.classList.toggle("bad", !r.ok);
      input.title = r.ok ? `uses: ${r.refs.join(", ") || "nothing"}` : r.error;
    }, 300);
  };
  input.addEventListener("input", check);
  setTimeout(check, 0);
}

// A list of rows (effects, memories, dialogue...). cols: [{ key, ph, list, type, w, options }]
// Quest step text (same wording as the game's StoryRuntime:StepText)
function stepText(st) {
  if (st.text) return st.text;
  const n = Math.max(1, Number(st.count) || 1);
  const nm = (type, id) => (id ? nameIn(type, id) : "anything");
  if (st.kind === "drop") return `Get ${nm("items", st.item)} from ${nm("npcs", st.target)}`;
  const verb = { kill: "Defeat", talk: "Talk to", collect: "Collect", reach: "Go to", use: "Use", custom: "" }[st.kind] || "";
  const type = st.kind === "kill" || st.kind === "talk" ? "npcs" : st.kind === "reach" ? "locations" : "items";
  return `${verb} ${n > 1 ? n + " " : ""}${nm(type, st.target)}`.trim();
}
function stepOdds(st) {
  const c = Number(st.chance);
  if (st.kind !== "drop" || !(c > 0 && c < 1)) return null;
  return h("span", { class: "muted" }, ` · ${Math.round(c * 1000) / 10}% drop: about ${Math.round(1 / c)} boss kills on average, ${Math.ceil(Math.log(0.1) / Math.log(1 - c))} for 90% of players`);
}
function whereFrom(itemId) {
  const out = [];
  for (const n of S.world.npcs) for (const x of n.drops || []) if (x.item === itemId) out.push(`dropped by ${n.name} (${Math.round((Number(x.chance) || 0) * 100)}%${x.quest ? `, during ${nameIn("quests", x.quest)}` : ""})`);
  for (const q of S.world.quests) for (const st of q.steps || []) if (st.kind === "drop" && st.item === itemId) out.push(`quest step in ${q.name}: from ${nameIn("npcs", st.target)}`);
  for (const q of S.world.quests) for (const o of q.outcomes || []) for (const it of o.items || []) if (it.item === itemId && Number(it.count) > 0) out.push(`reward of ${q.name} (${o.label})`);
  for (const n of S.world.npcs) if ((n.items || []).some((x) => (x.id || x) === itemId)) out.push(`carried by ${n.name}`);
  return out.length ? out.join(" · ") : "Nothing gives this item yet.";
}

function rows(arr, cols, addLabel, blank) {
  const box = h("div");
  const template = cols.map((c) => c.w || "1fr").join(" ") + " 32px";
  arr.forEach((item, i) => {
    const line = h("div", { class: "subrow", style: { gridTemplateColumns: template } });
    for (const c of cols) {
      let input;
      const val = typeof item === "object" ? item[c.key] : item;
      const set = (v) => { if (typeof item === "object") item[c.key] = v; else arr[i] = v; touch(); };
      if (c.options) input = h("select", { onchange: (e) => set(e.target.value) }, c.options.map((o) => h("option", { value: o, selected: o === val }, o)));
      else {
        input = h("input", { placeholder: c.ph || c.key, list: c.list, class: c.mono ? "mono" : "", type: c.type === "number" ? "number" : "text", min: c.percent01 ? 0 : c.min, max: c.percent01 ? 100 : c.max, step: c.percent01 ? "any" : c.step,
          oninput: (e) => { const n = e.target.value === "" ? "" : Number(e.target.value); set(c.percent01 && n !== "" ? Math.max(0, Math.min(100, n)) / 100 : c.type === "number" ? n : e.target.value); } });
        input.value = c.percent01 && val !== "" && val !== undefined ? Number(val) * 100 : val ?? "";
        if (c.condition) conditionCheck(input);
      }
      line.append(input);
    }
    line.append(h("button", { class: "small danger", title: "Remove", onclick: () => { arr.splice(i, 1); touch(true); } }, "✕"));
    box.append(line);
  });
  box.append(h("button", { class: "small", onclick: () => { arr.push(clone(blank)); touch(true); } }, `+ ${addLabel}`));
  return box;
}

function ensure(o, key, def) { if (!Array.isArray(o[key])) o[key] = def ?? []; return o[key]; }

// What an outcome (or event) does to the world.
function consequences(o) {
  ensure(o, "effects"); ensure(o, "memories"); ensure(o, "attitude"); ensure(o, "schedule"); ensure(o, "unlocks"); ensure(o, "blocks"); ensure(o, "items");
  return h("div", {},
    h("label", {}, "World changes"),
    rows(o.effects, [{ key: "target", ph: "world value / npc.x / faction.x", list: "dl-targets", w: "2fr" }, { key: "op", options: ["add", "set"], w: "80px" }, { key: "value", ph: "value", w: "1fr" }], "change", { target: "", op: "add", value: 1 }),
    h("label", {}, "Characters remember"),
    rows(o.memories, [{ key: "npc", ph: "character", list: "dl-npcs" }, { key: "key", ph: "memory key (for conditions)" }, { key: "text", ph: "what they remember", w: "2fr" }], "memory", { npc: "", key: "", text: "" }),
    h("label", {}, "Attitude changes"),
    rows(o.attitude, [{ key: "who", ph: "npc.x or faction.x", list: "dl-who", w: "2fr" }, { key: "delta", ph: "+/-", type: "number" }], "attitude", { who: "", delta: 10 }),
    h("label", {}, `Later consequences (events after N ${dayWord()}s)`),
    rows(o.schedule, [{ key: "event", ph: "event", list: "dl-events", w: "2fr" }, { key: "delay", ph: `${dayWord()}s later`, type: "number" }], "later event", { event: "", delay: 3 }),
    h("label", {}, "Items the player gets (negative = loses)"),
    rows(o.items, [{ key: "item", ph: "item", list: "dl-items", w: "2fr" }, { key: "count", ph: "count", type: "number" }], "item", { item: "", count: 1 }),
    h("div", { class: "grid2" },
      h("div", {}, h("label", {}, "Unlocks quests"), rows(o.unlocks, [{ key: "id", ph: "quest", list: "dl-quests" }], "quest", "")),
      h("div", {}, h("label", {}, "Blocks quests"), rows(o.blocks, [{ key: "id", ph: "quest", list: "dl-quests" }], "quest", ""))),
  );
}

// Editors per type ---------------------------------------------------------------------------------

function renderEditor(type, keepDraft) {
  const box = $("#editor");
  if (!box) return;
  const oldScroll = box.scrollTop;
  box.innerHTML = "";
  refreshDatalists();
  if (!S.sel) {
    box.append(h("div", { class: "muted", style: { padding: "40px" } }, `Pick a ${label(type)} on the left, or make a new one.`));
    return;
  }
  const item = S.world[type].find((x) => x.id === S.sel.id);
  if (!item && !S.draft) { box.append(h("div", { class: "muted" }, "This entry doesn't exist any more.")); return; }
  if (!S.draft || (!keepDraft && !S.dirty)) { S.draft = clone(item); S.draft.__origId = item.id; S.draftBase = clone(item); }
  const d = S.draft;
  const others = othersEditing(type, S.sel.id);
  box.append(h("div", { class: "toolbar", "data-edit-key": `${type}:${S.sel.id}` },
    h("h2", { style: { margin: 0 } }, d.name || d.title || d.id),
    h("span", { class: "chip" }, label(type)),
    others.length ? h("span", { class: "editing-by" }, `${others.join(", ")} editing`) : null,
    h("span", { class: "saved", id: "save-state" }, S.dirty ? "editing…" : "saved"),
    h("button", { class: "small", onclick: () => duplicate(type, d) }, "Duplicate"),
    h("button", { class: "small danger", onclick: () => del(type, S.sel.id) }, "Delete")));
  if (S.remoteBanner) box.append(h("div", { class: "banner" }, `${S.remoteBanner} changed this while you were editing.`,
    h("button", { class: "small", onclick: () => { S.remoteBanner = null; S.dirty = false; S.draft = null; renderEditor(type); } }, "Load their version"),
    h("button", { class: "small", onclick: () => { S.remoteBanner = null; S.dirty = true; saveNow(); renderEditor(type, true); } }, "Keep mine")));
  const form = h("div");
  const realAppend = form.append.bind(form);
  form.append = (...kids) => realAppend(h("div", {}, ...kids)); // skips null, flattens lists
  box.append(form);
  (EDITORS[type] || window.customEditor)(form, d, type);
  box.scrollTop = oldScroll;
  if (window.editorExtras) window.editorExtras(box, type, d);
  if (type === "quests") {
    // where this quest's consequences reach
    box.append(h("div", { class: "card" }, h("h3", {}, "Used by"), usedBy(type, d.__origId || d.id)));
  }
}

function usedBy(type, id) {
  const hits = [];
  const w = S.world;
  const ref = type === "quests" ? `quest.${id}` : type === "events" ? `event.${id}` : id;
  for (const q of w.quests) {
    if ((q.startCondition || "").includes(ref)) hits.push([`quests`, q.id, `${q.name}: start condition`]);
    for (const o of q.outcomes || []) {
      if ((o.unlocks || []).includes(id)) hits.push(["quests", q.id, `${q.name} → ${o.label || o.id}: unlocks it`]);
      if ((o.blocks || []).includes(id)) hits.push(["quests", q.id, `${q.name} → ${o.label || o.id}: blocks it`]);
      if ((o.schedule || []).some((s) => s.event === id)) hits.push(["quests", q.id, `${q.name} → ${o.label || o.id}: schedules it`]);
    }
  }
  for (const e of w.events) if (((e.trigger || {}).condition || "").includes(ref)) hits.push(["events", e.id, `${e.name}: trigger condition`]);
  for (const n of w.npcs) for (const dl of n.dialogue || []) if ((dl.condition || "").includes(ref)) hits.push(["npcs", n.id, `${n.name}: dialogue`]);
  return hits.length ? h("div", {}, hits.map(([t, i, text]) => h("div", {}, h("a", { href: `#${t}/${encodeURIComponent(i)}`, style: { color: "var(--gold)" } }, text)))) : h("div", { class: "muted" }, "Nothing refers to it yet.");
}

async function duplicate(type, d) {
  const copy = clone(d);
  delete copy.__origId;
  copy.id = uniqueId(type, `${copy.id}_copy`);
  if (copy.name) copy.name += " (copy)";
  const r = await api("PUT", `/api/item/${type}`, copy);
  S.world[type].push(r.item);
  go(type, r.item.id);
}

async function del(type, id) {
  if (!confirm(`Delete this ${label(type)}? (Backups of the last 40 saves are kept in data/backups.)`)) return;
  const r = await api("DELETE", `/api/item/${type}/${encodeURIComponent(id)}`);
  pushUndo(r.history);
  S.world[type] = S.world[type].filter((x) => x.id !== id);
  S.dirty = false;
  go(type);
}

const EDITORS = {
  quests(f, d) {
    ensure(d, "objectives"); ensure(d, "outcomes"); ensure(d, "tags");
    f.append(
      h("div", { class: "card" }, h("div", { class: "toolbar" }, h("h3", { style: { margin: 0 } }, "Quest at a glance"), h("span", { class: "chip" }, `${(d.steps || []).length} tracked steps`), h("span", { class: "chip" }, `${(d.outcomes || []).length} outcomes`), Number(d.deadlineDays) > 0 ? h("span", { class: "chip gold" }, `${d.deadlineDays} ${dayWord()} deadline`) : null, h("div", { class: "spacer" }), h("button", { class: "small", onclick: async () => { await syncStoryToBoard(); const card = S.world.board.cards.find((x) => x.link && x.link.type === "quests" && x.link.id === d.id); if (card) { boardSel = card.id; go("board"); renderBoard(); } } }, "Show in storyboard")), h("div", { class: "muted small" }, "Name the quest, add the player steps in order, then define every ending. Use the storyboard to see how it connects to the rest of the story.")),
      h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id (used in conditions)", { mono: true }),
        field(d, "type", "Type", { type: "select", options: ["main", "side", "timed", "world", "sect", "story"] })),
      field(d, "summary", "Starting situation", { type: "textarea" }),
      h("div", { class: "grid4" },
        field(d, "giver", "Given by", { list: "dl-npcs" }), field(d, "location", "Place", { list: "dl-locations" }),
        field(d, "region", "Region"), field(d, "tags", "Tags (comma)", { csv: true })),
      h("div", { class: "card" }, h("h3", {}, "When it starts, and how long the player has"),
        h("div", { class: "grid3" },
          field(d, "startDay", `Earliest ${dayWord()}`, { type: "number" }),
          field(d, "deadlineDays", `Deadline (${dayWord()}s, 0 = none)`, { type: "number", tip: "After this many days the quest resolves with its expired / ignored outcome." }),
          field(d, "locked", "Locked until unlocked", { type: "check" })),
        h("div", { class: "grid2" },
          field(d, "appearDays", `Pops up on these ${dayWord()}s (comma, optional)`, { csv: true, ph: "e.g. 5, 15, 30", tip: "The quest appears on each of these days during a playthrough (with its deadline each time)." }),
          field(d, "repeatEvery", `Comes back every N ${dayWord()}s after it's resolved (0 = no)`, { type: "number" })),
        field(d, "startCondition", "Start condition (optional)", { mono: true, condition: true, ph: 'e.g. refugees > 0 && quest.missing_caravan == "expired"' })),
      h("div", { class: "card" }, h("h3", {}, "Steps (what the player does, in order)"),
        h("div", { class: "muted" }, "Kill X, get the drop from a boss, talk to someone... The game reports them (story:Killed, story:Progress) and the last step finishes the quest."),
        h("datalist", { id: "dl-step-targets" }, ...[...S.world.npcs.map((n) => [n.id, n.name]), ...S.world.items.map((n) => [n.id, n.name]), ...S.world.locations.map((n) => [n.id, n.name])].map(([v, l]) => h("option", { value: v }, l))),
        rows(ensure(d, "steps"), [{ key: "kind", options: ["kill", "talk", "drop", "collect", "reach", "use", "custom"], w: "110px" }, { key: "target", ph: "who / where / what (id)", list: "dl-step-targets", w: "1.2fr" },
          { key: "count", ph: "how many", type: "number", w: "90px" }, { key: "item", ph: "item it drops (drop)", list: "dl-items", w: "1fr" }, { key: "chance", ph: "drop chance (%)", type: "number", percent01: true, w: "120px" }, { key: "text", ph: "text shown (optional)", w: "1.2fr" }],
          "step", { kind: "kill", target: "", count: 1, item: "", chance: "", text: "" }),
        (d.steps || []).length ? h("ol", { class: "steplist" }, d.steps.map((st) => h("li", {}, stepText(st), stepOdds(st)))) : null,
        (d.steps || []).length ? field(d, "completeWith", "When the last step is done, finish with", { type: "select", options: ["", ...(d.outcomes || []).map((o) => o.id)] }) : null),
      h("label", {}, "Objectives (notes; steps above are what the game tracks)"),
      rows(d.objectives, [{ key: "text", ph: "objective" }], "objective", ""),
      h("h2", { style: { marginTop: "22px" } }, "Outcomes"),
      h("div", { class: "muted" }, "Write what happens for each way it can go, including the player doing nothing. Expired = the deadline passed."),
      h("div", {}, d.outcomes.map((o, i) => outcomeCard(d, o, i))),
      h("div", { class: "toolbar" }, ...S.outcomeKinds.map((k) => h("button", { class: "small", onclick: () => {
        d.outcomes.push({ id: uniqueOutcome(d, k), label: k[0].toUpperCase() + k.slice(1), kind: k, description: "", effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], rewards: "" });
        touch(true);
      } }, `+ ${k}`))),
      field(d, "notes", "Notes", { type: "textarea" }),
    );
  },
  events(f, d) {
    if (!d.trigger) d.trigger = { kind: "scheduled" };
    if (!d.outcome) d.outcome = {};
    f.append(
      h("div", { class: "grid2" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true })),
      field(d, "description", "What happens", { type: "textarea" }),
      h("div", { class: "card" }, h("h3", {}, "When it happens"),
        h("div", { class: "grid3" },
          field(d, "trigger.kind", "Trigger", { type: "select", options: ["scheduled", "day", "condition"], rerender: true }),
          d.trigger.kind === "day" ? field(d, "trigger.day", dayWord(), { type: "number" }) : h("div"),
          field(d, "once", "Only once", { type: "check" })),
        d.trigger.kind === "condition" ? field(d, "trigger.condition", "Condition", { mono: true, condition: true, ph: "herb_price >= 140" }) : null,
        d.trigger.kind === "scheduled" ? h("div", { class: "muted" }, "Happens when a quest outcome or another event schedules it (Later consequences).") : null),
      h("div", { class: "card" }, h("h3", {}, "Consequences"), consequences(d.outcome)),
      field(d, "notes", "Notes", { type: "textarea" }),
    );
  },
  variables(f, d) {
    f.append(
      h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id (used in conditions)", { mono: true }),
        field(d, "type", "Type", { type: "select", options: ["number", "bool", "enum", "text"], rerender: true })),
      h("div", { class: "grid4" },
        d.type === "bool" ? field(d, "initial", "Starts as", { type: "check" }) : field(d, "initial", "Starts at", { type: d.type === "number" ? "number" : "text" }),
        d.type === "number" ? field(d, "min", "Min", { type: "number" }) : h("div"),
        d.type === "number" ? field(d, "max", "Max", { type: "number" }) : h("div"),
        field(d, "category", "Category")),
      d.type === "enum" ? field(d, "options", "Options (comma)", { csv: true }) : null,
      field(d, "description", "What it means", { type: "textarea" }),
      h("div", { class: "card" }, h("h3", {}, "Used by"), usedBy("variables", d.__origId || d.id)),
    );
  },
  npcs(f, d) {
    ensure(d, "dialogue");
    f.append(
      h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true }), field(d, "role", "Role")),
      h("div", { class: "grid4" }, field(d, "race", "Race", { list: "dl-races" }), field(d, "faction", "Faction", { list: "dl-factions" }), field(d, "location", "Place", { list: "dl-locations" }), field(d, "attitude", "Attitude to the player at start", { type: "number" })),
      h("div", { class: "grid4" }, field(d, "kind", "Kind", { type: "select", options: ["", "enemy", "boss", "quest giver", "vendor", "trainer", "other"] }), field(d, "level", "Level", { type: "number" }), field(d, "health", "Health", { type: "number" })),
      ["enemy", "boss"].includes(d.kind) || (d.drops || []).length ? h("div", { class: "card" }, h("h3", {}, "Drops"),
        h("div", { class: "muted" }, "Rolled when this NPC dies (story:Killed). Chance 0-1; a quest id = only drops while that quest is active."),
        rows(ensure(d, "drops"), [{ key: "item", ph: "item", list: "dl-items", w: "1.2fr" }, { key: "chance", ph: "chance (%)", type: "number", percent01: true, w: "120px" }, { key: "quest", ph: "only during quest (optional)", list: "dl-quests", w: "1fr" }], "drop", { item: "", chance: 1, quest: "" }),
        (d.drops || []).filter((x) => x.item).map((x) => h("div", { class: "muted" }, `${nameIn("items", x.item)}: ${Math.round((Number(x.chance) || 0) * 1000) / 10}%${x.chance > 0 && x.chance < 1 ? ` (about ${Math.round(1 / x.chance)} kills on average, ${Math.ceil(Math.log(0.1) / Math.log(1 - x.chance))} for 90% of players)` : ""}`))) : null,
      field(d, "description", "Who they are ([[Name]] makes a link)", { type: "textarea" }),
      h("label", {}, "Carries"),
      rows(ensure(d, "items"), [{ key: "id", ph: "item", list: "dl-items" }], "item", ""),
      h("div", { class: "card" }, h("h3", {}, "Sentence"), h("div", {}, npcSentence(d))),
      h("div", { class: "card" }, h("h3", {}, "Dialogue (first line whose condition is true)"),
        rows(d.dialogue, [{ key: "condition", ph: "condition (empty = always)", mono: true, condition: true, w: "1fr" }, { key: "line", ph: "what they say", w: "1.4fr" }], "line", { condition: "", line: "" })),
      h("div", { class: "card" }, h("h3", {}, "Memories other things give them"), memoriesOf(d.__origId || d.id)),
      field(d, "notes", "Notes", { type: "textarea" }),
    );
  },
  races(f, d) {
    ensure(d, "traits");
    f.append(h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true }), field(d, "epithet", "Epithet")),
      field(d, "description", "Description ([[Name]] makes a link)", { type: "textarea" }),
      h("div", { class: "grid2" }, field(d, "passive", "Passive", { type: "textarea", rows: 2 }), field(d, "limitation", "Limitation", { type: "textarea", rows: 2 })),
      h("label", {}, "Traits"), rows(d.traits, [{ key: "t", ph: "trait" }], "trait", ""),
      field(d, "notes", "Notes", { type: "textarea" }),
      h("div", { class: "card" }, h("h3", {}, "Characters of this race"), whoIs("race", d.__origId || d.id)));
  },
  items(f, d) {
    f.append(h("div", { class: "grid4" }, field(d, "name", "Name"), field(d, "id", "Id (item.<id> in conditions)", { mono: true }),
      field(d, "kind", "Category", { type: "select", options: window.itemKinds ? window.itemKinds() : ["pill", "weapon", "armor", "material", "treasure", "technique", "moveset", "fruit", "key", "food", "other"] }), field(d, "grade", "Grade")),
      ["moveset", "technique", "fruit", "weapon"].includes(d.kind) ? field(d, "moves", "Moves it gives (comma; names from Design > Stat database)", { csv: true, list: "dl-moves" }) : null,
      window.itemMovesCard ? window.itemMovesCard(d) : null,
      h("datalist", { id: "dl-moves" }, ...((S.world.meta.combat && S.world.meta.combat.abilities) || []).map((a) => h("option", { value: a.full || a.name })), ...(S.world.abilities || []).map((a) => h("option", { value: a.name }))),
      h("div", { class: "card" }, h("h3", {}, "Where to get it"), h("div", { class: "muted" }, whereFrom(d.__origId || d.id))),
      field(d, "description", "Description ([[Name]] makes a link)", { type: "textarea" }), field(d, "notes", "Notes", { type: "textarea" }),
      h("div", { class: "card" }, h("h3", {}, "Who carries it"), whoIs("items", d.__origId || d.id)));
  },
  lore(f, d) {
    const area = field(d, "body", "Text — select a name and press Link (or type [[Name]]) to underline it", { type: "textarea", rows: 16 });
    const ta = area.querySelector("textarea");
    const preview = h("div", { class: "card lore-preview" });
    const draw = () => { preview.innerHTML = ""; preview.append(h("h3", {}, "Preview"), linked(d.body)); };
    ta.addEventListener("input", draw);
    const linkBtn = h("button", { class: "small", onclick: () => {
      const a = ta.selectionStart, b = ta.selectionEnd;
      if (a === b) return toast("Select a name in the text first");
      ta.value = ta.value.slice(0, a) + "[[" + ta.value.slice(a, b) + "]]" + ta.value.slice(b);
      d.body = ta.value; touch(); draw();
    } }, "Link selected text");
    f.append(h("div", { class: "grid3" }, field(d, "title", "Title"), field(d, "id", "Id", { mono: true }), field(d, "tags", "Tags (comma)", { csv: true })),
      h("div", { class: "toolbar", style: { marginTop: "10px" } }, linkBtn, h("span", { class: "muted" }, "Links go to any character, quest, event, race, item, faction, place or lore page by name.")), area, preview);
    draw();
  },
  factions(f, d) {
    f.append(h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true }), field(d, "attitude", "Attitude to the player at start", { type: "number" })),
      field(d, "description", "Description", { type: "textarea" }), field(d, "notes", "Notes", { type: "textarea" }));
  },
  locations(f, d) {
    f.append(h("div", { class: "grid3" }, field(d, "name", "Name"), field(d, "id", "Id", { mono: true }), field(d, "region", "Region")),
      field(d, "description", "Description", { type: "textarea" }), field(d, "notes", "Notes", { type: "textarea" }));
  },
  notes(f, d) {
    f.append(h("div", { class: "grid3" }, field(d, "title", "Title"), field(d, "id", "Id", { mono: true }), field(d, "tags", "Tags (comma)", { csv: true })),
      field(d, "body", "Note", { type: "textarea", rows: 18 }));
  },
};

function memoriesOf(npcId) {
  const hits = [];
  for (const q of S.world.quests) for (const o of q.outcomes || []) for (const m of o.memories || []) if (m.npc === npcId) hits.push([`#quests/${q.id}`, `${q.name} → ${o.label || o.id}`, m]);
  for (const e of S.world.events) for (const m of (e.outcome || {}).memories || []) if (m.npc === npcId) hits.push([`#events/${e.id}`, e.name, m]);
  if (!hits.length) return h("div", { class: "muted" }, "Nothing makes them remember anything yet.");
  return h("table", {}, hits.map(([href, src, m]) => h("tr", {}, h("td", {}, h("a", { href, style: { color: "var(--gold)" } }, src)), h("td", {}, h("code", {}, `memory.${npcId}.${m.key}`)), h("td", {}, m.text))));
}

function uniqueOutcome(d, base) {
  let n = base, i = 2;
  while (d.outcomes.some((o) => o.id === n)) n = `${base}_${i++}`;
  return n;
}

function outcomeCard(d, o, i) {
  return h("div", { class: `card k-${o.kind}` },
    h("div", { class: "head" },
      h("span", { class: `chip ${o.kind === "completed" ? "jade" : o.kind === "failed" ? "red" : o.kind === "alternative" ? "gold" : "violet"}` }, o.kind),
      h("div", { style: { flex: 1 } }),
      h("button", { class: "small", disabled: i === 0, onclick: () => { d.outcomes.splice(i - 1, 0, d.outcomes.splice(i, 1)[0]); touch(true); } }, "↑"),
      h("button", { class: "small danger", onclick: () => { if (confirm("Remove this outcome?")) { d.outcomes.splice(i, 1); touch(true); } } }, "Remove")),
    h("div", { class: "grid3" }, field(o, "label", "Label"), field(o, "id", "Id (quest.<id> == this)", { mono: true }), field(o, "kind", "Kind", { type: "select", options: S.outcomeKinds, rerender: true })),
    field(o, "description", "What the player did (or didn't)", { type: "textarea", rows: 2 }),
    consequences(o),
    field(o, "rewards", "Rewards", { ph: "money, items, reputation, access" }));
}

// ------------------------------------------------------------------------------------------ links + pages

const LINKABLE = ["npcs", "quests", "events", "races", "items", "factions", "locations", "lore", "variables"];
function nameIn(type, id) { const x = (S.world[type] || []).find((y) => y.id === id); return x ? x.name || x.title || id : id; }
function resolveLink(link) {
  const [a, b] = link.includes(":") ? link.split(":") : [null, link];
  const want = (b || "").toLowerCase();
  for (const type of a ? [a] : LINKABLE) for (const x of S.world[type] || []) if (x.id.toLowerCase() === want || String(x.name || x.title || "").toLowerCase() === want) return { type, id: x.id };
  return null;
}
// Text with [[links]] -> elements; links are underlined and open the page as a pop-up.
function linked(text) {
  const box = h("div", { class: "linked" });
  const parts = String(text || "").split(/(\[\[[^\]]+\]\])/g);
  for (const part of parts) {
    const m = /^\[\[([^\]]+)\]\]$/.exec(part);
    if (!m) { box.append(part); continue; }
    const [target, shown] = m[1].split("|");
    const ref = resolveLink(target.trim());
    box.append(ref ? h("a", { class: "wl", onclick: () => popupPage(ref) }, (shown || target).trim()) : h("span", { class: "wl broken", title: "Nothing has this name yet" }, (shown || target).trim()));
  }
  return box;
}
function mentions(ref) {
  // everything that refers to this entry: by id, by [[link]], or by name in text
  const x = S.world[ref.type].find((y) => y.id === ref.id);
  const name = x ? String(x.name || x.title || "").toLowerCase() : "";
  const hit = (obj) => {
    const t = JSON.stringify(obj).toLowerCase();
    return t.includes(`"${ref.id.toLowerCase()}"`) || t.includes(`.${ref.id.toLowerCase()}`) || (name && t.includes(name));
  };
  const out = { quests: [], lore: [], other: [] };
  for (const type of Object.keys(S.collections)) for (const y of S.world[type]) {
    if (type === ref.type && y.id === ref.id) continue;
    if (!hit(y)) continue;
    (type === "quests" ? out.quests : type === "lore" ? out.lore : out.other).push({ type, item: y });
  }
  return out;
}
function npcSentence(n) {
  const bits = [h("b", {}, n.name || n.id)];
  if (n.race) bits.push(" is a ", linkTo("races", n.race));
  if (n.role) bits.push(`, ${n.race ? "" : "is "}${n.role}`);
  if (n.faction) bits.push(" of ", linkTo("factions", n.faction));
  if (n.location) bits.push(", found in ", linkTo("locations", n.location));
  if ((n.items || []).length) { bits.push(". Carries "); (n.items || []).forEach((it, i) => { if (i) bits.push(", "); bits.push(linkTo("items", it)); }); }
  bits.push(".");
  return h("span", {}, bits);
}
function linkTo(type, id) { return (S.world[type] || []).some((x) => x.id === id) ? h("a", { class: "wl", onclick: () => popupPage({ type, id }) }, nameIn(type, id)) : h("span", { class: "wl broken" }, id); }
function whoIs(field, id) {
  const list = S.world.npcs.filter((n) => (field === "race" ? n.race === id : (n.items || []).includes(id)));
  return list.length ? h("div", {}, list.map((n) => h("div", {}, linkTo("npcs", n.id)))) : h("div", { class: "muted" }, "Nobody yet.");
}

function renderPage(root, ref, inPopup) {
  const x = ref && S.world[ref.type] && S.world[ref.type].find((y) => y.id === ref.id);
  if (!x) { root.append(h("div", { class: "page" }, "Not found.")); return; }
  const m = mentions(ref);
  const text = x.summary || x.description || x.body || "";
  const page = h("div", { class: inPopup ? "" : "page" },
    h("div", { class: "toolbar" }, h("h1", { style: { margin: 0 } }, x.name || x.title || x.id), h("span", { class: "chip gold" }, label(ref.type)),
      h("div", { style: { flex: 1 } }), h("button", { onclick: () => { closePopups(); go(ref.type, ref.id); } }, "Edit")),
    ref.type === "npcs" ? h("div", { class: "card" }, npcSentence(x)) : null,
    x.epithet ? h("div", { class: "muted" }, x.epithet) : null,
    text ? h("div", { class: "card" }, linked(text)) : null,
    ref.type === "races" && (x.passive || x.limitation) ? h("div", { class: "card" }, x.passive ? h("div", {}, h("b", { style: { color: "var(--jade)" } }, "Passive "), x.passive) : null, x.limitation ? h("div", {}, h("b", { style: { color: "var(--red)" } }, "Limitation "), x.limitation) : null) : null,
    ref.type === "quests" ? h("div", { class: "card" }, h("h3", {}, "Outcomes"), (x.outcomes || []).map((o) => h("div", {}, h("span", { class: "chip" }, o.kind), " ", h("b", {}, o.label || o.id), o.description ? " — " : "", o.description ? linked(o.description) : null))) : null,
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h3", {}, `Quests with ${x.name || x.title}`), m.quests.length ? m.quests.map((q) => h("div", {}, linkTo("quests", q.item.id), q.item.giver === ref.id ? h("span", { class: "muted" }, "  (gives it)") : null)) : h("div", { class: "muted" }, "None.")),
      h("div", { class: "card" }, h("h3", {}, `Lore about ${x.name || x.title}`), m.lore.length ? m.lore.map((l) => h("div", {}, linkTo("lore", l.item.id))) : h("div", { class: "muted" }, "None yet."))),
    m.other.length ? h("div", { class: "card" }, h("h3", {}, "Also mentioned in"), m.other.map((o) => h("div", {}, linkTo(o.type, o.item.id), h("span", { class: "muted" }, `  ${label(o.type)}`)))) : null,
    ref.type === "lore" ? null : null);
  root.append(page);
}

function closePopups() { for (const b of document.querySelectorAll(".modal-back")) b.remove(); }
function popupPage(ref) {
  const back = h("div", { class: "modal-back", onclick: (e) => { if (e.target === back) back.remove(); } });
  const box = h("div", { class: "modal", style: { width: "min(860px, 94vw)" } });
  renderPage(box, ref, true);
  box.append(h("div", { class: "toolbar", style: { justifyContent: "flex-end", marginTop: "10px" } },
    h("button", { onclick: () => { closePopups(); go("page", `${ref.type}/${encodeURIComponent(ref.id)}`); } }, "Open as page"), h("button", { onclick: () => back.remove() }, "Close")));
  back.append(box);
  document.body.append(back);
}

// ------------------------------------------------------------------------------------------ problems

function issueRow(i) {
  const [type, rest] = i.where.split(":");
  const id = rest ? rest.split(" ")[0] : null;
  return h("div", { class: `issue ${i.level}`, onclick: () => (S.collections[type] ? go(type, id) : null) },
    h("b", {}, i.level), "  ", h("span", { class: "muted" }, i.where), " — ", i.text);
}

function renderProblems() {
  const order = { error: 0, warning: 1, info: 2 };
  const list = [...S.issues].sort((a, b) => order[a.level] - order[b.level]);
  $("#main").append(h("div", { class: "page" }, h("h1", {}, "Problems"),
    h("div", { class: "muted" }, "Checked on every save: broken references, timed quests the world can't react to, events that can never happen, conditions that don't parse."),
    list.length ? list.map(issueRow) : h("div", { class: "card" }, "No problems found.")));
}

// ------------------------------------------------------------------------------------------ simulator

function renderSimulator() {
  const w = S.world;
  if (!w.plans) w.plans = [];
  if (!S.plan) {
    const saved = w.plans.find((p) => p.id === S.planId) || w.plans[0];
    S.plan = saved ? clone(saved) : { id: "plan_1", name: "New plan", days: 30, choices: {} };
    S.planId = S.plan.id;
  }
  const p = S.plan;
  if (!p.choices) p.choices = {};
  const planSel = h("select", { onchange: (e) => { if (e.target.value === "__new") { S.plan = { id: uniquePlan(), name: "New plan", days: 30, choices: {} }; } else { S.plan = clone(w.plans.find((x) => x.id === e.target.value)); } S.planId = S.plan.id; S.simResult = null; render(); } },
    w.plans.map((x) => h("option", { value: x.id, selected: x.id === p.id }, x.name)), h("option", { value: "__new" }, "+ New plan"));
  const questRows = w.quests.map((q) => {
    const c = p.choices[q.id] || {};
    const sel = h("select", { onchange: (e) => { if (e.target.value) p.choices[q.id] = { outcome: e.target.value, day: Number(dayIn.value) || 0 }; else delete p.choices[q.id]; } },
      h("option", { value: "" }, Number(q.deadlineDays) > 0 ? "— does nothing (expires) —" : "— does nothing —"),
      (q.outcomes || []).filter((o) => o.kind !== "expired" && o.kind !== "ignored").map((o) => h("option", { value: o.id, selected: o.id === c.outcome }, `${o.label || o.id} (${o.kind})`)));
    const dayIn = h("input", { type: "number", value: c.day ?? 0, style: { width: "80px" }, oninput: (e) => { if (p.choices[q.id]) p.choices[q.id].day = Number(e.target.value) || 0; } });
    const repeats = (q.appearDays || []).length > 1 || Number(q.repeatEvery) > 0;
    const every = repeats ? h("label", { style: { margin: 0, display: "flex", gap: "6px", alignItems: "center", textTransform: "none" } },
      h("input", { type: "checkbox", checked: !!c.every, style: { width: "auto" }, onchange: (e) => { if (p.choices[q.id]) p.choices[q.id].every = e.target.checked; } }), "every time it pops up") : null;
    return h("tr", {}, h("td", {}, q.name, Number(q.deadlineDays) > 0 ? h("span", { class: "chip violet", style: { marginLeft: "6px" } }, `${q.deadlineDays}d`) : null,
      repeats ? h("span", { class: "chip gold", style: { marginLeft: "6px" } }, (q.appearDays || []).length ? `pops up ${dayWord()}s ${(q.appearDays || []).join(", ")}` : `every ${q.repeatEvery}d`) : null), h("td", {}, sel, every), h("td", {}, dayIn));
  });
  const page = h("div", { class: "page" },
    h("h1", {}, "Playthrough simulator"),
    h("div", { class: "muted" }, "Pick what the player does (and when). Everything else, they ignore. The world plays forward day by day and is compared with a player who does nothing."),
    h("div", { class: "toolbar", style: { marginTop: "14px" } }, planSel,
      h("input", { value: p.name, style: { width: "200px" }, oninput: (e) => (p.name = e.target.value) }),
      h("label", { style: { margin: 0 } }, `${dayWord()}s`, h("input", { type: "number", value: p.days, style: { width: "80px", marginLeft: "6px" }, oninput: (e) => (p.days = Number(e.target.value) || 30) })),
      h("button", { class: "gold", onclick: runSim }, "▶ Run"),
      h("button", { onclick: savePlan }, "Save plan"),
      h("button", { class: "danger", onclick: deletePlan }, "Delete plan")),
    h("div", { class: "card" }, h("table", {}, h("tr", {}, h("th", {}, "Quest"), h("th", {}, "Player"), h("th", {}, `On ${dayWord()}`)), questRows)),
    h("div", { id: "sim-out" }));
  $("#main").append(page);
  if (S.simResult) showSim();
}

function uniquePlan() { let i = 1; while ((S.world.plans || []).some((p) => p.id === `plan_${i}`)) i++; return `plan_${i}`; }

async function runSim() {
  S.simResult = await api("POST", "/api/simulate", { days: S.plan.days, choices: S.plan.choices });
  showSim();
}

async function savePlan() {
  const plans = clone(S.world.plans || []);
  const i = plans.findIndex((x) => x.id === S.plan.id);
  if (i >= 0) plans[i] = clone(S.plan); else plans.push(clone(S.plan));
  await api("PUT", "/api/plans", { plans });
  S.world.plans = plans;
  toast("Plan saved");
  render();
}

async function deletePlan() {
  if (!confirm("Delete this plan?")) return;
  const plans = (S.world.plans || []).filter((x) => x.id !== S.plan.id);
  await api("PUT", "/api/plans", { plans });
  S.world.plans = plans;
  S.plan = null;
  S.simResult = null;
  render();
}

function nameOf(section, key) {
  const w = S.world;
  const list = { vars: w.variables, quests: w.quests, npcs: w.npcs, factions: w.factions, events: w.events, inventory: w.items }[section] || [];
  const it = list.find((x) => x.id === key);
  return it ? it.name || key : key;
}

function fmtVal(section, key, v) {
  if (section === "quests") {
    const q = S.world.quests.find((x) => x.id === key);
    const o = q && (q.outcomes || []).find((x) => x.id === v);
    return o ? `${o.label || o.id}` : v;
  }
  if (section === "events") return v ? "happened" : "didn't happen";
  return JSON.stringify(v);
}

function showSim() {
  const out = $("#sim-out");
  if (!out) return;
  const r = S.simResult;
  out.innerHTML = "";
  const byDay = {};
  for (const l of r.run.log) (byDay[l.day] = byDay[l.day] || []).push(l);
  const KIND = { action: "Player did", inaction: "Player didn't", event: "World", quest: "Available", warning: "Warning", open: "Open" };
  const log = h("div", { class: "log" }, Object.keys(byDay).map((d) => [
    h("div", { class: "day" }, `${dayWord()} ${d}`),
    byDay[d].map((l) => h("div", { class: `e ${l.kind}` }, h("b", {}, KIND[l.kind] || l.kind), " · ",
      l.ref ? h("a", { href: `#${l.ref.type}/${encodeURIComponent(l.ref.id)}`, style: { color: "inherit" } }, l.text) : l.text,
      l.changes.length ? h("div", { class: "ch" }, l.changes.map((c) => h("div", {}, c))) : null)),
  ]));
  const diff = h("table", {}, h("tr", {}, h("th", {}, "What"), h("th", {}, "With this plan"), h("th", {}, "If the player does nothing")),
    r.diff.map((x) => h("tr", {}, h("td", {}, nameOf(x.section, x.key), h("span", { class: "muted" }, ` (${x.section})`)), h("td", { style: { color: "var(--jade)" } }, fmtVal(x.section, x.key, x.plan)), h("td", { style: { color: "var(--violet)" } }, fmtVal(x.section, x.key, x.nothing)))));
  const f = r.run.final;
  const mem = [];
  for (const [npc, m] of Object.entries(f.memories)) for (const [k, t] of Object.entries(m)) mem.push(h("div", {}, h("b", {}, nameOf("npcs", npc)), " remembers you ", t === true ? k : t));
  out.append(h("div", { class: "grid2" },
    h("div", { class: "card" }, h("h3", {}, "Timeline"), log),
    h("div", {},
      h("div", { class: "card" }, h("h3", {}, `What this plan changes (${r.diff.length})`), r.diff.length ? diff : h("div", { class: "muted" }, "Same as doing nothing.")),
      h("div", { class: "card" }, h("h3", {}, `World at the end (${dayWord()} ${r.run.days})`),
        h("table", {}, Object.entries(f.vars).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("vars", k)), h("td", {}, JSON.stringify(v))))),
        h("h3", { style: { marginTop: "14px" } }, "Quests"),
        h("table", {}, Object.entries(f.quests).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("quests", k)), h("td", {}, fmtVal("quests", k, v))))),
        h("h3", { style: { marginTop: "14px" } }, "Attitudes"),
        h("table", {}, [...Object.entries(f.npcs).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("npcs", k)), h("td", {}, v))), ...Object.entries(f.factions).map(([k, v]) => h("tr", {}, h("td", {}, nameOf("factions", k)), h("td", {}, v)))]),
        h("h3", { style: { marginTop: "14px" } }, "Player's items"),
        Object.keys(f.inventory || {}).length ? h("table", {}, Object.entries(f.inventory).map(([k, v]) => h("tr", {}, h("td", {}, nameIn("items", k)), h("td", {}, v)))) : h("div", { class: "muted" }, "Nothing gained."),
        h("h3", { style: { marginTop: "14px" } }, "Memories"), mem.length ? mem : h("div", { class: "muted" }, "Nobody remembers anything about you.")))));
}

// ------------------------------------------------------------------------------------------ timeline

async function renderTimeline() {
  const w = S.world;
  const plans = w.plans || [];
  const planId = S.tlPlan || (plans.find((p) => p.id === "nothing") || plans[0] || {}).id;
  const plan = plans.find((p) => p.id === planId) || { days: 30, choices: {} };
  const r = await api("POST", "/api/simulate", { days: plan.days, choices: plan.choices });
  const days = r.run.days;
  const px = 34;
  const lanes = [];
  const qs = {}; // quest id -> [windows]
  for (const l of r.run.log) {
    if (!l.ref || l.ref.type !== "quests") continue;
    const list = qs[l.ref.id] || (qs[l.ref.id] = []);
    if (l.kind === "quest") list.push({ start: l.day, end: null, kind: "", label: "" });
    if ((l.kind === "action" || l.kind === "inaction") && list.length) { const s = list[list.length - 1]; s.end = l.day; s.kind = l.kind; s.label = l.text.split("→")[1] || ""; }
  }
  for (const q of w.quests) {
    const wins = qs[q.id] || [];
    lanes.push(h("div", { class: "lane" }, h("div", { class: "lab" }, q.name),
      wins.length ? wins.map((s) => h("div", { class: `bar q ${Number(q.deadlineDays) > 0 ? "timed" : ""}`, title: `available ${dayWord()} ${s.start}${s.end !== null ? `, resolved ${dayWord()} ${s.end}:${s.label}` : ", still open"}`,
        style: { left: `${230 + s.start * px}px`, width: `${Math.max(1, ((s.end ?? days) - s.start)) * px}px`, opacity: s.kind === "inaction" ? 0.6 : 1 }, onclick: () => go("quests", q.id) },
        s.end !== null ? (s.kind === "inaction" ? "✕ " : "✓ ") + s.label.trim() : "open")) : h("div", { class: "muted", style: { position: "absolute", left: "230px", top: "8px" } }, "never available in this plan")));
  }
  const evDays = {};
  for (const l of r.run.log) if (l.kind === "event" && l.ref) evDays[l.ref.id] = l.day;
  for (const e of w.events) {
    lanes.push(h("div", { class: "lane" }, h("div", { class: "lab", style: { color: "var(--gold)" } }, e.name),
      evDays[e.id] !== undefined ? h("div", { class: "bar ev", title: `${dayWord()} ${evDays[e.id]}`, style: { left: `${230 + evDays[e.id] * px}px` }, onclick: () => go("events", e.id) }) : h("div", { class: "muted", style: { position: "absolute", left: "230px", top: "8px" } }, "doesn't happen in this plan")));
  }
  const axis = h("div", { class: "axis" });
  for (let d = 0; d <= days; d += days > 60 ? 5 : 1) axis.append(h("div", { class: "tick", style: { left: `${230 + d * px}px` } }, d));
  const main = $("#main");
  main.innerHTML = "";
  main.append(h("div", { class: "page", style: { maxWidth: "none" } },
    h("h1", {}, "Timeline"),
    h("div", { class: "toolbar" }, h("span", { class: "muted" }, "Played out for plan:"),
      h("select", { onchange: (e) => { S.tlPlan = e.target.value; renderTimeline(); } }, plans.map((p) => h("option", { value: p.id, selected: p.id === planId }, p.name))),
      h("span", { class: "muted" }, "Bars: from when a quest is available until it's done (✓) or runs out of time (✕). Dots: events.")),
    h("div", { class: "tl", style: { width: `${260 + (days + 1) * px}px` } }, axis, lanes)));
}

// ------------------------------------------------------------------------------------------ pan/zoom canvas helper

function panZoom(canvas, layer, state, onChange, signal, limits) {
  canvas.style.touchAction = "none";
  if (!signal) { if (canvas._pz) canvas._pz.abort(); canvas._pz = new AbortController(); signal = canvas._pz.signal; }
  const apply = () => { layer.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.z})`; if (onChange) onChange(); };
  apply();
  let pan = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.target !== canvas && !e.target.classList.contains("layer") && e.target.tagName !== "svg") return;
    e.preventDefault(); // dragging the background pans; it mustn't highlight text
    pan = { x: e.clientX - state.x, y: e.clientY - state.y };
    canvas.classList.add("panning");
  });
  window.addEventListener("pointermove", (e) => { if (pan) { state.x = e.clientX - pan.x; state.y = e.clientY - pan.y; apply(); } }, { signal });
  window.addEventListener("pointerup", () => { pan = null; canvas.classList.remove("panning"); }, { signal });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.min((limits && limits.max) || 2.5, Math.max((limits && limits.min) || 0.25, state.z * (e.deltaY < 0 ? (limits && limits.step) || 1.1 : 1 / ((limits && limits.step) || 1.1))));
    state.x = mx - ((mx - state.x) * z) / state.z;
    state.y = my - ((my - state.y) * z) / state.z;
    state.z = z;
    apply();
  }, { passive: false });
}

// ------------------------------------------------------------------------------------------ consequence map

const graphView = { x: 30, y: 80, z: 0.9, filter: { quests: true, events: true, variables: true, npcs: true, factions: true } };

async function renderGraph() {
  const g = await api("GET", "/api/graph");
  const main = $("#main");
  main.innerHTML = "";
  const canvas = h("div", { class: "canvas" });
  const layer = h("div", { class: "layer" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  layer.append(svg);
  canvas.append(layer);
  main.append(canvas); // in the page first, so boxes can be measured
  const COLS = { npcs: 0, factions: 0, quests: 1, events: 2, variables: 3 };
  const colX = [0, 300, 620, 940];
  const counts = [0, 0, 0, 0];
  const pos = {};
  const nodes = g.nodes.filter((n) => graphView.filter[n.type]).sort((a, b) => a.type.localeCompare(b.type) || a.label.localeCompare(b.label));
  for (const n of nodes) {
    const c = COLS[n.type];
    pos[n.key] = { x: colX[c], y: counts[c]++ * 46 };
    const el = h("div", { class: `gnode ${n.type}`, style: { left: `${pos[n.key].x}px`, top: `${pos[n.key].y}px` }, "data-key": n.key, onclick: () => go(n.type, n.id) }, n.label);
    el.addEventListener("mouseenter", () => highlight(n.key));
    el.addEventListener("mouseleave", () => highlight(null));
    layer.append(el);
    pos[n.key].w = el.offsetWidth;
  }
  const edges = g.edges.filter((e) => pos[e.from] && pos[e.to]);
  const COLORS = { effect: "#6fbfa0", memory: "#b59cff", attitude: "#d0614f", schedule: "#d8b46a", unlock: "#6fa8d6", block: "#d0614f", condition: "#5b606b", gives: "#8c8f96" };
  const paths = edges.map((e) => {
    const a = pos[e.from], b = pos[e.to];
    const x1 = a.x + (a.w || 160), y1 = a.y + 14, x2 = b.x, y2 = b.y + 14;
    const mid = (x1 + x2) / 2;
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", x2 > x1 ? `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}` : `M${x1},${y1} C${x1 + 120},${y1} ${x2 - 120},${y2} ${x2},${y2}`);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", COLORS[e.kind] || "#666");
    p.setAttribute("stroke-width", "1.6");
    p.setAttribute("opacity", "0.55");
    if (e.kind === "condition") p.setAttribute("stroke-dasharray", "4 4");
    const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
    t.textContent = e.label;
    p.append(t);
    svg.append(p);
    return { e, p };
  });
  function highlight(key) {
    const near = new Set([key]);
    for (const { e } of paths) if (e.from === key || e.to === key) { near.add(e.from); near.add(e.to); }
    for (const el of layer.querySelectorAll(".gnode")) { el.classList.toggle("dim", !!key && !near.has(el.dataset.key)); el.classList.toggle("hot", el.dataset.key === key); }
    for (const { e, p } of paths) {
      const on = !key || e.from === key || e.to === key;
      p.setAttribute("opacity", key ? (on ? "1" : "0.05") : "0.55");
      p.setAttribute("stroke-width", key && on ? "2.6" : "1.6");
    }
  }
  const filters = h("div", { class: "toolbar", style: { position: "absolute", top: "12px", left: "12px", background: "#0b0d12dd", padding: "8px 10px", borderRadius: "8px", zIndex: 3 } },
    Object.keys(graphView.filter).map((t) => h("label", { style: { margin: "0 6px", display: "flex", gap: "4px", alignItems: "center", textTransform: "none" } },
      h("input", { type: "checkbox", checked: graphView.filter[t], style: { width: "auto" }, onchange: (e) => { graphView.filter[t] = e.target.checked; renderGraph(); } }), LABELS[t] || t)));
  canvas.append(filters, h("div", { class: "hint" }, "Hover a box to see what it touches · click to open · drag to pan · scroll to zoom. Green = changes a value, gold = later event, blue = unlocks, red = attitude/blocks, violet = memory, dashed = condition."));
  panZoom(canvas, layer, graphView);
}

// ------------------------------------------------------------------------------------------ storyboard

const boardView = { x: 40, y: 40, z: 1 };
let boardDragging = false;
let boardSel = null, linkFrom = null;

function saveBoard() { return api("PUT", "/api/board", S.world.board).then((r) => pushUndo(r.history)).catch((e) => toast(`Board save failed: ${e.message}`)); }

async function syncStoryToBoard() {
  if (S.role === "viewer") return toast("Viewers can't change the storyboard");
  const b = S.world.board;
  b.cards = b.cards || []; b.links = b.links || [];
  const existing = new Map(b.cards.filter((c) => c.link && c.link.type && c.link.id).map((c) => [`${c.link.type}:${c.link.id}`, c]));
  const referenced = { npcs: new Set(), items: new Set(), locations: new Set() };
  for (const q of S.world.quests || []) {
    if (q.giver) referenced.npcs.add(q.giver);
    for (const st of q.steps || []) {
      if (["kill", "talk", "drop"].includes(st.kind) && st.target) referenced.npcs.add(st.target);
      if (["drop", "collect", "use"].includes(st.kind) && st.item) referenced.items.add(st.item);
      if (st.kind === "reach" && st.target) referenced.locations.add(st.target);
    }
  }
  const sources = [
    ...["npcs", "items", "locations"].flatMap((type) => [...referenced[type]].map((id) => ({ type, item: (S.world[type] || []).find((x) => x.id === id) })).filter((x) => x.item)),
    ...(S.world.quests || []).map((item) => ({ type: "quests", item })),
    ...(S.world.events || []).map((item) => ({ type: "events", item })),
  ];
  const colOf = (type) => type === "events" ? 2 : type === "quests" ? 1 : 0;
  const slots = [0, 0, 0];
  for (const c of b.cards) if (c.link && c.link.type) slots[colOf(c.link.type)] = Math.max(slots[colOf(c.link.type)], Math.floor((Number(c.y) || 0) / 170) + 1);
  const byKey = new Map(existing), beforeCards = b.cards.length, beforeLinks = b.links.length;
  for (const { type, item } of sources) {
    const key = `${type}:${item.id}`;
    if (byKey.has(key)) continue;
    const id = `story_${type}_${slugify(item.id)}`;
    const col = colOf(type), x = 80 + col * 330, y = 110 + slots[col]++ * 170;
    const text = type === "quests"
      ? `${item.name}\n${item.type || "quest"}${Number(item.deadlineDays) > 0 ? ` · ${item.deadlineDays} day deadline` : ""}${(item.steps || []).length ? `\n${item.steps.length} steps` : ""}`
      : type === "events" ? `${item.name}\n${(item.trigger || {}).kind || "event"}${(item.trigger || {}).day !== undefined ? ` · day ${(item.trigger || {}).day}` : ""}`
      : `${item.name}\n${type === "npcs" ? item.kind || "character" : type === "locations" ? "place" : item.rarity || "item"}`;
    let uniqueId = id, n = 2; while (b.cards.some((c) => c.id === uniqueId)) uniqueId = `${id}_${n++}`;
    const card = { id: uniqueId, x, y, w: 240, text, color: type === "events" ? "jade" : type === "quests" ? (item.type === "timed" ? "red" : "gold") : type === "npcs" ? "violet" : "blue", link: { type, id: item.id } };
    b.cards.push(card); byKey.set(key, card);
  }
  const edge = (from, to, label) => {
    const a = byKey.get(from), z = byKey.get(to);
    if (a && z && a.id !== z.id && !b.links.some((l) => l.from === a.id && l.to === z.id && l.label === label)) b.links.push({ from: a.id, to: z.id, label });
  };
  for (const q of S.world.quests || []) {
    const from = `quests:${q.id}`;
    if (q.giver) edge(from, `npcs:${q.giver}`, "given by");
    for (const st of q.steps || []) {
      const count = Number(st.count) > 1 ? ` ×${st.count}` : "";
      if (["kill", "talk", "drop"].includes(st.kind) && st.target) edge(from, `npcs:${st.target}`, `${st.kind}${count}`);
      if (["collect", "use"].includes(st.kind) && st.item) edge(from, `items:${st.item}`, `${st.kind}${count}`);
      if (st.kind === "drop" && st.target && st.item) edge(`npcs:${st.target}`, `items:${st.item}`, `${st.chance !== "" && st.chance !== undefined ? `${Math.round(Number(st.chance) * 100)}% ` : ""}drop`);
      if (st.kind === "reach" && st.target) edge(from, `locations:${st.target}`, "go to");
    }
    for (const o of q.outcomes || []) {
      const label = o.label || o.id || "outcome";
      for (const id of o.unlocks || []) edge(from, `quests:${id}`, `${label}: unlocks`);
      for (const id of o.blocks || []) edge(from, `quests:${id}`, `${label}: blocks`);
      for (const s of o.schedule || []) edge(from, `events:${s.event}`, `${label}: event${Number(s.delay) ? ` +${s.delay}d` : ""}`);
    }
    for (const [, dependency] of String(q.startCondition || "").matchAll(/quest\.([a-zA-Z0-9_-]+)/g)) edge(`quests:${dependency}`, from, "required by condition");
  }
  for (const ev of S.world.events || []) for (const [, dependency] of String((ev.trigger || {}).condition || "").matchAll(/quest\.([a-zA-Z0-9_-]+)/g)) edge(`quests:${dependency}`, `events:${ev.id}`, "condition");
  const addedCards = b.cards.length - beforeCards, addedLinks = b.links.length - beforeLinks;
  if (!addedCards && !addedLinks) return toast("Storyboard already has all quests, events, and their links");
  await saveBoard();
  renderBoard();
  toast(`Added ${addedCards} story cards and ${addedLinks} quest links`);
}
function fitStoryboard() {
  const cards = S.world.board.cards || [];
  if (!cards.length) { boardView.x = 40; boardView.y = 40; boardView.z = 1; return renderBoard(); }
  const canvas = document.querySelector(".canvas"), width = canvas && canvas.clientWidth || 800, height = canvas && canvas.clientHeight || 600;
  const minX = Math.min(...cards.map((c) => Number(c.x) || 0)), minY = Math.min(...cards.map((c) => Number(c.y) || 0));
  const maxX = Math.max(...cards.map((c) => (Number(c.x) || 0) + (Number(c.w) || 220))), maxY = Math.max(...cards.map((c) => (Number(c.y) || 0) + 130));
  const scaleX = (width - 64) / Math.max(1, maxX - minX), scaleY = (height - 130) / Math.max(1, maxY - minY);
  boardView.z = Math.max(0.25, Math.min(1.25, scaleX, scaleY));
  boardView.x = (width - (maxX - minX) * boardView.z) / 2 - minX * boardView.z;
  boardView.y = 100 - minY * boardView.z;
  renderBoard();
}

// Window listeners that belong to one drawing (a canvas, a set of pins): drawing again removes the old ones.
function scopeSignal(name) {
  window.__scopes = window.__scopes || {};
  if (window.__scopes[name]) window.__scopes[name].abort();
  window.__scopes[name] = new AbortController();
  return window.__scopes[name].signal;
}
let boardListeners = null; // one set of window listeners per drawn board (the old set is removed on redraw)
function deleteBoardCard(id) {
  const b = S.world.board;
  if (!id || !b.cards.some((x) => x.id === id)) return;
  if (localStorage.getItem("fw-confirm-delete") !== "0" && !confirm("Delete this card?")) return;
  b.cards = b.cards.filter((x) => x.id !== id);
  b.links = b.links.filter((l) => l.from !== id && l.to !== id);
  if (boardSel === id) boardSel = null;
  saveBoard(); renderBoard();
  toast("Card deleted (Ctrl+Z brings it back)");
}
function renderBoard() {
  const main = $("#main");
  main.innerHTML = "";
  if (boardListeners) boardListeners.abort();
  boardListeners = new AbortController();
  const signal = boardListeners.signal;
  const b = S.world.board;
  window.addEventListener("keydown", (e) => {
    if (S.view !== "board" || !boardSel) return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement && document.activeElement.tagName) || document.querySelector(".modal-back")) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteBoardCard(boardSel); }
  }, { signal });
  const canvas = h("div", { class: "canvas" });
  const layer = h("div", { class: "layer" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
  marker.setAttribute("id", "story-arrow"); marker.setAttribute("markerWidth", "8"); marker.setAttribute("markerHeight", "8"); marker.setAttribute("refX", "7"); marker.setAttribute("refY", "4"); marker.setAttribute("orient", "auto"); marker.setAttribute("markerUnits", "strokeWidth");
  const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
  arrow.setAttribute("d", "M0,0 L8,4 L0,8 z"); arrow.setAttribute("fill", "#d8b46a"); marker.append(arrow); defs.append(marker); svg.append(defs);
  layer.append(svg);
  canvas.append(layer);
  const els = {};
  const drawLinks = () => {
    svg.replaceChildren(defs);
    for (const l of b.links) {
      const a = b.cards.find((c) => c.id === l.from), z = b.cards.find((c) => c.id === l.to);
      if (!a || !z) continue;
      const ax = a.x + (a.w || 220), ay = a.y + 30, zx = z.x, zy = z.y + 30;
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const mid = (ax + zx) / 2;
      p.setAttribute("d", `M${ax},${ay} C${mid},${ay} ${mid},${zy} ${zx},${zy}`);
      p.setAttribute("fill", "none"); p.setAttribute("stroke", "#d8b46a"); p.setAttribute("stroke-width", "2"); p.setAttribute("opacity", "0.7");
      p.setAttribute("marker-end", "url(#story-arrow)");
      svg.append(p);
      if (l.label) {
        const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
        t.setAttribute("x", mid); t.setAttribute("y", (ay + zy) / 2 - 6); t.setAttribute("fill", "#c9c2b2"); t.setAttribute("font-size", "12"); t.setAttribute("text-anchor", "middle");
        t.textContent = l.label;
        svg.append(t);
      }
    }
  };
  for (const c of b.cards) {
    const el = h("div", { class: `bcard ${c.color || "gold"} ${boardSel === c.id ? "sel" : ""}`, style: { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w || 220}px` }, role: "button", tabindex: "0", "aria-label": `${String(c.text || "Storyboard card").replace(/\s+/g, " ").slice(0, 120)}. Press Enter to edit.` , onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); boardSel = c.id; editCard(c); } } },
      h("div", { class: "txt" }, c.text),
      c.link ? h("div", { class: "lnk", onclick: (e) => { e.stopPropagation(); go(c.link.type, c.link.id); } }, `→ ${label(c.link.type)}: ${nameIn(c.link.type, c.link.id) || c.link.id}`) : null);
    els[c.id] = el;
    let drag = null;
    el.addEventListener("pointerdown", (e) => {
      if (e.target.classList.contains("lnk")) return;
      e.stopPropagation();
      e.preventDefault(); // no text highlighting while dragging
      if (linkFrom && linkFrom !== c.id) {
        const lab = prompt("Label for this arrow (optional)", "") ?? "";
        b.links.push({ from: linkFrom, to: c.id, label: lab });
        linkFrom = null;
        saveBoard();
        return renderBoard();
      }
      boardSel = c.id;
      for (const x of layer.querySelectorAll(".bcard")) x.classList.remove("sel");
      el.classList.add("sel");
      drag = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y };
      boardDragging = true;
    });
    window.addEventListener("pointermove", (e) => {
      if (!drag) return;
      c.x = Math.round(drag.cx + (e.clientX - drag.x) / boardView.z);
      c.y = Math.round(drag.cy + (e.clientY - drag.y) / boardView.z);
      el.style.left = `${c.x}px`; el.style.top = `${c.y}px`;
      drawLinks();
    }, { signal });
    window.addEventListener("pointerup", () => { if (drag) { const moved = c.x !== drag.cx || c.y !== drag.cy; drag = null; boardDragging = false; if (moved) saveBoard(); } }, { signal });
    el.addEventListener("dblclick", () => editCard(c));
    layer.append(el);
  }
  drawLinks();
  const toolbar = h("div", { class: "toolbar", style: { position: "absolute", top: "12px", left: "12px", maxWidth: "calc(100% - 24px)", flexWrap: "wrap", zIndex: 3, background: "#0b0d12dd", padding: "8px", borderRadius: "8px" } },
    h("button", { class: "gold", onclick: () => {
      const id = `c${Date.now().toString(36)}`;
      b.cards.push({ id, x: Math.round((200 - boardView.x) / boardView.z), y: Math.round((140 - boardView.y) / boardView.z), w: 220, text: "New card", color: "gold", link: null });
      boardSel = id; saveBoard(); renderBoard();
    } }, "+ Card"),
    h("button", { class: "gold", disabled: S.role === "viewer", onclick: syncStoryToBoard }, "Sync quests and events"),
    h("button", { onclick: fitStoryboard }, "Fit story"),
    h("button", { onclick: () => { if (!boardSel) return toast("Select a card first"); linkFrom = boardSel; toast("Now click the card the arrow goes to"); } }, "→ Arrow from selected"),
    h("button", { onclick: () => { const c = b.cards.find((x) => x.id === boardSel); if (c) editCard(c); } }, "Edit"),
    h("button", { class: "danger", onclick: () => { if (!boardSel) return toast("Click a card first, then Delete (or press the Delete key)"); deleteBoardCard(boardSel); } }, "Delete"),
    h("button", { onclick: () => { const lab = prompt("Remove arrows touching the selected card? Type yes"); if (lab === "yes" && boardSel) { b.links = b.links.filter((l) => l.from !== boardSel && l.to !== boardSel); saveBoard(); renderBoard(); } } }, "Clear arrows"));
  canvas.append(toolbar, h("div", { class: "hint" }, "Sync quests and events to make a starting map. Select a card and use Edit; drag cards or the background to arrange the story. Scroll to zoom."));
  main.append(canvas);
  panZoom(canvas, layer, boardView, null, signal);
}

function editCard(c) {
  const types = ["", "quests", "events", "npcs", "factions", "locations", "variables", "notes"];
  const txt = h("textarea", { rows: 6 }); txt.value = c.text || "";
  const color = h("select", {}, ["gold", "jade", "red", "blue", "violet"].map((x) => h("option", { value: x, selected: x === c.color }, x)));
  const width = h("input", { type: "number", value: c.w || 220 });
  const ltype = h("select", {}, types.map((t) => h("option", { value: t, selected: c.link && c.link.type === t }, t ? label(t) : "— no link —")));
  const lid = h("select", {}, h("option", { value: "" }, "Choose an entry"));
  const fillDl = () => { lid.innerHTML = ""; lid.append(h("option", { value: "" }, ltype.value ? "Choose an entry" : "No link"), ...(ltype.value ? (S.world[ltype.value] || []).map((x) => h("option", { value: x.id }, x.name || x.title || x.id)) : [])); lid.value = c.link && c.link.type === ltype.value ? c.link.id : ""; };
  ltype.onchange = fillDl; fillDl();
  modal("Storyboard card", [h("label", {}, "Story beat / description", txt), h("div", { class: "grid3" }, h("label", {}, "Colour", color), h("label", {}, "Width", width), h("label", {}, "Link to", ltype)), h("label", {}, "Linked entry", lid)], () => {
    c.text = txt.value; c.color = color.value; c.w = Number(width.value) || 220;
    c.link = ltype.value && lid.value ? { type: ltype.value, id: lid.value } : null;
    saveBoard(); renderBoard();
  });
}

function modal(title, body, onOk, okText = "Save") {
  const back = h("div", { class: "modal-back", onclick: (e) => { if (e.target === back) back.remove(); } });
  back.append(h("div", { class: "modal" }, h("h2", {}, title), body,
    h("div", { class: "toolbar", style: { marginTop: "16px", justifyContent: "flex-end" } },
      h("button", { onclick: () => back.remove() }, "Close"),
      onOk ? h("button", { class: "gold", onclick: () => { onOk(); back.remove(); } }, okText) : null)));
  document.body.append(back);
}

// ------------------------------------------------------------------------------------------ share / export / help

async function openShare() {
  if (!S.host) {
    const name = h("input", { value: S.me.name });
    const username = h("input", { maxlength: 24, autocomplete: "username", placeholder: "3–24 letters, numbers, . _ -" });
    const password = h("input", { type: "password", maxlength: 128, autocomplete: "new-password", placeholder: "At least 10 characters" });
    return modal("You", [h("p", { class: "muted" }, "Your account is stored on the host's Fatewright PC. Sign in with the current session code on a new device to keep this approved identity and team."), h("label", {}, "Your name", name), h("h3", {}, "Save your account"), h("label", {}, "Username", username), h("label", {}, "Password", password),
      h("button", { class: "small", onclick: async () => { try { const r = await api("POST", "/api/account/claim", { username: username.value, password: password.value }); toast(`Account ${r.username} saved for this game`); username.value = ""; password.value = ""; } catch (e) { toast(e.message); } } }, "Save account")], () => {
      S.me.name = name.value.trim() || "Guest"; localStorage.setItem("kl-name", S.me.name); sendPresence();
    });
  }
  const s = await api("GET", "/api/share");
  const name = h("input", { value: S.me.name });
  modal("Share this world", [
    h("p", {}, "Friends edit the same world with you, live. Each change shows on every screen and saves to this PC."),
    h("h3", {}, "Session code"),
    h("div", { style: { fontFamily: "var(--mono)", fontSize: "34px", color: "var(--bright)", letterSpacing: ".2em" } }, s.code),
    h("div", { class: "muted" }, "A new code is made every time you start the app, so old codes stop working."),
    h("h3", { style: { marginTop: "16px" } }, "Same Wi-Fi / network"),
    s.addresses.length ? s.addresses.map((a) => h("div", {}, h("code", {}, a))) : h("div", { class: "muted" }, "No network address found."),
    h("div", { class: "muted" }, "Send one of these addresses and the code. The first time, Windows may ask to allow Node.js on private networks: allow it."),
    h("h3", { style: { marginTop: "16px" } }, "Over the internet"),
    h("ol", { class: "muted" },
      h("li", {}, "Easiest: a tunnel. Install Cloudflare's free cloudflared, then run ", h("code", {}, `cloudflared tunnel --url http://localhost:${s.port}`), " and send your friend the https address it prints, plus the code."),
      h("li", {}, `Or forward port ${s.port} on your router to this PC and send your public IP.`),
      h("li", {}, "Anyone with the address AND the code can edit. Close the app (or the tunnel) to stop sharing.")),
    h("label", {}, "Your name (shown to friends)", name),
  ], () => { S.me.name = name.value.trim() || "Host"; localStorage.setItem("kl-name", S.me.name); sendPresence(); });
}

function download(name, text, type) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}

function renderExport() {
  const file = h("input", { type: "file", accept: ".json" });
  $("#main").append(h("div", { class: "page" }, h("h1", {}, "Export / import"),
    h("div", { class: "card" }, h("h3", {}, "For the Roblox game"),
      h("p", { class: "muted" }, "StoryData.luau: every quest, outcome, event, world value, character, faction and place as one Luau module. Put it in ReplicatedStorage; the game's story system reads it."),
      h("button", { class: "gold", onclick: async () => download("StoryData.luau", await api("GET", "/api/export/luau"), "text/plain") }, "Download StoryData.luau")),
    h("div", { class: "card" }, h("h3", {}, "Backup"),
      h("p", { class: "muted" }, "The whole world as JSON. The app also keeps the last 40 saves in data/backups."),
      h("button", { onclick: async () => download(`${slugify(S.world.meta.name)}.json`, await api("GET", "/api/export/json"), "application/json") }, "Download world.json")),
    S.host ? h("div", { class: "card" }, h("h3", {}, "Import"), h("p", { class: "muted" }, "Replace the whole world with a Fatewright JSON file (the current one is backed up first)."), file,
      h("button", { class: "danger", style: { marginTop: "8px" }, onclick: async () => {
        const f = file.files[0];
        if (!f || !confirm("Replace the whole world with this file?")) return;
        await api("POST", "/api/import", JSON.parse(await f.text()));
        toast("Imported");
      } }, "Import")) : null));
}

function renderHelp() {
  $("#main").append(h("div", { class: "page help" }, h("h1", {}, "Help"),
    h("h3", {}, "The idea"),
    h("p", {}, "Every quest says what happens when the player completes it, fails it, finds another way, or does nothing. A quest with a deadline resolves with its ", h("b", {}, "expired"), " outcome when time runs out, so the world changes even when the player is busy elsewhere."),
    h("h3", {}, "Outcomes change the world"),
    h("ul", {}, h("li", {}, "World changes: set or add to a world value, or a character's / faction's attitude."), h("li", {}, "Memories: a character remembers something (usable in conditions as ", h("code", {}, "memory.<character>.<key>"), ")."),
      h("li", {}, "Later consequences: an event N days later (a raid 7 days after ignoring a plea)."), h("li", {}, "Unlocks / blocks other quests.")),
    h("h3", {}, "Conditions"),
    h("p", {}, "Used for quest start conditions, event triggers and dialogue. Red border = it doesn't parse (hover for why)."),
    h("ul", {},
      h("li", {}, h("code", {}, "willowmere_safety < 3"), " — a world value"),
      h("li", {}, h("code", {}, 'quest.missing_caravan == "expired"'), " — a quest's result (not_started, active, blocked, or an outcome id)"),
      h("li", {}, h("code", {}, "memory.elder_mo.saved_caravan"), " — a character's memory"),
      h("li", {}, h("code", {}, "npc.elder_mo >= 20"), ", ", h("code", {}, "faction.azure_sect > 0"), " — attitudes"),
      h("li", {}, h("code", {}, "event.bandit_raid"), " — an event happened · ", h("code", {}, "day >= 10")),
      h("li", {}, "Combine with ", h("code", {}, "&& || ! ( )"), " or ", h("code", {}, "and or not"), ".")),
    h("h3", {}, "Testing"),
    h("p", {}, "Simulator: choose what the player does and when; everything else they ignore. See the day-by-day timeline and what differs from a player who does nothing. Timeline shows a saved plan as bars. Consequence map shows what touches what. Problems lists mistakes."),
    h("h3", {}, "Working together"),
    h("p", {}, "Share (top right) shows a code and your address. Friends open the address, type the code, and edit live. You see who is online and who is editing what. Edits save on their own a moment after typing stops (", h("span", { class: "kbd" }, "Ctrl+S"), " saves now)."),
    h("h3", {}, "Claude"),
    h("p", {}, "Claude can read and edit this world, run simulations and check problems through the Fatewright connection (mcp.js). Its edits appear live, marked “Claude”.")));
}

boot();

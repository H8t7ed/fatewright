// Fatewright app, part 3: projects (one per game, each with many places), the place filter, and
// Game quests (what the Studio plugin or a folder scan found in the game, how it was read, and links back
// to the script). Uses the helpers in app.js / app2.js (S, h, api, render, go, toast, V, page).
"use strict";

const ago = (t) => {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};
const places = () => (S.world.meta.places || []);
const placeName = (id) => { const p = places().find((x) => String(x.placeId) === String(id)); return p ? p.name : id ? `Place ${id}` : ""; };
S.placeFilter = localStorage.getItem("fw-place") || "";

// ============================================================================ projects

V.projects = async () => {
  const main = $("#main");
  const box = page(h("h1", {}, "Projects"), h("div", { class: "muted" }, "One project per game. A project can hold every place of that game (menu, hub, worlds...). Friends and the Studio plugin work in the open project."));
  main.append(box);
  let r;
  try { r = await api("GET", "/api/projects"); } catch (e) { box.append(h("div", { class: "error" }, e.message)); return; }
  const showArchived = S.showArchived;
  const open = async (id) => { await api("POST", "/api/projects/open", { id }); await afterSwitch(); toast("Project opened"); };
  const list = h("div", { class: "projects" });
  for (const p of r.list.filter((x) => showArchived || !x.archived)) {
    const cur = p.id === r.current;
    list.append(h("div", { class: `card ${cur ? "k-completed" : ""}` },
      h("div", { class: "head" }, h("h3", { style: { margin: 0 } }, p.name), cur ? h("span", { class: "chip jade" }, "open") : null, p.archived ? h("span", { class: "chip" }, "archived") : null,
        h("div", { class: "spacer" }),
        S.host && !cur ? h("button", { class: "gold", onclick: () => open(p.id) }, "Open") : null,
        S.host ? h("button", { onclick: async () => { const name = prompt("Name for the copy", `${p.name} copy`); if (!name) return; await api("POST", "/api/projects", { name, from: p.id, open: false }); render(); } }, "Duplicate") : null,
        S.host && !cur ? h("button", { onclick: async () => { await api("POST", "/api/projects/archive", { id: p.id, archived: !p.archived }); render(); } }, p.archived ? "Unarchive" : "Archive") : null),
      h("div", { class: "muted", style: { marginTop: "6px" } },
        `${p.quests} quests · ${p.places.length ? p.places.map((x) => x.name || x.placeId).join(", ") : "no places linked yet"} · changed ${ago(p.changed)}`)));
  }
  box.append(list);
  if (r.list.some((x) => x.archived)) box.append(h("label", { class: "muted" }, h("input", { type: "checkbox", checked: showArchived, onchange: (e) => { S.showArchived = e.target.checked; render(); } }), " Show archived"));

  if (S.host) {
    const name = h("input", { placeholder: "Game name, e.g. Transcendence" });
    const from = h("select", {}, h("option", { value: "blank" }, "Empty"), h("option", { value: "example" }, "The example world"),
      ...r.list.map((p) => h("option", { value: p.id }, `A copy of ${p.name}`)));
    box.append(h("div", { class: "card" }, h("h3", {}, "New game"),
      h("div", { class: "grid3" }, h("label", {}, "Name", name), h("label", {}, "Start from", from),
        h("div", { style: { alignSelf: "end" } }, h("button", { class: "gold", onclick: async () => {
          if (!name.value.trim()) return toast("Give the game a name");
          await api("POST", "/api/projects", { name: name.value.trim(), from: from.value });
          await afterSwitch();
          toast("New project created and opened");
        } }, "Create and open")))));
  }

  // places of the open project
  const w = S.world;
  const rows = h("div");
  const fillPlaces = () => {
    rows.innerHTML = "";
    if (!places().length) rows.append(h("div", { class: "muted" }, "No places yet. Open a place of this game in Studio: the Fatewright plugin asks which project it belongs to and adds it here. Or add one by hand below."));
    for (const pl of places()) {
      rows.append(h("div", { class: "row", style: { cursor: "default" } },
        h("div", { class: "t" }, pl.name || `Place ${pl.placeId}`, h("span", { class: "chip", style: { marginLeft: "8px" } }, `Place ID ${pl.placeId}`)),
        h("div", { class: "s" }, `last scan ${ago(pl.lastScan)} · ${w.quests.filter((q) => String(q.place || "") === String(pl.placeId)).length} quests in this place`,
          S.role !== "viewer" ? h("button", { class: "ghost", style: { marginLeft: "10px" }, onclick: async () => {
            const name = prompt("Place name", pl.name || ""); if (name === null) return;
            pl.name = name; await api("PUT", "/api/meta", { places: places() }); fillPlaces();
          } }, "Rename") : null,
          S.role !== "viewer" ? h("button", { class: "ghost", onclick: async () => {
            if (!confirm(`Remove ${pl.name || pl.placeId} from this project? (Its quests stay.)`)) return;
            await api("PUT", "/api/meta", { places: places().filter((x) => x !== pl) }); fillPlaces();
          } }, "Remove") : null)));
    }
  };
  fillPlaces();
  const pName = h("input", { placeholder: "e.g. Main Menu" });
  const pId = h("input", { placeholder: "Place ID", inputmode: "numeric" });
  const gId = h("input", { value: w.meta.gameId || "", placeholder: "Game (universe) ID, optional" });
  box.append(h("div", { class: "card" }, h("h3", {}, `Places in ${w.meta.name}`), rows,
    S.role !== "viewer" ? h("div", { class: "grid4", style: { marginTop: "10px" } }, h("label", {}, "Name", pName), h("label", {}, "Place ID", pId),
      h("label", {}, "Game ID (every place of the game)", gId),
      h("div", { style: { alignSelf: "end" } }, h("button", { onclick: async () => {
        const id = pId.value.trim().replace(/\D/g, "");
        const meta = { gameId: gId.value.trim().replace(/\D/g, "") };
        if (id) {
          if (places().some((x) => String(x.placeId) === id)) return toast("That place is already in this project");
          meta.places = [...places(), { placeId: id, name: pName.value.trim() || `Place ${id}`, linked: Date.now() }];
        }
        await api("PUT", "/api/meta", meta);
        pName.value = ""; pId.value = "";
        fillPlaces(); addPlaceFilter();
        toast("Saved");
      } }, "Add / save"))) : null,
    h("p", { class: "muted" }, "With the Game ID set, every place of the game finds this project by itself, even ones you haven't linked yet.")));
};

async function afterSwitch() {
  S.sel = null; S.draft = null; S.dirty = false; S.undoStack = []; S.redoStack = [];
  S.placeFilter = ""; localStorage.removeItem("fw-place");
  await loadWorld();
  addPlaceFilter();
  if (location.hash === "#projects") render(); else go("projects");
}

// ============================================================================ the place filter (header)

function addPlaceFilter() {
  let sel = $("#place-filter");
  if (!sel) {
    sel = h("select", { id: "place-filter", class: "place-filter", title: "Show one place of this game, or all of it",
      onchange: (e) => { S.placeFilter = e.target.value; localStorage.setItem("fw-place", S.placeFilter); render(); } });
    $("#world-name").after(sel);
  }
  sel.innerHTML = "";
  sel.append(h("option", { value: "" }, "All places"), ...places().map((p) => h("option", { value: String(p.placeId) }, p.name || `Place ${p.placeId}`)));
  if (!places().some((p) => String(p.placeId) === S.placeFilter)) S.placeFilter = "";
  sel.value = S.placeFilter;
  sel.style.display = places().length ? "" : "none";
}

// ============================================================================ game quests

V.scan = async () => {
  const main = $("#main");
  const box = page(h("h1", {}, "Game quests"),
    h("div", { class: "muted" }, "Every quest your game already has, found by reading its code (never changing it). The Studio plugin scans by itself whenever a script changes; you can also scan a project folder on this PC."));
  main.append(box);
  let r;
  try { r = await api("GET", "/api/scan"); } catch (e) { box.append(h("div", { class: "error" }, e.message)); return; }
  const w = S.world;
  const fromGame = w.quests.filter((q) => q.source && q.source.key && (!S.placeFilter || String(q.place || "") === S.placeFilter));

  // last scan
  const last = r.last;
  box.append(h("div", { class: "card" }, h("h3", {}, "Last scan"),
    last ? h("div", {}, h("b", {}, `${last.total} quests`), ` found ${ago(last.t)} by ${last.origin === "folder" ? "a folder scan" : `Studio${last.place ? ` (${placeName(last.place)})` : ""}`}: `,
      h("span", { class: "chip jade" }, `${last.added} new`), " ", h("span", { class: "chip gold" }, `${last.changed} changed`), " ", h("span", { class: "chip red" }, `${last.removed} gone`))
      : h("div", { class: "muted" }, "No scan yet. Open your game in Roblox Studio with this app running: the Fatewright plugin links the place and scans it. Or scan a folder below."),
    r.result && (r.result.added.length || r.result.changed.length || r.result.removed.length) ? h("div", { style: { marginTop: "8px" } },
      ...r.result.added.map((id) => h("a", { class: "chip jade", style: { margin: "2px" }, href: `#quests/${id}` }, `+ ${questName(id)}`)),
      ...r.result.changed.map((c) => h("a", { class: "chip gold", style: { margin: "2px" }, href: `#quests/${c.id}`, title: `changed: ${c.fields.join(", ")}` }, `~ ${questName(c.id)}`)),
      ...r.result.removed.map((id) => h("a", { class: "chip red", style: { margin: "2px" }, href: `#quests/${id}` }, `− ${questName(id)}`))) : null));

  // the setting + quests found but not added
  box.append(h("div", { class: "card" }, h("div", { class: "head" }, h("h3", { style: { margin: 0 } }, "Adding quests"),
      h("label", { class: "checkline", style: { marginLeft: "auto" } }, h("input", { type: "checkbox", checked: r.autoAdd, disabled: S.role === "viewer", onchange: async (e) => { await api("POST", "/api/scan/settings", { autoAdd: e.target.checked }); toast(e.target.checked ? "New quests from the game are added by themselves" : "New quests wait here until you add them"); render(); } }), " Add quests found in the game automatically")),
    h("div", { class: "muted" }, r.autoAdd ? "On: every new quest a scan finds is added to the project." : "Off: scans still read the game by themselves, but new quests wait in this list until you add them. Quests you already added keep updating."),
    r.pending.length ? h("div", {},
      h("div", { class: "toolbar", style: { marginTop: "8px" } }, h("b", {}, `Found in the game, not added (${r.pending.length})`), h("div", { class: "spacer" }),
        S.role !== "viewer" ? h("button", { class: "gold", onclick: async () => { const x = await api("POST", "/api/scan/add", { all: true }); toast(`Added ${x.added} quests`); await loadWorld(); render(); } }, "Add all") : null),
      ...r.pending.map((pq) => h("div", { class: "row", style: { cursor: "default" } }, h("div", { class: "t" }, pq.name, pq.place ? h("span", { class: "chip", style: { marginLeft: "6px" } }, placeName(pq.place)) : null),
        h("div", { class: "s" }, `${pq.path}:${pq.line} · ${pq.steps} steps${pq.giver ? ` · ${pq.giver}` : ""} `,
          S.role !== "viewer" ? h("button", { class: "ghost", onclick: async () => { await api("POST", "/api/scan/add", { keys: [pq.key] }); await loadWorld(); render(); } }, "Add") : null)))) : null));

  // folder scan
  if (S.host) {
    const dir = h("input", { value: r.folder || "", placeholder: "C:\\Users\\you\\Documents\\MyGame\\src", style: { fontFamily: "var(--mono)" } });
    box.append(h("div", { class: "card" }, h("h3", {}, "Scan a project folder"),
      h("p", { class: "muted" }, "For games synced to files (Rojo, KosherSync, Argon...): reads every .lua / .luau file in the folder. Studio doesn't need to be open."),
      h("div", { class: "bar" }, dir, h("button", { class: "gold", onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = "Scanning...";
        try { const res = await api("POST", "/api/scan/folder", { dir: dir.value.trim() }); toast(`Read ${res.scripts} scripts: ${res.diff.added.length} new, ${res.diff.changed.length} changed`); await loadWorld(); render(); }
        catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "Scan"; }
      } }, "Scan"))));
  }

  // what was found where, and how to read it
  if (r.containers) {
    const auto = r.containers.filter((c) => c.accepted), maybe = r.containers.filter((c) => !c.accepted && !c.ignored), ignored = r.containers.filter((c) => c.ignored);
    const card = (c) => containerCard(c);
    box.append(h("h2", {}, "Where the quests are"),
      h("div", { class: "muted" }, "Each block is a place in the code that holds quests. If the scan read a part wrong (the name is in another field, say), pick the right field: it's remembered for every scan after."),
      ...auto.map(card));
    if (maybe.length) box.append(h("details", { class: "card" }, h("summary", {}, `Might be quests (${maybe.length}): not brought in until you say so`), ...maybe.map(card)));
    if (ignored.length) box.append(h("details", { class: "card" }, h("summary", {}, `Marked "not quests" (${ignored.length})`), ...ignored.map(card)));
    if (r.unread.length) box.append(h("div", { class: "card" }, h("h3", {}, "Scripts it couldn't read"),
      h("p", { class: "muted" }, `These talk about quests but keep them in a way the scan can't read on its own (built in code, for example): ${r.unread.slice(0, 6).join(", ")}${r.unread.length > 6 ? "..." : ""}. The AI helper can read them (the scripts go to the AI you picked in AI helper; with Ollama nothing leaves your PC).`),
      h("button", { onclick: async (e) => {
        e.target.disabled = true; e.target.textContent = "Reading...";
        const res = await api("POST", "/api/scan/ai", {}).catch((err) => ({ error: err.message }));
        if (res.error) { toast(res.error); e.target.disabled = false; e.target.textContent = "Let the AI read them"; return; }
        toast(`The AI found ${res.found} quests`); await loadWorld(); render();
      } }, "Let the AI read them")));
  } else if (last) box.append(h("div", { class: "card muted" }, "Scan again (Studio or a folder) to see where each quest came from and change how it's read."));

  // all quests from the game
  const byPlace = {};
  for (const q of fromGame) (byPlace[q.place || ""] = byPlace[q.place || ""] || []).push(q);
  box.append(h("h2", {}, `Quests from the game (${fromGame.length})`));
  if (!fromGame.length) box.append(h("div", { class: "muted" }, "None yet."));
  for (const [pl, qs] of Object.entries(byPlace)) {
    box.append(h("div", { class: "card" }, h("h3", {}, pl ? placeName(pl) : "From a folder scan"),
      ...qs.sort((a, b) => String(a.name).localeCompare(b.name)).map((q) => h("div", { class: "row", onclick: () => go("quests", q.id) },
        h("div", { class: "t" }, q.name, q.source.missing ? h("span", { class: "chip red", style: { marginLeft: "6px" }, title: `${q.source.path || "unknown script"}${q.source.line ? `:${q.source.line}` : ""}` }, "gone from the game") : null,
          (q.outcomes || []).length > 1 ? h("span", { class: "chip jade", style: { marginLeft: "6px" } }, `${q.outcomes.length} outcomes`) : null),
        h("div", { class: "s" }, `${q.source.path}:${q.source.line}`, q.giver ? ` · ${npcName(q.giver)}` : "", ` · ${(q.objectives || []).length} steps`)))));
  }
};

function questName(id) { const q = S.world.quests.find((x) => x.id === id); return q ? q.name : id; }

function containerCard(c) {
  const fields = { name: "Name", summary: "Description", objectives: "Steps", giver: "Giver", rewards: "Rewards", prereq: "Needs quest first", id: "Id" };
  const keys = Object.keys(c.keys);
  const pick = (f) => {
    const sel = h("select", { onchange: async (e) => { await api("POST", "/api/scan/mapping", { key: c.key, fields: { [f]: e.target.value } }); await loadWorld(); render(); } },
      h("option", { value: "-" }, "(none)"), ...keys.map((k) => h("option", { value: k }, k)));
    sel.value = c.mapping[f] && keys.includes(c.mapping[f]) ? c.mapping[f] : "-";
    return h("label", {}, fields[f], sel);
  };
  const set = async (body) => { await api("POST", "/api/scan/mapping", { key: c.key, ...body }); await loadWorld(); render(); };
  return h("div", { class: "card" },
    h("div", { class: "head" }, h("b", {}, c.path), c.keyPath ? h("span", { class: "chip" }, c.keyPath) : null,
      h("span", { class: `chip ${c.accepted ? "jade" : c.ignored ? "" : "gold"}` }, c.accepted ? `${c.count} quests` : c.ignored ? "not quests" : `${c.count} maybe`),
      h("span", { class: "chip" }, c.kind === "instances" ? "folder of instances" : c.kind === "modules" ? "one module per quest" : c.kind === "ai" ? "read by the AI" : "script"),
      h("div", { class: "spacer" }),
      c.file ? (S.host ? h("button", { class: "ghost", onclick: () => openFile(c.file, 1) }, "Open") : null) : c.kind !== "ai" && c.kind !== "modules" && S.role !== "viewer" ? h("button", { class: "ghost", onclick: () => openInStudio(c.path, 1) }, "Open") : null,
      S.role !== "viewer" ? (c.accepted ? h("button", { onclick: () => set({ ignore: true }) }, "Not quests") : h("button", { class: "gold", onclick: () => set({ accept: true }) }, "These are quests")) : null),
    c.kind !== "ai" && keys.length ? h("div", { class: "grid4", style: { marginTop: "8px" } }, ...["name", "summary", "objectives", "giver", "rewards", "prereq", "id"].map(pick)) : null,
    h("div", { class: "muted", style: { marginTop: "6px" } }, "Read as: ", c.quests.slice(0, 4).map((q) => `${q.name}${q.objectives.length ? ` (${q.objectives.length} steps)` : ""}`).join(" · "), c.quests.length > 4 ? ` · +${c.quests.length - 4} more` : ""));
}

async function openFile(file, line) {
  try { await api("POST", "/api/open-file", { file, line }); } catch (e) { toast(e.message); }
}

async function openInStudio(path, line, place) {
  await api("POST", "/api/roblox/open", { path, line, placeId: place || "any" });
  toast("Asked Studio to open it (the Fatewright plugin must be running there)");
}

// ============================================================================ editor additions

const prevExtras = window.editorExtras;
window.editorExtras = (box, type, d) => {
  if (prevExtras) prevExtras(box, type, d);
  if (["quests", "npcs", "locations", "events", "dialogues"].includes(type) && places().length) {
    const sel = h("select", { onchange: (e) => { d.place = e.target.value; touch(); } }, h("option", { value: "" }, "Whole game / any place"),
      ...places().map((p) => h("option", { value: String(p.placeId) }, p.name || `Place ${p.placeId}`)));
    sel.value = d.place || "";
    box.prepend(h("label", { class: "place-pick", title: "Which place of the game (Roblox place) this is in" }, "In game place ", sel));
  }
  if (type === "quests" && d.source && d.source.key) {
    const s = d.source, g = d.game || {};
    box.prepend(h("div", { class: `card ${s.missing ? "k-failed" : "k-alternative"}`, style: { marginTop: 0 } },
      h("div", { class: "head" }, h("b", {}, s.missing ? "Gone from the game" : "From the game"),
        h("span", { class: "chip", style: { fontFamily: "var(--mono)" } }, `${s.path}:${s.line}`),
        s.place ? h("span", { class: "chip" }, placeName(s.place)) : null,
        h("div", { class: "spacer" }),
        s.file ? (S.host ? h("button", { class: "ghost", onclick: () => openFile(s.file, s.line) }, "Open in VS Code") : null) : h("button", { class: "ghost", onclick: () => openInStudio(s.path, s.line, s.place) }, "Open in Studio")),
      h("div", { class: "muted", style: { marginTop: "6px" } }, s.missing
        ? "The last scan didn't find this quest in the game any more. It's kept here with everything you added; delete it if it's really gone."
        : `Scanned ${ago(s.scanned)}. The name, description and steps follow the game unless you change them here. Outcomes, deadlines, links and notes are yours: a scan never touches them.`),
      g.rewards || g.timeLimit || g.level || (g.prereq || []).length ? h("div", { class: "muted", style: { marginTop: "4px" } },
        [g.rewards && `Rewards: ${g.rewards}`, g.timeLimit && `Time limit: ${g.timeLimit}`, g.level && `Level: ${g.level}`, (g.prereq || []).length && `Needs first: ${g.prereq.join(", ")}`].filter(Boolean).join(" · ")) : null));
  }
};

// ============================================================================ hooks into app.js

const prevAfterStart = window.afterStart;
window.afterStart = () => {
  if (prevAfterStart) prevAfterStart();
  $("#world-name").title = "Projects: switch game, add places";
  $("#world-name").onclick = () => go("projects");
  addPlaceFilter();
  if (typeof es !== "undefined" && es) {
    es.addEventListener("project", async () => { S.sel = null; S.draft = null; S.dirty = false; await loadWorld(); addPlaceFilter(); render(); toast("The host opened another project"); });
    es.addEventListener("scan", async (e) => {
      const d = JSON.parse(e.data);
      if (d.added || d.changed || d.removed) toast(`Studio scan${d.place ? ` (${placeName(d.place)})` : ""}: ${d.added} new, ${d.changed} changed, ${d.removed} gone${d.pending ? `, ${d.pending} waiting to be added` : ""}`);
      // the app follows the plugin: pages that show scanned things refresh by themselves
      const typing = document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName);
      if (!typing && (S.view === "scan" || /^d-(home|stats|damage|calc)$/.test(S.view))) { await loadWorld(); render(); }
    });
  }
};

window.addPlaceFilter = addPlaceFilter;

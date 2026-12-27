// Fatewright: Connect your AI (what an AI app may do here + how to plug it in), CSV export/import for every
// list and the stat database, a backup check, and item pictures from Roblox.
"use strict";

// ============================================================================ Connect your AI
const baseAi = V.ai;
V.ai = async (...args) => {
  await baseAi(...args);
  if (!S.host) return;
  let info;
  try { info = await api("GET", "/api/ai/connect"); } catch { return; }
  const pg = document.querySelector("#main .page") || document.querySelector("#main");
  const copy = (text, what) => navigator.clipboard.writeText(text).then(() => toast(`Copied ${what}`));
  const access = h("div", { class: "toolbar" }, [["edit", "Edit directly"], ["suggest", "Suggest (changes wait for your OK)"], ["read", "Only read"]].map(([v, l]) => h("label", { class: "checkline" },
    h("input", { type: "radio", name: "aiaccess", checked: info.access === v, onchange: async () => { await api("POST", "/api/project/config", { aiAccess: v }); toast(`The AI may now: ${l.toLowerCase()}`); } }), ` ${l}`)));
  const card = h("div", { class: "card" }, h("h3", {}, "Connect your AI app"),
    h("div", { class: "muted" }, "Optional. An AI app that supports MCP (Claude Desktop, Claude Code and others) can then work with Fatewright: answer setup questions, fill tabs from the game's code, find outliers, draft passes and cards. Fatewright works the same without it."),
    h("h3", { style: { marginTop: "12px" } }, "What it may do in this game"), access,
    h("h3", { style: { marginTop: "12px" } }, "Claude Code"), h("pre", { class: "code", style: { whiteSpace: "pre-wrap" } }, info.claudeCode), h("button", { class: "small", onclick: () => copy(info.claudeCode, "the command") }, "Copy the command"),
    h("h3", { style: { marginTop: "12px" } }, "Claude Desktop"), h("div", { class: "muted small" }, "Settings > Developer > Edit config, then add this inside the file (restart Claude Desktop after):"),
    h("pre", { class: "code", style: { whiteSpace: "pre-wrap" } }, info.desktopConfig), h("button", { class: "small", onclick: () => copy(info.desktopConfig, "the config") }, "Copy the config"),
    h("h3", { style: { marginTop: "12px" } }, "The Fatewright skill"), h("div", { class: "muted small" }, "Teaches the AI how to use Fatewright (read a game, fill tabs, balance, ask before writing). Copy the fatewright folder into your AI app's skills folder (for Claude Code: your user folder > .claude > skills)."),
    info.skillExists ? h("button", { class: "small", onclick: () => api("POST", "/api/ai/connect/open-skill") }, "Open the skill folder") : h("div", { class: "muted small" }, "The skill folder is missing from this copy of Fatewright."),
    h("div", { class: "muted small", style: { marginTop: "8px" } }, "AI keys stay on this PC: they're never shared, exported or sent to friends."));
  pg.insertBefore(card, (pg.querySelector("h1") || pg.firstChild).nextSibling);
};

// ============================================================================ CSV
const csvCell = (v) => { const s = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function toCsv(rows, cols) { return [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\r\n"); }
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}
window.toCsv = toCsv; window.parseCsv = parseCsv;
const downloadCsv = (name, text) => { const a = h("a", { href: URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv" })), download: name }); document.body.append(a); a.click(); a.remove(); };
function exportCsv(type) {
  const list = S.world[type] || [];
  const cols = [...new Set(["id", "name", ...list.flatMap((x) => Object.keys(x))])].filter((k) => !k.startsWith("__") && !["source", "game"].includes(k));
  downloadCsv(`${slugify(S.world.meta.name)}_${type}.csv`, toCsv(list, cols));
}
function importCsv(type) {
  const pick = h("input", { type: "file", accept: ".csv,text/csv", style: { display: "none" }, onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const rows = parseCsv(await f.text());
    if (rows.length < 2) return toast("That file has no rows");
    const head = rows[0].map((x) => x.replace(/^\ufeff/, "").trim());
    if (!head.includes("id") && !head.includes("name")) return toast("The first row needs an id or name column");
    const items = rows.slice(1).map((r) => { const o = {}; head.forEach((k, i) => { let v = r[i] ?? ""; if (/^[[{]/.test(v)) { try { v = JSON.parse(v); } catch {} } else if (v !== "" && !isNaN(Number(v)) && !/^0\d/.test(v) && !["id", "name", "title"].includes(k)) v = Number(v); if (k) o[k] = v; }); if (!o.id && o.name) o.id = slugify(o.name); return o; }).filter((o) => o.id);
    const have = new Set((S.world[type] || []).map((x) => x.id));
    const newOnes = items.filter((x) => !have.has(x.id)).length;
    modal(`Import into ${LABELS[type] || type}`, [h("p", {}, `${items.length} rows: ${items.length - newOnes} update existing entries, ${newOnes} are new.`), h("p", { class: "muted" }, "Columns you leave out stay as they are. It's one undo step (History).")], async () => {
      const r = await api("POST", "/api/items/bulk", { type, items: items.map((x) => { const old = (S.world[type] || []).find((y) => y.id === x.id); return old ? { ...old, ...x } : x; }) });
      await loadWorld(); render(); toast(`Imported ${r.saved} rows`);
    }, "Import");
  } });
  document.body.append(pick); pick.click(); setTimeout(() => pick.remove(), 60000);
}
const prevBar12 = window.collectionBar;
window.collectionBar = (type) => {
  const base = prevBar12 ? prevBar12(type) : null;
  const csv = h("button", { class: "small", title: "Download or load this list as a spreadsheet (CSV)", onclick: () => modal("Spreadsheet (CSV)", [h("div", { class: "toolbar" }, h("button", { class: "gold", onclick: () => { exportCsv(type); document.querySelector(".modal-back").remove(); } }, "Download as CSV"), S.role !== "viewer" ? h("button", { onclick: () => { document.querySelector(".modal-back").remove(); importCsv(type); } }, "Load a CSV") : null)], null) }, "CSV");
  return base ? h("span", { class: "toolbar", style: { gap: "4px" } }, base, csv) : csv;
};
const baseStats12 = V["d-stats"];
V["d-stats"] = (...args) => {
  baseStats12(...args);
  const bar = document.querySelector("#main .page .toolbar");
  if (bar && !bar.querySelector(".csvbtn")) bar.append(h("button", { class: "csvbtn small", onclick: () => {
    const rows = abilityList().map((a) => ({ move: a.name, group: a.group, damage: a.damage, perUse: a.castDamage, cooldown: a.cooldown, busy: a.castTime, range: a.range, sure: a.castEv || "", how: a.castNote || "", where: a.path ? `${a.path}:${a.line}` : "added by hand" }));
    downloadCsv(`${slugify(S.world.meta.name)}_moves.csv`, toCsv(rows, ["move", "group", "damage", "perUse", "cooldown", "busy", "range", "sure", "how", "where"]));
  } }, "Download as CSV"));
};

// ============================================================================ backup check (Settings)
const baseSettings12 = V.settings;
V.settings = async (...args) => {
  await baseSettings12(...args);
  if (!S.host) return;
  const pg = document.querySelector("#main .settings-main, #main .page, #main");
  if (!pg || pg.querySelector(".backupcheck")) return;
  const out = h("div", { class: "muted" });
  pg.append(h("div", { class: "card backupcheck" }, h("h3", {}, "Check the backups"), h("div", { class: "muted small" }, "Opens the newest extra backup and reads every game in it, so you know it really can be restored."),
    h("button", { class: "small", onclick: async () => { out.textContent = "Checking..."; const r = await api("GET", "/api/backup/check"); out.innerHTML = ""; out.append(r.error ? h("div", { class: "error" }, r.error) : h("div", {}, h("div", {}, `${r.ok ? "✓ Readable" : "✗ Problem"}: ${r.backup} (${r.copies} copies kept)`), ...(r.games || []).map((g) => h("div", { class: "small" }, `${g.ok ? "✓" : "✗"} ${g.name || g.id}${g.ok ? `: ${g.quests} quests, ${g.items} items` : `: ${g.error}`}`)))); } }, "Check now"), out));
};

// ============================================================================ item pictures (Roblox asset thumbnails)
const assetOf = (x) => { const m = /rbxassetid:\/\/(\d{3,20})/.exec(String(x.image || "")); return m && m[1] !== "0" ? m[1] : null; };
const prevExtras12 = window.editorExtras;
window.editorExtras = (box, type, d) => {
  if (prevExtras12) prevExtras12(box, type, d);
  if ((type === "items" || (S.world.meta.tabs || []).some((t) => t.id === type)) && assetOf(d)) {
    const img = h("img", { src: `/api/thumb/${assetOf(d)}`, alt: d.name, style: { width: "96px", height: "96px", borderRadius: "10px", border: "1px solid var(--line)", background: "var(--ink2)" }, onerror: (e) => { e.target.replaceWith(h("span", { class: "muted small" }, "No picture from Roblox for this asset.")); } });
    const ed = box.querySelector(".head, h2, .toolbar");
    box.insertBefore(h("div", { class: "card", style: { display: "flex", gap: "12px", alignItems: "center" } }, img, h("div", { class: "muted small" }, `Picture from Roblox (asset ${assetOf(d)})`)), box.children[1] || null);
  }
};

// ============================================================================ desktop app: an update is ready
window.fwUpdateReady = (version) => {
  if (document.getElementById("update-ready")) return;
  const bar = h("div", { id: "update-ready", class: "update-ready", role: "status" },
    h("span", {}, h("b", {}, `Fatewright ${version} is ready.`), " It installs when you restart."),
    S.host ? h("button", { class: "gold small", onclick: async () => {
      await api("POST", "/api/update/install", {});
    } }, "Restart now") : null,
    h("button", { class: "ghost small", onclick: () => bar.remove() }, "Later"));
  document.body.append(bar);
};

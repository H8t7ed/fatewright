// Fatewright app, part 6: profiles (name, picture, colour, role in the team), sharing with three roles
// (look only / look + suggest / edit), suggestions the owner approves, and the phone layout.
"use strict";

const ROLE_NAME = { host: "Owner", editor: "Can edit", suggester: "Look + suggest", viewer: "Look only" };

// ---------------------------------------------------------------------------------------- profile

const myProfile = () => {
  const p = JSON.parse(localStorage.getItem("fw-profile") || "null");
  return p || { name: S.me.name || "", color: S.me.color, title: "", about: "", avatar: "" };
};
async function pushProfile() {
  const p = myProfile();
  S.me.name = p.name || S.me.name; S.me.color = p.color || S.me.color;
  localStorage.setItem("kl-name", S.me.name); localStorage.setItem("kl-color", S.me.color);
  try { await api("POST", "/api/profile", p); } catch { /* viewer before approval etc. */ }
  paintMe();
}
function avatarEl(p, size = 26) {
  const st = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.45)}px`, background: p.color || "#d8b46a" };
  if (p.avatar) return h("img", { class: "avatar", src: `${p.avatar}${p.avatar.startsWith("data:") ? "" : `?code=${encodeURIComponent(S.me.code || "")}`}`, style: st, alt: "" });
  return h("span", { class: "avatar", style: st }, (p.name || "?").trim()[0] ? (p.name || "?").trim()[0].toUpperCase() : "?");
}
function paintMe() {
  let btn = $("#me-btn");
  if (!btn) { btn = h("button", { id: "me-btn", class: "ghost me-btn", title: "Your profile", onclick: () => editProfile() }); $("#share-btn").before(btn); }
  btn.innerHTML = "";
  btn.append(avatarEl(myProfile(), 24));
}
function editProfile(first) {
  const p = myProfile();
  const name = h("input", { value: p.name || "", placeholder: "e.g. Ana", maxlength: 24 });
  const title = h("input", { value: p.title || "", placeholder: "e.g. Scripter, Builder, Story writer", maxlength: 40 });
  const about = h("textarea", { rows: 2, maxlength: 300 }, p.about || "");
  const color = h("input", { type: "color", value: p.color || S.me.color });
  let avatar = p.avatar || "";
  const preview = h("div", { class: "avatar-preview" });
  const paint = () => { preview.innerHTML = ""; preview.append(avatarEl({ name: name.value, color: color.value, avatar }, 72)); };
  name.oninput = paint; color.oninput = paint;
  const file = h("input", { type: "file", accept: "image/*", onchange: async (e) => { const f = e.target.files[0]; if (!f) return; avatar = await squareImage(f, 160); paint(); } });
  paint();
  modal(first ? "Welcome! Who are you?" : "Your profile", [
    first ? h("div", { class: "muted" }, "This is how you show up for the people you work with: next to cards, comments, changes and suggestions.") : null,
    h("div", { class: "profile-edit" }, preview, h("div", {}, h("label", { class: "btnlike" }, "Choose a picture…", file), " ", h("button", { class: "ghost small", onclick: () => { avatar = ""; paint(); } }, "No picture"))),
    h("label", {}, "Name", name), h("label", {}, "What you do on the team", title), h("label", {}, "About you (optional)", about), h("label", {}, "Your colour", color)],
    async () => {
      const next = { name: name.value.trim().slice(0, 24) || "Someone", title: title.value.trim(), about: about.value.trim(), color: color.value, avatar };
      localStorage.setItem("fw-profile", JSON.stringify(next));
      await pushProfile();
      if (window.sendPresence) sendPresence();
      toast("Profile saved");
    }, first ? "Done" : "Save");
  if (first) setTimeout(() => name.focus(), 50);
}
window.fwEditProfile = editProfile;
function squareImage(file, size) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = size; c.height = size;
      const s2 = Math.min(img.width, img.height);
      c.getContext("2d").drawImage(img, (img.width - s2) / 2, (img.height - s2) / 2, s2, s2, 0, 0, size, size);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.src = URL.createObjectURL(file);
  });
}

// presence with pictures
renderPresence = function () {
  const box = $("#presence");
  box.innerHTML = "";
  for (const p of S.presence) {
    const canManage = S.host && p.role !== "host" && p.who;
    box.append(h("div", { class: `who ${canManage ? "clickable" : ""}`, title: `${p.name}${p.title ? ` · ${p.title}` : ""} · ${ROLE_NAME[p.role] || p.role}${p.editing ? ` · editing ${p.editing}` : ""}${canManage ? " · click to change what they can do" : ""}`,
      onclick: canManage ? (e) => personMenu(p, e.currentTarget) : null },
      avatarEl(p, 22), p.id === S.me.id ? `${p.name} (you)` : p.name));
  }
};

// The host clicks someone's name: change what they can do in this game, or remove them
function personMenu(p, anchor) {
  document.querySelectorAll(".popmenu").forEach((x) => x.remove());
  const r = anchor.getBoundingClientRect();
  const close = () => box.remove();
  const set = async (role, label2) => {
    close();
    if (role === "denied" && !confirm(`Remove ${p.name} from ${S.world.meta.name}? They're sent out and can't come back unless you let them in again.`)) return;
    try { await api("POST", "/api/guests/decide", { token: p.who, role }); toast(role === "denied" ? `${p.name} was removed` : `${p.name}: ${label2}`); } catch (e) { toast(e.message); }
  };
  const opt = (role, label2, tip) => h("button", { class: p.role === role ? "on" : "", onclick: (e) => { e.stopPropagation(); set(role, label2); } }, h("b", {}, `${p.role === role ? "✓ " : ""}${label2}`), h("div", { class: "muted small" }, tip));
  const box = h("div", { class: "popmenu", style: { left: `${Math.min(r.left, innerWidth - 260)}px`, top: `${r.bottom + 6}px` } },
    h("div", { class: "pm-head" }, avatarEl(p, 30), h("div", {}, h("b", {}, p.name), h("div", { class: "muted small" }, [p.title, ROLE_NAME[p.role]].filter(Boolean).join(" · ")))),
    opt("editor", "Can edit", "changes go in straight away"),
    opt("suggester", "Look + suggest", "changes wait for you"),
    opt("viewer", "Look only", "can't change anything"),
    h("button", { class: "danger", onclick: (e) => { e.stopPropagation(); set("denied"); } }, "Remove from this game"),
    h("div", { class: "muted small", style: { padding: "4px 10px" } }, "Their link limits the highest they can get: a “look only” link can't be raised to edit."));
  document.body.append(box);
  setTimeout(() => document.addEventListener("click", close, { once: true }), 0);
}

// ---------------------------------------------------------------------------------------- sharing (three roles)

window.openShare2 = async () => {
  if (!S.host) return editProfile();
  const s = await api("GET", "/api/share");
  const roles = [["viewer", "Look only", "Sees everything, changes nothing.", s.viewCode], ["suggester", "Look + suggest", "Can change entries, but every change waits for you to approve it.", s.suggestCode], ["editor", "Can edit", "Changes go in straight away (you can still undo anything in History).", s.code]];
  let pick = localStorage.getItem("fw-share-role") || "suggester";
  const onlineBox = h("div"), lanBox = h("div"), rolesBox = h("div", { class: "share-roles" });
  let online = s.online;
  const codeOf = () => roles.find((r) => r[0] === pick)[3];
  const linkRow = (url) => h("div", { class: "toolbar" }, h("input", { value: url, readonly: true, onclick: (e) => e.target.select() }), h("button", { class: "gold", onclick: () => { navigator.clipboard.writeText(url); toast("Link copied: send it to them"); } }, "Copy"));
  const paint = () => {
    rolesBox.innerHTML = "";
    rolesBox.append(...roles.map(([id, t, tip]) => h("label", { class: `share-role ${pick === id ? "on" : ""}` }, h("input", { type: "radio", name: "share-role", checked: pick === id, onchange: () => { pick = id; localStorage.setItem("fw-share-role", id); paint(); } }), h("div", {}, h("b", {}, t), h("div", { class: "muted" }, tip)))));
    onlineBox.innerHTML = "";
    if (online.status === "on" && online.url) onlineBox.append(h("div", { style: { color: "var(--jade)" } }, "● Online. Send this link:"), h("div", { class: "muted small" }, "A new link can take about a minute to start working."), linkRow(`${online.url}/?join=${codeOf()}`), h("button", { class: "danger small", onclick: async () => { online = await api("POST", "/api/online/stop"); paint(); } }, "Stop sharing online"));
    else if (online.status === "downloading" || online.status === "starting") { onlineBox.append(h("div", { class: "muted" }, online.status === "downloading" ? "Setting up the connection (first time only, ~1 minute)…" : "Connecting…")); setTimeout(async () => { online = await api("GET", "/api/online"); paint(); }, 1500); }
    else onlineBox.append(online.error ? h("div", { class: "error" }, online.error) : null, h("button", { class: "gold", onclick: async () => { online = await api("POST", "/api/online/start"); paint(); } }, "🌐 Invite someone online"),
      h("div", { class: "muted" }, "A private internet link to this app (free, no account, uses Cloudflare's secure link). Stops when you press Stop or close the app."));
    lanBox.innerHTML = "";
    lanBox.append(...s.addresses.map((a) => linkRow(`${a}/?join=${codeOf()}`)), s.addresses.length ? h("div", { class: "muted" }, "Same Wi-Fi (your own phone too). The first time, Windows may ask to allow Node.js on private networks: allow it.") : h("div", { class: "muted" }, "Off: online-link-only mode (use the online link on your phone too)."));
  };
  paint();
  const projects = (await api("GET", "/api/projects")).list.filter((x) => !x.archived);
  const gamePick = h("select", { onchange: async (e) => {
    const id = e.target.value;
    if (!(await window.fwSwitchGame(id))) { e.target.value = S.projectId; return; }
    await loadWorld(); if (window.addPlaceFilter) window.addPlaceFilter();
    document.querySelector(".modal-back") && document.querySelector(".modal-back").remove();
    render(); window.openShare2();
  } }, ...projects.map((x) => h("option", { value: x.id }, x.name)));
  gamePick.value = S.projectId;
  modal("Share a game", [
    h("h3", {}, "Game you're sharing"), gamePick,
    h("div", { class: "muted small" }, "People who join only see this game: not your other games, not your Home. You let each person into each game yourself."),
    h("button", { class: "ghost small", onclick: () => { document.querySelector(".modal-back").remove(); go("about-game"); } }, "Edit this game's profile (what they see first)"),
    h("h3", { style: { marginTop: "16px" } }, "1. What can they do?"), rolesBox,
    h("h3", { style: { marginTop: "16px" } }, "2. Send them a link"), h("div", { class: "muted small" }, "Anywhere in the world:"), onlineBox, h("div", { class: "muted small", style: { marginTop: "10px" } }, "On the same Wi-Fi:"), lanBox,
    h("div", { class: "card k-alternative", style: { marginTop: "12px" } }, h("b", {}, "🛡 Your PC stays hidden. "),
      "With the online link, people connect to Cloudflare, not to your PC: they never see your address, floods hit Cloudflare first, and no ports are opened on your router. Fatewright also limits requests, locks out code-guessing and caps how many people can wait to join.",
      s.networkMode === "online" ? h("div", { class: "muted" }, "Online-link-only mode is on: your PC doesn't answer anyone on the network directly.") : h("div", { class: "muted" }, "Want only the online link to work? Settings → People & sharing → Network.")),
    h("div", { class: "muted", style: { marginTop: "12px" } }, "They wait until you let them in (you'll see “wants to join”). Codes change every time the app starts. Change someone's role any time in Settings → People & sharing."),
  ], null);
};

// someone knocks: offer the roles their code allows
window.fwKnock = (k) => {
  const allow = { editor: ["editor", "suggester", "viewer"], suggester: ["suggester", "viewer"], viewer: ["viewer"] }[k.codeRole] || ["viewer"];
  const box = h("div", { class: "knock" }, h("div", {}, h("b", {}, k.name || "Someone"), ` wants to join ${k.game || (S.world ? S.world.meta.name : "")}`, h("div", { class: "muted small" }, `Their link allows: ${ROLE_NAME[k.codeRole]}`)),
    h("div", { class: "toolbar" }, ...allow.map((r, i) => h("button", { class: `small ${i === 0 ? "gold" : ""}`, onclick: async () => { await api("POST", "/api/guests/decide", { token: k.token, role: r }); box.remove(); toast(`${k.name}: ${ROLE_NAME[r]}`); } }, `Let in: ${ROLE_NAME[r]}`)),
      h("button", { class: "small danger", onclick: async () => { await api("POST", "/api/guests/decide", { token: k.token, role: "denied" }); box.remove(); } }, "Don't let in")));
  let stack = $("#knocks");
  if (!stack) { stack = h("div", { id: "knocks" }); document.body.append(stack); }
  stack.append(box);
};

// ---------------------------------------------------------------------------------------- suggestions

const FIELD_SKIP = new Set(["x", "y", "__oldId", "__base"]);
function diffFields(before, after) {
  const out = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    if (FIELD_SKIP.has(k)) continue;
    const a = JSON.stringify((before || {})[k]), b = JSON.stringify((after || {})[k]);
    if (a !== b) out.push([k, (before || {})[k], (after || {})[k]]);
  }
  return out;
}
const short = (v) => { if (v === undefined || v === null || v === "") return "—"; const t = typeof v === "string" ? v : JSON.stringify(v); return t.length > 160 ? t.slice(0, 157) + "…" : t; };

V.suggestions = async () => {
  const main = $("#main");
  main.innerHTML = "";
  let list = [];
  try { list = await api("GET", "/api/suggestions"); } catch (e) { main.append(page(h("div", { class: "error" }, e.message))); return; }
  const mine = S.role === "suggester";
  main.append(page(h("h1", {}, mine ? "My suggestions" : "Suggestions"),
    h("div", { class: "muted" }, mine ? "Changes you made that wait for the owner. A new edit to the same entry replaces your earlier suggestion." : "Changes from people who can look + suggest. Approve puts the change in (merged with anything that changed since); Turn down drops it."),
    !list.length ? h("div", { class: "card muted" }, "Nothing waiting.") : null,
    ...list.sort((a, b) => b.at - a.at).map((sg) => {
      const after = sg.action === "delete" ? null : sg.item;
      const diff = sg.action === "delete" ? [] : diffFields(sg.base || sg.before, after);
      const name = (after && (after.name || after.title)) || (sg.before && (sg.before.name || sg.before.title)) || sg.itemId;
      const reason = h("input", { placeholder: "why (optional, they see it)", style: { maxWidth: "260px" } });
      return h("div", { class: "card" },
        h("div", { class: "head" }, h("b", {}, sg.by), h("span", { class: "muted" }, sg.action === "delete" ? " wants to delete " : sg.before ? " changed " : " added "),
          h("a", { href: `#${sg.type}/${encodeURIComponent(sg.itemId)}` }, `${label(sg.type)} “${name}”`), h("span", { class: "muted small" }, ` · ${ago(sg.at)}`), h("div", { class: "spacer" }),
          mine ? h("button", { class: "ghost small", onclick: async () => { await api("POST", "/api/suggestions/withdraw", { id: sg.id }); V.suggestions(); } }, "Withdraw")
            : S.host ? [reason, h("button", { class: "gold small", onclick: async () => { await api("POST", "/api/suggestions/decide", { id: sg.id, approve: true }); await loadWorld(); toast("Approved"); V.suggestions(); paintSuggestBadge(); } }, "Approve"),
              h("button", { class: "small danger", onclick: async () => { await api("POST", "/api/suggestions/decide", { id: sg.id, approve: false, reason: reason.value }); toast("Turned down"); V.suggestions(); paintSuggestBadge(); } }, "Turn down")] : null),
        sg.action === "delete" ? h("div", { class: "warnbox" }, "Delete this entry") :
          h("table", { class: "tbl" }, h("tr", {}, h("th", {}, "What"), h("th", {}, "Now"), h("th", {}, "Suggested")),
            ...diff.slice(0, 40).map(([k, a, b]) => h("tr", {}, h("td", {}, k), h("td", { class: "muted" }, short(a)), h("td", { class: "up" }, short(b)))),
            !diff.length ? h("tr", {}, h("td", { colspan: 3, class: "muted" }, "No changes (same as now)")) : null));
    })));
};

async function paintSuggestBadge() {
  if (!(S.host || S.role === "suggester")) return;
  let n = 0;
  try { n = (await api("GET", "/api/suggestions")).length; } catch { return; }
  let btn = $("#sug-btn");
  if (!btn) { btn = h("button", { id: "sug-btn", class: "ghost", onclick: () => go("suggestions") }); $("#share-btn").before(btn); }
  btn.textContent = S.role === "suggester" ? `My suggestions ${n ? `(${n})` : ""}` : `Suggestions${n ? ` (${n})` : ""}`;
  btn.classList.toggle("hot", n > 0 && S.host);
  btn.style.display = S.host && !n ? "none" : "";
}
window.fwPaintSuggestBadge = paintSuggestBadge;

// the suggester's banner and "sent for approval" note
function suggesterBanner() {
  document.body.classList.toggle("suggester", S.role === "suggester");
  if (S.role !== "suggester" || $("#suggest-banner")) return;
  const b = h("div", { id: "suggest-banner" }, "You can suggest changes: edit anything as usual, and the owner approves it before it goes in. ", h("a", { href: "#suggestions" }, "My suggestions"));
  $("#main").before(b);
}

// ---------------------------------------------------------------------------------------- game profile

const GAME_STATUS = ["Idea", "Prototype", "In development", "Testing", "Released", "On hold"];
V["about-game"] = async () => {
  const main = $("#main");
  main.innerHTML = "";
  const m = S.world.meta, gp = m.profile || {};
  const canEdit = S.host || (S.role === "editor" && !(m.locks && m.locks.gameSettings));
  let people = {};
  try { people = await api("GET", "/api/profiles"); } catch { /* */ }
  const list = (await api("GET", "/api/projects")).list;
  const me = list.find((x) => x.id === S.projectId) || { id: S.projectId, name: m.name, changed: 0 };
  const team = (gp.team || []).map((t) => ({ ...t, p: people[t.who] || {} }));
  main.append(h("div", { class: "home about-game" },
    h("div", { class: "ag-cover", style: coverStyle(me) }),
    h("div", { class: "ag-head" }, h("h1", {}, m.name), gp.status ? h("span", { class: "chip gold" }, gp.status) : null, gp.genre ? h("span", { class: "chip" }, gp.genre) : null,
      h("div", { class: "spacer" }), canEdit ? h("button", { class: "gold", onclick: () => editGameProfile() }, "Edit the game's profile") : null),
    gp.tagline ? h("div", { class: "ag-tag" }, gp.tagline) : null,
    gp.description ? h("div", { class: "card" }, h("div", { class: "pre" }, gp.description)) : h("div", { class: "card muted" }, canEdit ? "No description yet: press “Edit the game's profile” to tell people what this game is." : "The owner hasn't written about this game yet."),
    (gp.links || []).filter((l) => l.url).length ? h("div", { class: "toolbar" }, ...(gp.links || []).filter((l) => /^https?:\/\//.test(l.url)).map((l) => h("a", { class: "btnlike", href: l.url, target: "_blank", rel: "noopener" }, l.label || l.url))) : null,
    h("div", { class: "section" }, h("h2", {}, "The team"),
      team.length ? h("div", { class: "team" }, ...team.map((t) => h("div", { class: "member" }, avatarEl({ name: t.p.name || t.name, color: t.p.color, avatar: t.p.avatar }, 44),
        h("div", {}, h("b", {}, t.p.name || t.name), h("div", { class: "muted small" }, t.title || t.p.title || ""))))) : h("div", { class: "muted" }, "Nobody listed yet.")),
    h("div", { class: "section" }, h("h2", {}, "Jump in"), h("div", { class: "toolbar" }, h("button", { onclick: () => go("dashboard") }, "Story"), h("button", { onclick: () => go("d-board") }, "Board"), h("button", { onclick: () => go("quests") }, "Quests"), h("button", { onclick: () => go("d-stats") }, "Moves & numbers")))));
};
async function editGameProfile() {
  const m = S.world.meta, gp = JSON.parse(JSON.stringify(m.profile || {}));
  gp.links = gp.links && gp.links.length ? gp.links : [{ label: "Play on Roblox", url: "" }, { label: "Discord", url: "" }];
  gp.team = gp.team || [];
  let people = {};
  try { people = await api("GET", "/api/profiles"); } catch { /* */ }
  const tagline = h("input", { value: gp.tagline || "", maxlength: 120, placeholder: "One line: what is this game?" });
  const description = h("textarea", { rows: 5, maxlength: 4000, placeholder: "What it's about, what you're making, what people should know" }, gp.description || "");
  const genre = h("input", { value: gp.genre || "", placeholder: "e.g. Cultivation RPG, Anime fighting, Tycoon", maxlength: 60 });
  const status = h("select", {}, h("option", { value: "" }, "(status)"), ...GAME_STATUS.map((x) => h("option", { value: x }, x))); status.value = gp.status || "";
  const links = h("div");
  const paintLinks = () => { links.innerHTML = ""; gp.links.forEach((l, i) => links.append(h("div", { class: "grid2" }, h("input", { value: l.label, placeholder: "label", oninput: (e) => { l.label = e.target.value; } }), h("div", { class: "toolbar" }, h("input", { value: l.url, placeholder: "https://…", oninput: (e) => { l.url = e.target.value.trim(); } }), h("button", { class: "small danger", onclick: () => { gp.links.splice(i, 1); paintLinks(); } }, "✕"))))); links.append(h("button", { class: "small", onclick: () => { gp.links.push({ label: "", url: "" }); paintLinks(); } }, "+ link")); };
  paintLinks();
  const team = h("div");
  const options = [["host", (people.host && people.host.name) || "You (owner)"], ...Object.entries(people).filter(([k]) => k !== "host").map(([k, p]) => [k, p.name])];
  const paintTeam = () => {
    team.innerHTML = "";
    gp.team.forEach((t, i) => {
      const sel = h("select", { onchange: (e) => { t.who = e.target.value; t.name = (options.find((o) => o[0] === t.who) || [])[1] || t.name; } }, h("option", { value: "" }, "(someone not on Fatewright)"), ...options.map(([k, n]) => h("option", { value: k }, n)));
      sel.value = t.who || "";
      team.append(h("div", { class: "grid3" }, sel, h("input", { value: t.name || "", placeholder: "name (if not on Fatewright)", oninput: (e) => { t.name = e.target.value; } }),
        h("div", { class: "toolbar" }, h("input", { value: t.title || "", placeholder: "role on this game, e.g. Lead scripter", oninput: (e) => { t.title = e.target.value; } }), h("button", { class: "small danger", onclick: () => { gp.team.splice(i, 1); paintTeam(); } }, "✕"))));
    });
    team.append(h("button", { class: "small", onclick: () => { gp.team.push({ who: "", name: "", title: "" }); paintTeam(); } }, "+ team member"));
  };
  paintTeam();
  modal(`${m.name}: game profile`, [h("div", { class: "muted" }, "People who join see this first. The cover picture is set from Home (⋯ → Change cover)."),
    h("label", {}, "Tagline", tagline), h("div", { class: "grid2" }, h("label", {}, "Genre", genre), h("label", {}, "Status", status)),
    h("label", {}, "About the game", description), h("label", {}, "Links"), links, h("label", {}, "Team"), team], async () => {
    const profile = { tagline: tagline.value.trim(), description: description.value.trim(), genre: genre.value.trim(), status: status.value,
      links: gp.links.filter((l) => l.url && /^https?:\/\//.test(l.url)).map((l) => ({ label: l.label.trim().slice(0, 40), url: l.url.slice(0, 300) })),
      team: gp.team.filter((t) => t.who || t.name).map((t) => ({ who: t.who || "", name: String(t.name || "").slice(0, 40), title: String(t.title || "").slice(0, 60) })) };
    try { await api("PUT", "/api/meta", { profile }); await loadWorld(); toast("Game profile saved"); V["about-game"](); } catch (e) { toast(e.message); }
  });
}

// ---------------------------------------------------------------------------------------- phone layout

function phoneNav() {
  if ($("#nav-toggle")) return;
  const t = h("button", { id: "nav-toggle", class: "ghost", title: "Menu", onclick: () => document.body.classList.toggle("nav-open") }, "☰");
  $(".top").prepend(t);
  $("#nav").addEventListener("click", (e) => { if (e.target.closest("a")) document.body.classList.remove("nav-open"); });
}

// ---------------------------------------------------------------------------------------- hooks

// the phone app shell works offline (only over https or on this PC: browsers allow service workers there)
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  fetch("/api/hello").then((r) => r.json()).then((v) => navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(v.app || "1")}`)).catch(() => {});
}

const prevAfterStart6 = window.afterStart;
window.afterStart = () => {
  if (prevAfterStart6) prevAfterStart6();
  phoneNav();
  if (!localStorage.getItem("fw-profile")) { if (!location.search.includes("noprofile")) setTimeout(() => editProfile(true), 400); }
  else pushProfile();
  paintMe();
  suggesterBanner();
  if (!S.host && (!location.hash || location.hash === "#home")) go("about-game");
  paintSuggestBadge();
  if (typeof es !== "undefined" && es) {
    es.addEventListener("role", (e) => { // the owner changed what I can do: start again with the new role
      if (S.host) return;
      const d = JSON.parse(e.data);
      toast(d.role === "denied" || d.role === "forget" ? "The owner removed you from this game" : `The owner changed what you can do: ${ROLE_NAME[d.role] || d.role}`);
      setTimeout(() => location.reload(), 1500);
    });
    es.addEventListener("closed", (e) => {
      if (S.host) return;
      const d = JSON.parse(e.data);
      document.body.append(h("div", { class: "modal-back" }, h("div", { class: "modal" }, h("h2", {}, `${d.game} was closed`), h("div", { class: "muted" }, "The owner opened another game. If they share it with you, they'll let you in again."), h("div", { class: "toolbar", style: { marginTop: "12px" } }, h("button", { class: "gold", onclick: () => location.reload() }, "Try again")))));
    });
    es.addEventListener("suggestion", (e) => { const d = JSON.parse(e.data); toast(`${d.by} suggested a change to “${d.name}”`); paintSuggestBadge(); if (S.view === "suggestions") V.suggestions(); });
    es.addEventListener("decided", async (e) => { const d = JSON.parse(e.data); toast(d.approve ? `The owner approved your change to “${d.name}”` : `The owner turned down your change to “${d.name}”${d.reason ? `: ${d.reason}` : ""}`); await loadWorld(); paintSuggestBadge(); if (S.view === "suggestions") V.suggestions(); else render(); });
  }
};
// a suggester's save: tell them once that it went to the owner
const prevSaveToast = window.toast;
let toldSuggest = false;
window.addEventListener("fw-suggested", () => { if (!toldSuggest) { toldSuggest = true; prevSaveToast("Sent to the owner for approval"); } paintSuggestBadge(); });

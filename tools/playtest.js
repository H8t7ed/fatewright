// Playtests the real app in a real (hidden) Edge window: clicks, typing, dialogs, then checks what the
// server saved. Uses the Chrome DevTools Protocol over WebSocket, no extra packages.
//   node tools/playtest.js   (starts its own copy of the app on port 7433 with throwaway data)
"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const APP_PORT = 7433;
const APP = `http://localhost:${APP_PORT}`;
const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, p, body) => { const r = await fetch(APP + p, { method, headers: { "Content-Type": "application/json", "x-fate-name": "Playtest" }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };

let results = [];
const check = (ok, what) => { results.push({ ok: !!ok, what }); console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); };

async function browser() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-playtest-"));
  const proc = spawn(EDGE, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, "--window-size=1500,1000", "about:blank"], { stdio: "ignore" });
  let tabs;
  for (let i = 0; i < 40; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (tabs.length) break; } catch { /* starting */ } await sleep(250); }
  const tab = tabs.find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value || a.description).join(" "));
  });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await send("Runtime.enable");
  await send("Page.enable");
  const js = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (!r.result) return undefined; // the page reloaded while this ran
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception ? r.result.exceptionDetails.exception.description : r.result.exceptionDetails.text);
    return r.result.result.value;
  };
  return { js, errors, close: () => { try { ws.close(); } catch {} proc.kill(); setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 1500); },
    open: async (hash) => { await send("Page.navigate", { url: `${APP}/?notour&noprofile#${hash}` }); await sleep(1500); },
    mouse: async (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }),
    key: async (key, code) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: key === "Delete" ? 46 : 8 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: key === "Delete" ? 46 : 8 }); },
    unsize: () => send("Emulation.clearDeviceMetricsOverride"),
    size: (w, hgt, mobile) => send("Emulation.setDeviceMetricsOverride", { width: w, height: hgt, deviceScaleFactor: 1, mobile: !!mobile }) };
}

// page helpers, run inside the app
const H = `
  const q = (sel) => document.querySelector(sel);
  const all = (sel) => [...document.querySelectorAll(sel)];
  const byText = (sel, text) => all(sel).find((e) => e.textContent.trim().startsWith(text));
  const click = (el) => { if (!el) throw new Error("nothing to click"); el.click(); };
  const type = (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.confirm = () => true; window.prompt = (m, d) => window.__prompt ?? d;
`;

// A private copy of the app with throwaway data, so the playtest never touches your projects or open window.
async function startApp() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "fw-data-"));
  globalThis.FW_DATA = data;
  const proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env: { ...process.env, FATE_PORT: String(APP_PORT), FATE_HOST: "127.0.0.1", FATE_DATA: data, FATE_NO_PLUGIN: "1", FATE_NO_STUDIO: "1" }, stdio: "ignore" });
  for (let i = 0; i < 40; i++) { try { await api("GET", "/api/version"); break; } catch { await sleep(250); } }
  return { stop: () => { proc.kill(); setTimeout(() => fs.rmSync(data, { recursive: true, force: true }), 1000); } };
}

async function main() {
  const app = await startApp();
  await api("POST", "/api/projects", { name: "Playtest", from: "blank" });
  const b = await browser();
  try {
    // ---------------------------------------------------------------- home: new game from a template, open games, settings
    await b.open("home");
    const homeOk = await b.js(`return { recent: !!document.querySelector(".home .section h2"), cards: document.querySelectorAll(".home .gcard").length }`);
    check(homeOk.recent && homeOk.cards >= 5, `home shows recent games, your games and templates (${homeOk.cards} cards)`);
    await b.js(`${H} click(byText("button", "+ New game")); await wait(400); type(q(".modal input"), "Sailor Test"); click(all(".modal .gcard").find((e) => e.textContent.includes("Action game"))); await wait(100);
      const tp = all(".modal input[type=checkbox]")[0]; tp.checked = true; click(byText(".modal button", "Create")); await wait(2500);`);
    let pr = await api("GET", "/api/projects");
    const sailor = pr.list.find((x) => x.name === "Sailor Test");
    check(sailor && pr.current === sailor.id && sailor.quests === 2 && sailor.coverColor, "new game from the Action template is made, opened, with a cover");
    check(sailor && sailor.testPlaces.length === 1, "its test place was made");
    const hello = await api("GET", `/api/roblox/hello?place=0&game=0&name=${encodeURIComponent(sailor.testPlaces[0].name + ".rbxlx")}`);
    check(hello.project && hello.project.id === sailor.id, "the plugin finds the test place's game by its name");
    await b.open("home");
    await b.js(`${H} click(all(".home .gcard").find((e) => e.textContent.includes("Playtest"))); await wait(1500);`);
    pr = await api("GET", "/api/projects");
    check(pr.list.find((x) => x.id === pr.current).name === "Playtest", "clicking a game on Home opens it");
    await b.open("settings");
    await b.js(`${H} click(byText(".seg button", "Light")); await wait(300);`);
    const light = await b.js(`return document.body.classList.contains("light")`);
    await b.js(`${H} click(all(".swatch.wide").find((e) => e.title === "ocean")); await wait(300);`);
    const bg = await b.js(`return document.body.classList.contains("has-bg") && getComputedStyle(document.querySelector("#bg-layer")).backgroundImage.includes("gradient")`);
    check(light && bg, "settings: light theme and a background apply");
    await b.js(`${H} click(byText(".seg button", "Open the last game")); await wait(600);`);
    check((await api("GET", "/api/settings")).startScreen === "last", "settings: start-up choice is saved");
    await b.js(`localStorage.removeItem("fw-look"); location.hash = "#dashboard"; await new Promise((r) => setTimeout(r, 500));`);

    // ---------------------------------------------------------------- people: host approval, roles, locks, privacy
    const share = await api("GET", "/api/share");
    const guest = (method, p, body, token = "guesttoken0001") => fetch(APP + p, { method, headers: { "Content-Type": "application/json", "cf-ray": "test", "x-fate-code": share.code, "x-fate-guest": token, "x-fate-name": "Ana" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
    await b.open("home");
    let g = await guest("GET", "/api/hello");
    check(g.pending && !g.ok, "a friend with the right code waits for the host");
    check((await guest("GET", "/api/world")).status === 401, "a waiting friend can't read the game");
    await new Promise((r) => setTimeout(r, 800));
    const knock = await b.js(`return document.querySelector("#knocks .knock") ? document.querySelector("#knocks .knock").textContent : ""`);
    check(/Ana wants to join/.test(knock), "the host sees “Ana wants to join”");
    await b.js(`${H} click(all("#knocks button").find((e) => e.textContent.includes("Can edit"))); await wait(800);`);
    g = await guest("GET", "/api/hello");
    check(g.ok && g.role === "editor", "after “Let in to edit” the friend is an editor");
    await api("POST", "/api/scan/settings", { autoAdd: false });
    await api("PUT", "/api/meta", { scan: undefined });
    const gw = (await guest("GET", "/api/world")).world;
    check(gw && !(gw.meta.scan && gw.meta.scan.folder), "the host's folders aren't sent to friends");
    await api("POST", "/api/project/locks", { templates: true });
    const tl = await guest("PUT", "/api/item/templates", { id: "t_x", name: "Mine", sections: [] });
    check(tl.status === 403 && tl.locked === "templates", "a locked thing refuses a friend's change on the server");
    const ml = await guest("PUT", "/api/meta", { locks: {}, allowCodeEdits: true });
    const w2 = (await api("GET", "/api/world")).world;
    check(w2.meta.locks.templates === true && !w2.meta.allowCodeEdits, "a friend can't unlock or allow code edits through the game's settings");
    const src = await guest("GET", "/api/scan/source?path=x");
    check(src.status === 403, "a friend can't read the game's scanned scripts");
    await api("POST", "/api/project/config", { scanMode: "manual" });
    const poll = await api("GET", `/api/roblox/poll?place=0&game=0&project=${pr.current}`);
    check(poll.scanMode === "manual", "the game's scan mode reaches the plugin");
    await api("POST", "/api/guests/decide", { token: "guesttoken0001", role: "denied" });
    check((await guest("GET", "/api/hello")).denied, "a removed friend is shut out");
    check((await guest("GET", "/api/hello", null, "othertoken0002")).pending, "a new person with the same code still has to ask");
    // look + suggest: a friend's change waits for the owner, who approves it in the app
    const sg = (method, p, body) => fetch(APP + p, { method, headers: { "Content-Type": "application/json", "cf-ray": "test", "x-fate-code": share.suggestCode, "x-fate-guest": "suggester0003", "x-fate-name": "Ben" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
    await api("POST", "/api/projects/open", { id: sailor.id });
    check((await sg("GET", "/api/hello")).pending, "a “look + suggest” friend waits for the host too");
    await sleep(800);
    await b.js(`${H} click([...all("#knocks .knock").find((k) => k.textContent.includes("Ben")).querySelectorAll("button")].find((e) => e.textContent.includes("Look + suggest"))); await wait(800);`);
    check((await sg("GET", "/api/hello")).role === "suggester", "the host let them in as “look + suggest”");
    await sg("POST", "/api/profile", { name: "Ben", title: "Builder", color: "#6fa8d6" });
    const qBefore = (await api("GET", "/api/world")).world.quests.find((x) => x.id === "clear_the_harbor");
    const sres = await sg("PUT", "/api/item/quests", { ...qBefore, name: "Clear the Docks", __base: qBefore });
    const qStill = (await api("GET", "/api/world")).world.quests.find((x) => x.id === "clear_the_harbor");
    check(sres.suggested && qStill.name === "Clear the Harbor", "their edit becomes a suggestion; the game doesn't change yet");
    check((await sg("PUT", "/api/meta", { name: "Hacked" })).status === 403, "a suggester can't change anything else");
    await b.open("suggestions");
    const sugText = await b.js(`return document.querySelector("#main").textContent`);
    check(/Ben/.test(sugText) && /Clear the Docks/.test(sugText), "the owner sees Ben's suggestion with what changed");
    await b.js(`${H} click(byText("#main button", "Approve")); await wait(1200);`);
    check((await api("GET", "/api/world")).world.quests.find((x) => x.id === "clear_the_harbor").name === "Clear the Docks", "approving puts the change in");
    await sg("DELETE", "/api/item/quests/clear_the_harbor");
    await b.open("suggestions");
    await b.js(`${H} click(byText("#main button", "Turn down")); await wait(1000);`);
    check(!!(await api("GET", "/api/world")).world.quests.find((x) => x.id === "clear_the_harbor"), "turning down a delete keeps the quest");
    const pres = await api("GET", "/api/profiles");
    check(Object.values(pres).some((x) => x.name === "Ben" && x.title === "Builder"), "profiles are kept (name, role in the team)");
    // one shared game: friends see only it; switching asks first; approvals are per game
    const gl = await guest("GET", "/api/projects", null, "sharetest0004");
    check(gl.status === 401, "someone not let in sees no games at all");
    await api("POST", "/api/guests/decide", { token: "suggester0003", role: "editor" });
    const bl = await sg("GET", "/api/projects");
    check(bl.list.length === 1 && bl.list[0].id === sailor.id, `a friend only sees the shared game (${bl.list.map((x) => x.name).join(", ")})`);
    check((await fetch(`${APP}/covers/${pr.current}?code=${share.suggestCode}`, { headers: { "cf-ray": "t", "x-fate-guest": "suggester0003" } })).status === 404, "and can't load another game's cover");
    await api("PUT", "/api/meta", { profile: { tagline: "Sail, fight, get stronger", description: "A test game.", genre: "Action", status: "Prototype", links: [], team: [{ who: "suggester0003", name: "Ben", title: "Builder" }] } });
    await b.open("about-game");
    const about = await b.js(`return document.querySelector("#main").textContent`);
    check(/Sail, fight, get stronger/.test(about) && /Ben/.test(about) && /Builder/.test(about), "the game's profile shows on About this game, with its team");
    const ctrl = new AbortController();
    fetch(`${APP}/api/live?code=${share.suggestCode}&guest=suggester0003&name=Ben`, { headers: { "cf-ray": "t" }, signal: ctrl.signal }).then((r) => r.body.getReader().read()).catch(() => {});
    await sleep(800);
    const sw1 = await fetch(APP + "/api/projects/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: pr.current }) });
    check(sw1.status === 409, "opening another game while a friend is in asks first");
    // click Ben's name: change what he can do
    await b.open("dashboard");
    await sleep(800);
    await b.js(`${H} click(all("#presence .who.clickable").find((e) => e.textContent.includes("Ben"))); await wait(300); click(all(".popmenu button").find((e) => e.textContent.includes("Look only"))); await wait(800);`);
    const benRole = (await api("GET", "/api/guests")).people.find((x) => x.token === "suggester0003");
    check(benRole && benRole.role === "viewer", "clicking a name lets the owner change what they can do");
    await api("POST", "/api/projects/open", { id: pr.current, force: true });
    ctrl.abort();
    check((await sg("GET", "/api/hello")).pending, "in the other game the same friend has to be let in again");
    await api("POST", "/api/project/locks", { templates: false });
    const bdir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-bk-"));
    await api("PUT", "/api/settings", { backupFolder: bdir, backupEvery: "6h", backupCopies: 2 });
    for (let i = 0; i < 3; i++) { await api("POST", "/api/backup/now", {}); await sleep(1100 * 60 > 0 ? 60 : 0); }
    const copies = fs.readdirSync(bdir).filter((f) => f.startsWith("Fatewright backup "));
    check(copies.length >= 1 && copies.length <= 2 && fs.existsSync(path.join(bdir, copies[0], "projects")), `extra backups land in the chosen folder and only the newest are kept (${copies.length})`);
    fs.rmSync(bdir, { recursive: true, force: true });
    await b.open("settings");
    const sections = await b.js(`return [...document.querySelectorAll(".settings-index a")].map((a) => a.textContent).join(", ")`);
    check(/This game/.test(sections) && /People & sharing/.test(sections) && /Accessibility/.test(sections), `settings sections: ${sections}`);

    // phone size
    await b.size(390, 844, true);
    await b.open("home");
    const phone = await b.js(`return { toggle: getComputedStyle(document.querySelector("#nav-toggle")).display !== "none", navHidden: document.querySelector(".side").getBoundingClientRect().right <= 5, cards: document.querySelectorAll(".home .gcard").length }`);
    await b.js(`document.querySelector("#nav-toggle").click(); await new Promise((r) => setTimeout(r, 400));`);
    const opened = await b.js(`return document.querySelector(".side").getBoundingClientRect().left >= -1`);
    check(phone.toggle && phone.navHidden && opened && phone.cards > 0, "phone layout: menu button, the side menu slides in, Home fits");
    await b.unsize();

    // ---------------------------------------------------------------- one window at a time
    await b.open("dashboard");
    await sleep(600);
    const second = new AbortController();
    fetch(`${APP}/api/live?name=Host`, { signal: second.signal }).then((r) => r.body.getReader().read()).catch(() => {});
    await sleep(900);
    check(await b.js(`return !!document.querySelector(".takeover")`), "opening a second window: the first one steps aside");
    await b.js(`${H} setTimeout(() => click(byText(".takeover button", "Use this window")), 50); return 1;`);
    await sleep(2500);
    check(!(await b.js(`return !!document.querySelector(".takeover")`)), "“Use this window instead” takes it back");
    second.abort();

    // ---------------------------------------------------------------- deleting a quest from its editor
    await api("PUT", "/api/item/quests", { id: "delete_me", name: "Delete me", outcomes: [], steps: [] });
    await b.open("quests/delete_me");
    await b.js(`${H} click(all(".editor button").find((e) => e.textContent.trim() === "Delete")); await wait(1200);`);
    check(!(await api("GET", "/api/world")).world.quests.some((x) => x.id === "delete_me"), "deleting a quest from its page removes it");

    // ---------------------------------------------------------------- storyboard (Story tab) with REAL mouse input
    await b.open("board");
    const sb = async () => (await api("GET", "/api/world")).world.board.cards;
    const startCards = (await sb()).length;
    await b.js(`${H} click(byText("button", "+ Card")); await wait(900);`);
    check((await sb()).length === startCards + 1, "storyboard: + Card adds a card");
    const drag = async (x1, y1, x2, y2) => { await b.mouse("mouseMoved", x1, y1); await b.mouse("mousePressed", x1, y1); for (let i = 1; i <= 8; i++) await b.mouse("mouseMoved", x1 + ((x2 - x1) * i) / 8, y1 + ((y2 - y1) * i) / 8); await b.mouse("mouseReleased", x2, y2); await sleep(700); };
    let rect = await b.js(`const r = [...document.querySelectorAll(".bcard")].pop().getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 20 }`);
    await b.js(`window.__ev = []; for (const t of ["mousedown", "mousemove", "mouseup", "pointerdown"]) window.addEventListener(t, (e) => window.__ev.push(t + ":" + (e.target.className || e.target.tagName)), true); return 1`);
    const before1 = (await sb()).slice(-1)[0];
    await drag(rect.x, rect.y, rect.x + 160, rect.y + 90);
    const after1 = (await sb()).slice(-1)[0];
    console.log("DEBUG events:", await b.js(`const c = {}; for (const e of window.__ev) c[e] = (c[e] || 0) + 1; return JSON.stringify(c) + " | local board last card: " + JSON.stringify(S.world.board.cards.slice(-1)[0]) + " | view: " + S.view`));
    const selected1 = await b.js(`return String(window.getSelection())`);
    check(after1.x !== before1.x && after1.y !== before1.y, `storyboard: dragging a card moves it (${before1.x},${before1.y} → ${after1.x},${after1.y})`);
    check(selected1 === "", `storyboard: dragging a card doesn't highlight text (${JSON.stringify(selected1.slice(0, 30))})`);
    await drag(700, 600, 900, 700);
    check((await b.js(`return String(window.getSelection())`)) === "", "storyboard: dragging the background doesn't highlight text");
    rect = await b.js(`const r = [...document.querySelectorAll(".bcard")].pop().getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 20 }`);
    await b.mouse("mousePressed", rect.x, rect.y); await b.mouse("mouseReleased", rect.x, rect.y); await sleep(300);
    const del = await b.js(`const d = [...document.querySelectorAll(".canvas .toolbar button")].find((e) => e.textContent.trim() === "Delete"); const r = d.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`);
    await b.mouse("mousePressed", del.x, del.y); await b.mouse("mouseReleased", del.x, del.y); await sleep(1200);
    check((await sb()).length === startCards, `storyboard: select a card + Delete removes it (cards: ${(await sb()).length}, expected ${startCards})`);
    await b.js(`${H} click(byText("button", "+ Card")); await wait(900);`);
    rect = await b.js(`const r = [...document.querySelectorAll(".bcard")].pop().getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 20 }`);
    await b.mouse("mousePressed", rect.x, rect.y); await b.mouse("mouseReleased", rect.x, rect.y); await sleep(300);
    await b.key("Delete", "Delete"); await sleep(1200);
    check((await sb()).length === startCards, "storyboard: the Delete key removes the selected card");
    await b.js(`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); await new Promise((r) => setTimeout(r, 1500));`);
    check((await sb()).length === startCards + 1, "storyboard: Ctrl+Z brings a deleted card back");

    // ---------------------------------------------------------------- board: create, edit, delete
    await b.open("d-board");
    await b.js(`${H} click(byText("button", "+ New card")); await wait(300); click(byText(".modal button", "Bug Report")); await wait(1200);`);
    let cards = (await api("GET", "/api/world")).world.cards;
    check(cards.length === 1 && cards[0].template === "bug", "new card from a template is saved");
    await b.js(`${H} type(q(".title-input"), "Wings clip through cape"); await wait(200); type(all(".card-editor textarea")[0], "The wings go through the cape when flying"); await wait(1200);`);
    cards = (await api("GET", "/api/world")).world.cards;
    check(cards[0] && cards[0].title === "Wings clip through cape" && /wings go through/.test(cards[0].values["bug..what"] || ""), "typing in the card saves it");
    // the reported bug: delete right after typing
    await b.js(`${H} type(q(".title-input"), "Wings clip through cape!"); await wait(100); click(byText(".card-editor button", "Delete")); await wait(2500);`);
    cards = (await api("GET", "/api/world")).world.cards;
    check(cards.length === 0, `deleting a card removes it for good (cards left: ${cards.length})`);
    const visible = await b.js(`return document.querySelectorAll(".kcard").length`);
    check(visible === 0, "the deleted card is gone from the board");
    await b.js(`${H} document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); await wait(1500);`);
    cards = (await api("GET", "/api/world")).world.cards;
    check(cards.length === 1 && cards[0].title.startsWith("Wings clip"), "Ctrl+Z brings a deleted card back");
    await b.js(`${H} location.hash = "#d-board/" + ${JSON.stringify("")} ; await wait(300); click(all(".kcard")[0]); await wait(400); click(byText(".card-editor button", "Delete")); await wait(1500);`);
    check((await api("GET", "/api/world")).world.cards.length === 0, "it can be deleted again after the undo");

    // ---------------------------------------------------------------- Design board: drag a card to another column (real drag events), Delete key
    await api("PUT", "/api/item/cards", { id: "card_dnd", title: "Drag me", template: "feature", column: "Requested", values: { "feature..what": "x" }, labels: [], created: Date.now() });
    await b.open("d-board");
    await b.js(`const card = [...document.querySelectorAll(".kcard")].find((e) => e.textContent.includes("Drag me"));
      const col = [...document.querySelectorAll(".kcol")].find((e) => e.textContent.startsWith("Approved"));
      const dt = new DataTransfer();
      card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
      col.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
      col.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise((r) => setTimeout(r, 1200)); return 1;`);
    check(((await api("GET", "/api/world")).world.cards.find((x) => x.id === "card_dnd") || {}).column === "Approved", "Design board: dragging a card to another column moves it");
    await b.js(`${H} click([...document.querySelectorAll(".kcard")].find((e) => e.textContent.includes("Drag me"))); await wait(500); document.activeElement && document.activeElement.blur(); return 1;`);
    await b.key("Delete", "Delete"); await sleep(1500);
    check(!(await api("GET", "/api/world")).world.cards.some((x) => x.id === "card_dnd"), "Design board: the Delete key deletes the open card");

    // ---------------------------------------------------------------- required fields gate
    await b.js(`${H} click(byText("button", "+ New card")); await wait(300); click(byText(".modal button", "Bug Report")); await wait(1200);
      const sel = all(".card-editor select")[0]; sel.value = "Approved"; sel.dispatchEvent(new Event("change", { bubbles: true })); await wait(1200);`);
    cards = (await api("GET", "/api/world")).world.cards;
    check(cards[0] && cards[0].column === "Requested", "a card with empty required fields can't be approved");
    await b.js(`${H} click(byText(".card-editor button", "Delete")); await wait(1500);`);
    check((await api("GET", "/api/world")).world.cards.length === 0, "second delete works too");

    // ---------------------------------------------------------------- story: kill X -> boss drops a moveset -> talk
    await api("PUT", "/api/item/npcs", { id: "bandit", name: "Bandit", kind: "enemy" });
    await api("PUT", "/api/item/npcs", { id: "sea_king", name: "Sea King", kind: "boss", drops: [{ item: "pearl", chance: 0.5, quest: "" }] });
    await api("PUT", "/api/item/npcs", { id: "old_wen", name: "Old Wen", kind: "quest giver" });
    await api("PUT", "/api/item/items", { id: "tide_moveset", name: "Tide Moveset", kind: "moveset", moves: ["Tide Slash"] });
    await api("PUT", "/api/item/items", { id: "pearl", name: "Pearl", kind: "treasure" });
    await b.open("quests");
    await b.js(`${H} click(byText("button", "+ New")); await wait(400); type(q(".modal input"), "The Sea King's Tide"); click(all(".modal .stat").find((e) => e.textContent.includes("boss drop"))); await wait(200); click(byText(".modal button", "Create")); await wait(1500);`);
    let world = (await api("GET", "/api/world")).world;
    let quest = world.quests.find((x) => x.name === "The Sea King's Tide");
    check(quest && quest.steps.length === 3 && quest.steps[1].kind === "drop", "quest template “Kill → boss drop → talk” makes 3 steps");
    quest.steps[0].target = "bandit"; quest.steps[0].count = 3;
    quest.steps[1].target = "sea_king"; quest.steps[1].item = "tide_moveset"; quest.steps[1].chance = 0.5;
    quest.steps[2].target = "old_wen";
    quest.outcomes[0].items = [{ item: "tide_moveset", count: 0 }];
    await api("PUT", "/api/item/quests", quest);
    const issues = await api("GET", "/api/validate");
    check(!issues.some((i) => i.where === `quests:${quest.id}` && i.level === "error"), "the step quest has no errors");
    await b.open(`quests/${quest.id}`);
    const stepsShown = await b.js(`return [...document.querySelectorAll(".editor .steplist li")].map((l) => l.textContent)`);
    check(stepsShown.length === 3 && /Defeat 3 Bandit/.test(stepsShown[0]) && /Get Tide Moveset from Sea King/.test(stepsShown[1]) && /about 2 boss kills/.test(stepsShown[1]) && /Talk to Old Wen/.test(stepsShown[2]), `quest editor lists the steps: ${stepsShown.join(" / ")}`);
    await b.open("items/tide_moveset");
    const where = await b.js(`return [...document.querySelectorAll(".editor .card")].map((c) => c.textContent).find((t) => t.startsWith("Where to get it")) || ""`);
    check(/quest step in The Sea King's Tide/.test(where), "the moveset item shows where to get it");
    await b.open("play");
    const played = await b.js(`${H}
      const btn = (t) => all("#main button").find((e) => e.textContent.trim().startsWith(t));
      for (let i = 0; i < 3; i++) { click(btn("Kill one")); await wait(700); }
      let tries = 0; while (btn("Kill Sea King") && tries < 40) { click(btn("Kill Sea King")); await wait(500); tries++; }
      click(btn("Talk")); await wait(1200);
      return { tries, quests: [...document.querySelectorAll("#main .card")][0].textContent };`);
    check(played.tries >= 1 && !/The Sea King's Tide/.test(played.quests), `play mode: 3 kills, the boss dropped it after ${played.tries} tries, talked, quest done`);

    // ---------------------------------------------------------------- rebalance -> the game's files (a COPY of Cult's combat configs)
    const real = "C:/Users/joker/OneDrive/Documents/Visual Code/Cult/src/Shared/Cult/Shared/Configurations/Combat";
    if (fs.existsSync(real)) {
      const copy = fs.mkdtempSync(path.join(os.tmpdir(), "fw-game-"));
      fs.cpSync(real, copy, { recursive: true });
      const snapshot = () => Object.fromEntries(require("../scan.js").readFolder(copy).scripts.map((x) => [x.path, x.source]));
      const original = snapshot();
      await api("POST", "/api/scan/folder", { dir: copy });
      world = (await api("GET", "/api/world")).world;
      const sig = world.meta.combat.abilities.filter((a) => /Signatures/.test(a.full) && a.keys && a.keys.damage);
      const light = world.meta.combat.abilities.find((a) => /Sword › Light 1/.test(a.full));
      const changes = {};
      for (const a of [...sig.slice(0, 3), light]) changes[`game:${a.path}#${a.container}#${a.id}`] = { damage: Math.round(a.values.damage * 0.9 * 10) / 10, name: a.full };
      await api("PUT", "/api/item/passes", { id: "pass_pt", name: "Playtest pass", status: "approved", changes, created: Date.now() });
      await b.open("d-rebalance/pass_pt");
      await b.js(`${H} click(byText("button", "Put into the game")); await wait(800); const box = all(".modal input[type=checkbox]")[0]; box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); await wait(800); click(byText(".modal button", "Put 4 numbers")); await wait(1500);`);
      const after = snapshot();
      const changed = Object.keys(after).filter((k) => after[k] !== original[k]);
      check(changed.length === 2 && /Damage = 20\.7/.test(after["Signatures.luau"]) && /\{ 0\.14, 0\.08, 0\.18, 6\.3, BOX \}/.test(after["Classes/Sword.luau"]), `put into the game: changed ${changed.join(", ")}`);
      await b.open("d-rebalance/pass_pt");
      await b.js(`${H} click(byText("button", "Undo in the game")); await wait(800); click(byText(".modal button", "Put the old")); await wait(1500);`);
      const back = snapshot();
      check(Object.keys(original).every((k) => back[k] === original[k]), "undo in the game puts every file back exactly");
      fs.rmSync(copy, { recursive: true, force: true });
    }

    // ---------------------------------------------------------------- protection: headers, lockout, request limits, offline page
    const hres = await fetch(APP + "/");
    check(hres.headers.get("x-frame-options") === "DENY" && /frame-ancestors 'none'/.test(hres.headers.get("content-security-policy") || ""), "security headers are sent");
    const from = (ip, code) => fetch(APP + "/api/hello", { headers: { "cf-ray": "t", "cf-connecting-ip": ip, "x-fate-code": code, "x-fate-guest": "lockouttest01" } });
    for (let i = 0; i < 8; i++) await from("203.0.113.7", "WRONG" + i);
    const locked = await from("203.0.113.7", share.code);
    const other = await from("203.0.113.8", share.code);
    check(locked.status === 429 && other.status === 200, "8 wrong codes lock that visitor out (even with the right code); others aren't affected");
    const flood = await Promise.all(Array.from({ length: 200 }, () => fetch(APP + "/api/hello", { headers: { "cf-ray": "t", "cf-connecting-ip": "203.0.113.9" } }).then((r) => r.status)));
    check(flood.filter((x) => x === 429).length >= 50 && flood.filter((x) => x === 200).length >= 100, `a flood from one visitor gets slowed down (${flood.filter((x) => x === 429).length} of 200 refused)`);
    check((await fetch(APP + "/api/version")).status === 200, "the host on this PC is never limited");
    const off = await (await fetch(APP + "/offline.html")).text();
    const sw = await fetch(APP + "/sw.js");
    check(/Can't reach the PC/.test(off) && sw.ok, "the offline page and the phone app shell are there");

    // ---------------------------------------------------------------- your own tabs, the item move sheet, the world map from Studio
    await api("PUT", "/api/meta", { tabs: [{ id: "bloodlines", name: "Bloodlines", singular: "bloodline", fields: [{ id: "source", label: "Where from", kind: "text" }] }] });
    const tabPut = await api("PUT", "/api/item/bloodlines", { id: "sparda", name: "Sparda", rarity: "Mythical", description: "", buffs: [{ stat: "Damage", value: 25, note: "always" }], source: "Bloodline reroll", notes: "" });
    const wt = (await api("GET", "/api/world"));
    check(tabPut.ok && wt.collections.bloodlines && wt.world.bloodlines.length === 1, "a new tab is a real list you can add entries to");
    await b.open("bloodlines/sparda");
    const tabUi = await b.js(`return [!!document.querySelector("#nav a[href='#bloodlines']"), document.querySelector("#editor") ? document.querySelector("#editor").textContent : ""]`);
    check(tabUi[0] && /Buffs it gives/.test(tabUi[1]) && /Where from/.test(tabUi[1]), "the tab shows in the menu and its entries have buffs and the tab's own fields");
    await api("PUT", "/api/item/abilities", { id: "moon_slash", name: "Moon Blade › Moon Slash", group: "Moon Blade", damage: 30, cooldown: 6, range: 20 });
    await api("PUT", "/api/item/items", { id: "moon_blade", name: "Moon Blade", kind: "weapon", grade: "", moves: ["Moon Blade › Moon Slash"], description: "", notes: "" });
    await b.open("items/moon_blade");
    const sheet = await b.js(`return document.querySelector("#editor") ? document.querySelector("#editor").textContent : ""`);
    check(/Moves and numbers \(1\)/.test(sheet) && /Moon Slash/.test(sheet) && /6 s/.test(sheet) && /\b5\b/.test(sheet), "a sword's page lists its moves with damage, cooldown and damage per second");
    await api("PUT", "/api/item/locations", { id: "sun_island", name: "Sun Island", region: "", description: "", notes: "" });
    await api("PUT", "/api/item/npcs", { id: "quest_npc1", name: "Quest Giver 1", kind: "quest giver", notes: "" });
    const rgb = Buffer.alloc(4 * 2 * 3, 120);
    const shot = await api("POST", `/api/roblox/mapshot?place=123&project=${pr.current}`, { shotId: "t1", part: 1, parts: 1, data: rgb.toString("base64"), width: 4, height: 2, bounds: { minX: 0, maxX: 100, minZ: 0, maxZ: 50 }, placeName: "Test",
      pins: [{ kind: "island", name: "SunIsland", x: 50, z: 25, minX: 0, maxX: 100, minZ: 0, maxZ: 50 }, { kind: "npc", name: "QuestNPC1", x: 10, z: 10 }] });
    const wm = (await api("GET", "/api/world")).world;
    const sm = (wm.maps || []).find((m) => m.id === "studio_123");
    const png = sm ? await fetch(`${APP}/maps/${encodeURIComponent(sm.image)}`) : null;
    const pngBytes = png && png.ok ? Buffer.from(await png.arrayBuffer()) : Buffer.alloc(0);
    check(shot.ok && sm && sm.pins.length === 2 && pngBytes.slice(1, 4).toString() === "PNG", "a Studio picture becomes a PNG map with island and NPC pins");
    check(wm.npcs.find((n) => n.id === "quest_npc1").location === "sun_island", "an NPC standing on an island is placed on it");
    await api("POST", `/api/roblox/mapshot?place=123&project=${pr.current}`, { shotId: "t2", part: 1, parts: 1, data: rgb.toString("base64"), width: 4, height: 2, bounds: { minX: 0, maxX: 100, minZ: 0, maxZ: 50 }, placeName: "Test", area: "SunIsland",
      pins: [{ kind: "island", name: "SunIsland", x: 50, z: 25, minX: 0, maxX: 100, minZ: 0, maxZ: 50 }] });
    const wm2 = (await api("GET", "/api/world")).world;
    const close = (wm2.maps || []).find((m) => m.id === "studio_123_sunisland");
    check(close && /Sun Island close-up/.test(close.name) && (wm2.maps || []).some((m) => m.id === "studio_123"), "an island close-up is its own map next to the whole-world one");
    await b.open("map");
    check(await b.js(`return [...document.querySelectorAll("#main select option")].some((o) => o.textContent === "SunIsland")`), "the world map offers a close-up of each island");
    await api("PUT", "/api/meta", { itemKinds: [{ id: "pets", name: "Pets" }] });
    await api("PUT", "/api/item/items", { id: "fox", name: "Fox", kind: "pets", grade: "", moves: [], description: "", notes: "" });
    await b.open("swords");
    const ms = await b.js(`return [document.querySelector("#main h1") ? document.querySelector("#main h1").textContent : "", document.querySelector("#main").textContent.includes("Moon Blade"), !!document.querySelector("#nav a[href='#fists']"), [...document.querySelectorAll("#nav a")].some((a) => a.textContent.startsWith("Pets"))]`);
    check(/Swords/.test(ms[0]) && ms[2] && ms[3], "Movesets has Fists / Swords / Fruits sub-tabs and your own item category shows under Items");

    // ---------------------------------------------------------------- typing in a second field after the first one saved (bug report: "the stuff resets")
    await api("PUT", "/api/item/quests", { id: "typing_q", name: "Typing quest", type: "side", summary: "", objectives: [], outcomes: [] });
    await b.open("quests/typing_q");
    await b.js(`${H}
      const lab = (t) => all("#editor label").find((l) => l.childNodes[0] && l.childNodes[0].textContent.trim() === t);
      const typeIn = (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.blur(); };
      typeIn(lab("Name").querySelector("input"), "Typing quest 2"); await wait(1400);
      typeIn(lab("Starting situation").querySelector("textarea, input"), "typed after the first save"); await wait(1400);`);
    const tq = (await api("GET", "/api/world")).world.quests.find((q) => q.id === "typing_q");
    check(tq && tq.name === "Typing quest 2" && tq.summary === "typed after the first save", "a second field typed after the first save is saved too (it used to reset): " + JSON.stringify(tq && { name: tq.name, summary: tq.summary }));

    // ---------------------------------------------------------------- linked concepts: an update holds a moveset, which holds a bloodline
    await api("PUT", "/api/item/cards", { id: "card_upd", title: "Update 2", template: "concept", column: "Requested", labels: [], priority: "normal", values: { "info..types": ["Update"], "info..name": "Update 2", "update..version": "v2" }, links: [] });
    await b.open("d-concepts");
    await b.js(`${H}
      await newLinkedConcept(S.world.cards.find((c) => c.id === "card_upd"), "Moveset"); await wait(800);
      const mv = S.world.cards.find((c) => c.parent === "card_upd");
      await newLinkedConcept(mv, "Bloodline"); await wait(800);
      go("d-concepts"); await wait(600);`);
    const cw = (await api("GET", "/api/world")).world;
    const mvC = cw.cards.find((c) => c.parent === "card_upd"), blC = mvC && cw.cards.find((c) => c.parent === mvC.id);
    const tree = await b.js(`return [document.querySelectorAll("#main .ctree-row").length, document.querySelector("#main").textContent.includes("Update 2")]`);
    check(mvC && (mvC.values["info..types"] || []).includes("Moveset") && mvC.update === "v2" && blC && (blC.values["info..types"] || []).includes("Bloodline") && tree[0] >= 2 && tree[1], "an update concept holds a moveset concept which holds a bloodline concept, shown as a tree: " + JSON.stringify(tree));
    await b.open(`d-board/${mvC.id}`);
    const panel = await b.js(`return [!!document.querySelector(".linkbox"), (document.querySelector(".linkbox .crumbs") || {}).textContent || ""]`);
    check(panel[0] && /Update 2/.test(panel[1]), "a concept shows what it's part of and what's linked to it");

    // ---------------------------------------------------------------- balance desk: buffs, the damage chain, the fight simulator
    await b.open("d-loadout");
    const desk = await b.js(`
      const n1 = buffNum("+25%"), n2 = buffNum("x1.5"), n3 = buffNum("15-30");
      const fight = simulateFight({ moves: [{ dmg: 10, cd: 5, busy: 1 }], mult: 1, hp: 100, m1: null });
      S.calc.moveset = "moon_blade"; S.calc.picks = { bloodlines: "sparda" }; S.calc.crit = "never";
      const mv = movesOf(S.world.items.find((x) => x.id === "moon_blade"), abilityList())[0];
      const chain = hitChain(mv, S.calc);
      const bl = chain.links.find((l) => l.slot === "bloodlines");
      return [n1.pct, n2.mult, n3.pct, fight.time, bl && bl.factor, chain.links[0].factor, !!document.querySelector(".chainrow")];`);
    check(desk[0] === 25 && desk[1] === 1.5 && desk[2] === 22.5, "buff values are read as numbers (+25%, x1.5, 15-30)");
    check(desk[3] === 46, `the fight simulator waits for cooldowns and busy time (${desk[3]} s, expected 46)`);
    check(desk[4] === 1.25 && desk[5] === 30 && desk[6], "the calculator puts a bloodline's +25% into the damage chain");
    await api("PUT", "/api/meta", { calcRules: { statDamage: { perPoint: 10, where: "test" }, statFor: { Melee: "Melee", Sword: "Sword", Fruit: "Power" }, hp: { stat: "Defense", base: 100, perPoint: 50 }, enchant: { damagePerLevel: 4, hpPerLevel: 5, drPerLevel: 2, max: 10 } } });
    await b.open("d-loadout");
    const rules = await b.js(`
      Object.assign(S.calc, { moveset: "moon_blade", picks: {}, crit: "never", stats: { Melee: 1000, Sword: 5, Power: 0, Defense: 1000 } });
      const mv = movesOf(S.world.items.find((x) => x.id === "moon_blade"), abilityList())[0];
      const c = hitChain(mv, S.calc);
      const st = c.links.find((l) => /points/.test(l.what));
      return [st && st.what, st && st.factor, c.maxHp, levelPct("+25% +0.5%/level", 10), isOdds({ stat: "Damage", value: "12.5% chance" }), document.querySelector("#main").textContent.includes("Melee (this weapon)")];`);
    check(rules[0] === "Melee points" && rules[1] === 10000 && rules[2] === 50100 && rules[3] === 30 && rules[4] === true && rules[5], "stat points: the weapon's own stat x10 per point, Defense makes HP, levels and odds are read right: " + JSON.stringify(rules));

    // ---------------------------------------------------------------- bulk saves, CSV, AI access, Connect your AI
    const bulk = await api("POST", "/api/items/bulk", { type: "items", items: [{ id: "b1", name: "Bulk 1", kind: "material" }, { id: "b2", name: "Bulk 2", kind: "material" }, { id: "b3", name: "Bulk 3", kind: "material" }] });
    const wb = (await api("GET", "/api/world")).world;
    check(bulk.saved === 3 && ["b1", "b2", "b3"].every((id) => wb.items.some((x) => x.id === id)), "a bulk save writes many entries at once");
    await b.open("dashboard");
    const rt = await b.js(`const t = toCsv([{ id: "a", name: 'Say "hi", ok', n: 2 }], ["id", "name", "n"]); const back = parseCsv(t); return [back[1][1], back[1][2]]`);
    check(rt[0] === 'Say "hi", ok' && rt[1] === "2", "CSV export and import keep commas and quotes");
    await api("POST", "/api/project/config", { aiAccess: "read" });
    const aiWrite = await fetch(APP + "/api/item/notes", { method: "PUT", headers: { "Content-Type": "application/json", "x-fate-ai": "1", "x-fate-name": "Claude" }, body: JSON.stringify({ id: "ai_note", title: "AI note", body: "", tags: [] }) });
    await api("POST", "/api/project/config", { aiAccess: "edit" });
    check(aiWrite.status === 403, "with AI access 'only read', an AI app can't change anything");
    const conn = await api("GET", "/api/ai/connect");
    check(/claude mcp add fatewright/.test(conn.claudeCode) && conn.skillExists, "Connect your AI gives the command, the config and the skill");

    // ---------------------------------------------------------------- teams and concepts: uploads, clips, categories, areas
    const png1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const up = await api("POST", "/api/uploads", { name: "ref.png", dataUrl: png1 });
    const got = await fetch(APP + "/uploads/" + up.file);
    check(up.ok && up.kind === "image" && got.ok, "an image uploads and is served back for cards");
    await api("PUT", "/api/meta", { categories: [{ id: "catbuffs", name: "Buffs", tabs: ["bloodlines"] }] });
    await b.open("d-board");
    const cc = await b.js(`return [!!BUILTIN_TEMPLATES.find((t) => t.id === "concept"), youtubeId("https://youtu.be/dQw4w9WgXcQ"), timeToSec("20:53"), timeToSec("1:02:03")]`);
    check(cc[0] && cc[1] === "dQw4w9WgXcQ" && cc[2] === 1253 && cc[3] === 3723, "the Concept card exists and video clips read their start and end");
    await b.open("bloodlines");
    const catNav = await b.js(`return [...document.querySelectorAll("#nav a")].map((a) => a.textContent).join("|")`);
    check(/\+ New category/.test(catNav) && /Buffs/.test(catNav) && /\+ Add tab/.test(catNav), "your categories show in the menu with + Add tab");
    const T = "guestteam0009";
    await guest("GET", "/api/hello", null, T);
    await api("POST", "/api/guests/decide", { token: T, role: "editor" });
    await api("POST", "/api/guests/team", { token: T, team: "Concept team", areas: ["story"] });
    const offArea = await guest("PUT", "/api/item/items", { id: "team_sword", name: "Team Sword", kind: "weapon", grade: "", moves: [], description: "", notes: "" }, T);
    const inArea = await guest("PUT", "/api/item/notes", { id: "team_note", title: "Concept note", body: "", tags: [] }, T);
    check(offArea.suggested === true && !inArea.suggested && inArea.ok, "an editor limited to Story: a World change becomes a suggestion, a Story change goes in");

    // ---------------------------------------------------------------- balance tools: snapshots, passes for any number, paid random check
    const bt = await b.js(`
      const d = diffSnapshots({ races: { a: { name: "A", traits: ["+10% Damage"] }, b: { name: "B" } } }, { races: { a: { name: "A", traits: ["+20% Damage"] }, c: { name: "C" } } });
      const pass = { id: "p_x", name: "Test pass", status: "draft", changes: { "entry:races:a:0": { kind: "entry", type: "races", id: "a", index: 0, name: "A: Damage", stat: "Damage", from: "+10%", to: "+20%", reason: "undertuned" } }, notes: "" };
      const notes = patchNotes(pass, []);
      return [d.map((x) => x.kind).sort().join(","), notes.includes("A: Damage**: +10% → +20%"), Array.isArray(checkTargets())];`);
    check(bt[0] === "Added,Changed,Removed", "snapshots show what was added, changed and removed");
    check(bt[1], "a race change in a pass shows in the patch notes");
    check(bt[2], "targets are checked without errors");
    const plugA = (m, pth, body) => fetch(APP + pth, { method: m, headers: { "Content-Type": "application/json", "x-fate-plugin": "1.6.0", "x-fate-plugin-id": "test-plugin-0" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
    await plugA("POST", `/api/roblox/scan?place=556&project=${pr.current}`, { scripts: [{ path: "ServerScriptService/Shop", source: "local PolicyService = game:GetService('PolicyService')\nlocal info = PolicyService:GetPolicyInfoForPlayerAsync(p)" }], instances: [], placeName: "T" });
    await api("PUT", "/api/item/items", { id: "aura_crate_product", name: "10 Aura Crate Product", kind: "treasure", grade: "", moves: [], description: "", notes: "" });
    const pr2 = await api("GET", "/api/checks/paidrandom");
    check(pr2.policy.length >= 1 && pr2.items.some((x) => x.name === "10 Aura Crate Product"), "the paid random items check finds the PolicyService call and the crate");

    // ---------------------------------------------------------------- plugin 1.6: kept scan, skip folders, delta scans, health, commands
    const plug = (m, p, body) => fetch(APP + p, { method: m, headers: { "Content-Type": "application/json", "x-fate-plugin": "1.6.0", "x-fate-plugin-id": "test-plugin-1" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
    const q1 = "local QuestConfig = { Quests = { { id = 'wolf', title = 'Wolves', requirements = { { npcType = 'Wolf', amount = 3 } } } } }\nreturn QuestConfig";
    const full = await plug("POST", `/api/roblox/scan?place=555&project=${pr.current}`, { scripts: [{ path: "ReplicatedStorage/QuestConfig", source: q1 }, { path: "ServerStorage/QuestConfig_BACKUP_2026", source: q1 }], instances: [], placeName: "T" });
    check(full.ok && full.skipped === 1, `a backup copy is skipped by the default skip folders (skipped ${full.skipped})`);
    const delta = await plug("POST", `/api/roblox/scan?place=555&project=${pr.current}`, { delta: true, scripts: [{ path: "ReplicatedStorage/Extra", source: "return {}" }], paths: ["ReplicatedStorage/QuestConfig", "ReplicatedStorage/Extra"], instances: [], placeName: "T" });
    check(delta.ok && delta.delta && delta.scripts === 2, `a changes-only scan adds to the stored one (${delta.scripts} scripts)`);
    const pdir = require("path").join(globalThis.FW_DATA, "projects", pr.current, "lastscan.json.gz");
    await new Promise((r) => setTimeout(r, 300));
    check(fs.existsSync(pdir), "the last scan is kept on disk (no new scan after a restart)");
    await api("POST", "/api/scan/request", { placeId: "555", full: true });
    const poll1 = await plug("GET", `/api/roblox/poll?place=555&project=${pr.current}&st=ok&ls=123&sc=2`);
    check(poll1.commands.some((c) => c.kind === "scan" && c.full) && poll1.mainScanner && Array.isArray(poll1.skip), "Scan now reaches the plugin, which is the main scanner and gets the skip list");
    const hl = await api("GET", "/api/scan/health");
    check(hl.plugins.some((x) => x.place === "555" && x.state === "ok" && x.online), "the app sees the plugin's health");
    const poll2 = await fetch(APP + `/api/roblox/poll?place=555&project=${pr.current}`, { headers: { "x-fate-plugin": "1.6.0", "x-fate-plugin-id": "test-plugin-2" } }).then((r) => r.json());
    check(poll2.mainScanner === false && poll2.others >= 1, "a second plugin in the same place doesn't scan (Team Create)");
    await api("POST", "/api/roblox/show", { placeId: "555", path: "Workspace/Wolf" });
    const poll3 = await plug("GET", `/api/roblox/poll?place=555&project=${pr.current}`);
    check(poll3.commands.some((c) => c.kind === "show" && c.path === "Workspace/Wolf"), "Show in Studio reaches the plugin");

    // ---------------------------------------------------------------- templates, stats, calculator pages open without errors
    for (const v of ["home", "gtemplates", "settings", "privacy", "terms", "licenses", "d-home", "d-roadmap", "d-templates", "d-stats", "d-damage", "d-calc", "d-rebalance", "scan", "projects", "dashboard", "quests", "map", "movesets", "fists", "swords", "fruits", "d-loadout", "d-fight", "d-bosses", "d-targets", "d-progress", "d-economy", "d-snapshots", "inbox", "people", "d-decisions", "d-concepts"]) {
      await b.open(v);
      const ok = await b.js(`return !!document.querySelector("#main h1, #main .split, #main .canvas")`);
      check(ok, `page ${v} opens`);
    }
    check(b.errors.length === 0, `no errors in the page${b.errors.length ? ": " + b.errors.slice(0, 3).join(" | ") : ""}`);
  } catch (e) {
    check(false, `playtest crashed: ${e.message}`);
  } finally {
    b.close();
    app.stop();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exitCode = failed ? 1 : 0;
}
main();

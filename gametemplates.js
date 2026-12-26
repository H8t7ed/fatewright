// Starting points for a new game (the Home screen's "New game" and template row).
"use strict";

const TEMPLATES = [
  { id: "blank", name: "Blank game", tip: "Nothing in it yet", cover: "linear-gradient(135deg,#2b3242,#151922)" },
  { id: "story", name: "Story RPG", tip: "Timed quests whose consequences spread: a village, a caravan, bandits", cover: "linear-gradient(135deg,#7a5a24,#2b1d0b)" },
  { id: "action", name: "Action game", tip: "Kill enemies, beat a boss for its moveset, talk to someone: quest steps, drops, moves", cover: "linear-gradient(135deg,#1d5f86,#0b1d33)" },
  { id: "design", name: "Design board only", tip: "Just the Design tab: board with sample cards, roadmap, rebalance", cover: "linear-gradient(135deg,#5b3f8f,#1b1130)" },
];

function outcome(id, label, kind, extra = {}) {
  return { id, label, kind, description: "", effects: [], memories: [], attitude: [], schedule: [], unlocks: [], blocks: [], items: [], rewards: "", ...extra };
}

function action(base) {
  const w = base;
  w.meta.notes = "Action game template: quests made of steps (kill, boss drop, talk). The game reports them with story:Killed and story:Progress.";
  w.variables.push({ id: "bounty", name: "Bounty", type: "number", initial: 0, min: 0, category: "Player", description: "How wanted the player is." });
  w.locations.push({ id: "harbor", name: "Starter Harbor", region: "Starter Island", description: "Where every player starts." }, { id: "reef", name: "Shark Reef", region: "Starter Island", description: "The boss's lair." });
  w.items.push(
    { id: "tide_moveset", name: "Tide Moveset", kind: "moveset", grade: "rare", moves: ["Tide Slash", "Undertow", "Riptide Dash"], description: "Water moves, dropped by the Reef Shark boss during its quest." },
    { id: "pearl", name: "Pearl", kind: "treasure", grade: "common", description: "Sells for money." },
    { id: "basic_sword", name: "Basic Sword", kind: "weapon", grade: "common", description: "Every player starts with one." },
  );
  w.npcs.push(
    { id: "old_wen", name: "Old Wen", kind: "quest giver", location: "harbor", role: "Harbor master", description: "Gives the first quests.", attitude: 0, items: [], dialogue: [{ condition: "", line: "The reef's been dangerous lately." }], drops: [] },
    { id: "bandit", name: "Bandit", kind: "enemy", level: 1, health: 100, location: "harbor", role: "Enemy", description: "Weak enemies near the harbor.", attitude: -50, items: [], dialogue: [], drops: [{ item: "pearl", chance: 0.2, quest: "" }] },
    { id: "reef_shark", name: "Reef Shark", kind: "boss", level: 10, health: 2500, location: "reef", role: "Boss", description: "The island's first boss.", attitude: -100, items: [], dialogue: [], drops: [{ item: "pearl", chance: 1, quest: "" }] },
  );
  w.quests.push(
    { id: "clear_the_harbor", name: "Clear the Harbor", type: "side", giver: "old_wen", location: "harbor", summary: "Bandits are robbing the docks.", startDay: 0, startCondition: "", locked: false, deadlineDays: 0,
      steps: [{ kind: "kill", target: "bandit", count: 10, item: "", chance: "", text: "" }, { kind: "talk", target: "old_wen", count: 1, item: "", chance: "", text: "" }],
      completeWith: "done", objectives: [], tags: [], notes: "", outcomes: [outcome("done", "Harbor cleared", "completed", { effects: [{ target: "bounty", op: "add", value: 1 }], unlocks: ["the_reef_shark"] })] },
    { id: "the_reef_shark", name: "The Reef Shark", type: "main", giver: "old_wen", location: "reef", summary: "Beat the Reef Shark and bring Old Wen what it drops.", startDay: 0, startCondition: "", locked: true, deadlineDays: 0,
      steps: [{ kind: "drop", target: "reef_shark", count: 1, item: "tide_moveset", chance: 0.25, text: "" }, { kind: "talk", target: "old_wen", count: 1, item: "", chance: "", text: "" }],
      completeWith: "done", objectives: [], tags: [], notes: "", outcomes: [outcome("done", "Got the Tide Moveset", "completed")] },
  );
  w.abilities.push(
    { id: "tide_slash", name: "Tide Slash", group: "Tide Moveset", damage: 30, cooldown: 4, range: 12 },
    { id: "undertow", name: "Undertow", group: "Tide Moveset", damage: 45, cooldown: 9, range: 20 },
    { id: "riptide_dash", name: "Riptide Dash", group: "Tide Moveset", damage: 20, cooldown: 6, range: 25 },
    { id: "sword_m1", name: "Sword M1", group: "Basic Sword", damage: 8, cooldown: 0.5, range: 6 },
  );
  return w;
}

function design(base) {
  const w = base;
  w.meta.design = { columns: ["Requested", "Approved", "In progress", "Review", "Done"] };
  const now = Date.now();
  w.cards.push(
    { id: "card_welcome", title: "Welcome: drag me to another column", template: "feature", column: "Requested", labels: ["start here"], priority: "normal", values: { "feature..what": "Cards are tasks made from templates. Open one to fill it in, then Copy for Discord." }, links: [], createdBy: "Fatewright", created: now },
    { id: "card_balance", title: "Example balance request", template: "balance", column: "Requested", labels: ["balance"], priority: "high", values: {}, links: [], createdBy: "Fatewright", created: now + 1, update: "v0.1" },
  );
  return w;
}

function make(templateId, emptyWorld) {
  if (templateId === "story") return require("./seed.js")();
  const w = emptyWorld();
  if (templateId === "action") return action(w);
  if (templateId === "design") return design(w);
  return w;
}

module.exports = { TEMPLATES, make };

---
name: fatewright
description: Work with Fatewright, a free local app for planning and balancing Roblox games (quests, NPCs, items, races, your own tabs, damage, rebalance passes, a design board). Use whenever someone asks to plan, read, import or balance a game in Fatewright, or says "put this in Fatewright", "add a quest", "rebalance", "what does damage do in my game", "make a card".
---

# Fatewright

Fatewright runs on the user's PC (http://localhost:7420). A Roblox Studio plugin reads their games (it never
changes code unless the user allows it per game). You work through the `fatewright` MCP tools.

## First steps
1. `fate_help`: the collections, the condition language, quest outcomes. Read it once.
2. `fate_projects`: which game is open. The tools act on the open game; if it's the wrong one, tell the user.
3. `fate_overview`: what's already there. Reuse existing ids (characters, items, places) instead of making new ones.

## Reading a game (any Roblox game)
- The user links the place in Studio (the plugin asks which game it belongs to) and the plugin scans.
- Quests the scan finds wait in Game quests until someone adds them. Fix misreads with mappings (Game quests >
  "Where the quests are"), never by hand-editing scanned data.
- Damage: Design > How damage works shows the formula Fatewright read, step by step, with how sure it is:
  seen in the code, worked out, assumed, unknown. Don't present unknown or assumed numbers as facts.
- The stat database lists every move with its damage per use (ticks, phases, several hits) and how long it
  keeps the player busy.
- Tabs: games add their own tabs (Bloodlines, Clans, Products...) grouped in categories. Each entry has name,
  rarity, description, buffs ([{ stat, value, note }]) and notes. A scan can make these tabs by itself.

## Writing
- `fate_upsert` for one entry, `fate_bulk_upsert` for many (one save, one undo step): always bulk for imports.
- After changes run `fate_validate` and fix what you caused. For quests with deadlines or consequences run
  `fate_simulate` to check the outcome happens.
- Quest steps: `steps: [{ kind: kill|talk|drop|collect|reach|use|custom, target, count, item, chance, text }]` and
  `completeWith`. Enemies and bosses are characters with `kind` and `drops`.
- Link everything you read from the game to its script and line (in notes), so people can check it.

## Balancing
- Balance desk (Balance workspace): damage calculator (a build: moveset + gear + race + tabs + stat points),
  fight simulator (time to kill / time to die), boss check, targets and outliers, rolls and economy.
- Suggest changes as Balance Change cards and a rebalance pass (Design > Rebalance) left as a draft. The user
  approves passes; never approve one yourself.
- Putting numbers into the game's code only happens through an approved pass, with the per-game permission on,
  after the preview. If a game is read-only in Fatewright, nothing is written into it.

## Ask first
- Before deleting stored data, publishing anything, opening an online sharing link, or writing into a game.
- If the game's AI access is "suggest", your changes wait for the owner in Needs your OK; if "read", only read.

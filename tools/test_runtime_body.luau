local data = {
	Quests = {
		first_steps = { id = "first_steps", name = "First Steps", startDay = 0, outcomes = { { id = "done", kind = "completed", label = "Done", items = { { item = "gold", count = 50 } } } },
			steps = { { kind = "kill", target = "bandit", count = 3 }, { kind = "drop", target = "sea_king", item = "tide_moveset", chance = 1 }, { kind = "talk", target = "old_wen" } } },
	},
	Npcs = { bandit = { name = "Bandit" }, sea_king = { name = "Sea King", drops = { { item = "rare_fin", chance = 0 } } }, old_wen = { name = "Old Wen" } },
	Items = { tide_moveset = { name = "Tide Moveset" }, gold = { name = "Gold" } },
	Variables = {}, Events = {}, Factions = {}, Dialogues = {},
}
local story = StoryRuntime.new(data, nil, 1)
local log = {}
story.OnChange = function(kind, info) if kind == "step" then table.insert(log, info.Text .. " " .. info.Count .. "/" .. info.Need) end end
story:AdvanceTo(1)
print("status", story:QuestStatus("first_steps"), "step:", story:StepOf("first_steps").Text)
story:Killed("bandit"); story:Killed("bandit")
print("after 2 kills:", story:StepOf("first_steps").Text, story:StepOf("first_steps").Count)
story:Progress("talk", "old_wen") -- out of order: doesn't count
story:Killed("bandit")
print("now:", story:StepOf("first_steps").Text)
local drops = story:Killed("sea_king")
print("boss dropped:", table.concat(drops, ","), "inventory moveset:", story.State.Inventory.tide_moveset)
print("now:", story:StepOf("first_steps").Text)
story:Progress("talk", "old_wen")
print("status", story:QuestStatus("first_steps"), "gold", story.State.Inventory.gold)
print(table.concat(log, " | "))
assert(story:QuestStatus("first_steps") == "done" and story.State.Inventory.tide_moveset == 1 and story.State.Inventory.gold == 50)
print("RUNTIME TEST PASSED")

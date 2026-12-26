--!strict
-- style 1: a dictionary keyed by id
export type Quest = { Title: string, Description: string, Objectives: {any}, Rewards: {[string]: number}, NPC: string?, Requires: string? }

local NPCS = require(script.Parent.NPCs)

local QuestData: {[string]: Quest} = {
	["wolf_hunt"] = {
		Title = "Wolves at the Gate",
		Description = "Clear the wolves near " .. "the village.",
		NPC = "Elder Mo",
		Objectives = {
			{ Type = "Kill", Target = "Wolf", Amount = 5 },
			{ Type = "Talk", Target = "Elder Mo" },
		},
		Rewards = { Gold = 100, XP = 250 },
		TimeLimit = 600,
	},
	herb_run = {
		Title = "Herbs for the Healer",
		Description = [[Gather spirit herbs
from the ridge.]],
		NPC = NPCS.Healer,
		Requires = "wolf_hunt",
		Objectives = { "Collect 10 Spirit Herbs", "Bring them to the Healer" },
		Rewards = { Gold = 40 },
	},
}

function QuestData.Get(id: string): Quest?
	if not QuestData[id] then
		return nil
	end
	return QuestData[id]
end

return QuestData

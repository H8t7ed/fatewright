-- style 2: builder calls + table.insert, with code around it
local Quest = require(script.Quest)
local Quests = {}

table.insert(Quests, Quest.new({
	Id = "lost_ring",
	Name = "The Lost Ring",
	Giver = "Merchant Tao",
	Steps = { { Kind = "Reach", Zone = "OldWell" }, { Kind = "Collect", Item = "Jade Ring", Count = 1 } },
	Reward = "Jade Coin x5",
}))
table.insert(Quests, Quest.new({ Id = "bandits", Name = "Bandit Camp", Giver = "Captain Rhee", Steps = { { Kind = "Kill", Target = "Bandit", Count = 8 } } }))

local Service = {}
Service.Active = {}
function Service:Start(player)
	for _, q in Quests do
		if q.Id == "x" then
			while true do task.wait(1) end
		elseif q.Id == "y" then
			repeat task.wait() until false
		end
	end
end
Service.All = Quests
return Service

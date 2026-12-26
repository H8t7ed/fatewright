-- style 3: one module per quest, in a Quests folder
return {
	DisplayName = "Trial of the Azure Sect",
	Desc = "Prove yourself to the Azure Sect.",
	QuestGiver = "Elder Lin",
	Tasks = {
		{ Text = "Meditate at the shrine for 60 seconds" },
		{ Text = "Defeat the Trial Puppet" },
	},
	Prerequisites = { "bandits" },
}

--!nocheck
--[[
	StoryRuntime (Fatewright): runs a Fatewright story inside a Roblox game. Same rules as the app's
	simulator: quests become available, have deadlines and expire; outcomes change world values,
	attitudes and memories, give items, schedule later events, unlock and block quests; NPCs pick their
	line by condition; dialogue trees branch. One story per player (or one shared world).

	Installed and kept up to date by the Fatewright Studio plugin (ReplicatedStorage.Fatewright).

	local StoryRuntime = require(ReplicatedStorage.Fatewright.StoryRuntime)
	local StoryData = require(ReplicatedStorage.Fatewright.StoryData)
	local story = StoryRuntime.new(StoryData, savedState, player.UserId)   -- savedState from your DataStore, or nil
	story.OnChange = function(kind, info) ... end          -- "quest" | "event" | "action" | "inaction" | "dialogue"
	story:AdvanceTo(day)            -- move the story clock forward (deadlines, events, availability)
	story:Resolve(questId, outcomeId)  -- the player completed / failed / did it another way
	story:QuestStatus(questId)      -- "not_started" | "active" | "blocked" | <outcome id>
	story:ActiveQuests()            -- { { Id, Name, Deadline = day? } }
	story:Value(name)               -- a world value, or "quest.x", "npc.x", "memory.npc.key", "item.x", "day"
	story:Check(condition)          -- evaluate a Fatewright condition
	story:Bark(npcId)               -- the NPC's current one-liner (first dialogue rule that is true)
	local talk = story:Talk(dialogueId) -- talk.Line, talk.Speaker, talk.Choices; talk:Choose(choiceId); talk:Next()
	story:Serialize()               -- a plain table to save (DataStore-safe)

	Quest steps (kill X, talk to Y, get the moveset the boss drops...):
	story:Killed(npcId)             -- an NPC / enemy / boss died to this player: counts "kill" steps and
	                                   rolls its drops (its own drop table + quest-only drops). Returns the
	                                   item ids that dropped (already in the player's story inventory)
	story:Progress(kind, target, n?) -- anything else: "talk", npcId / "collect", itemId / "reach", placeId
	                                   / "use", itemId / "custom", text. Steps go in order; the last one
	                                   finishes the quest (with its "finish with" outcome)
	story:StepOf(questId)           -- { Index, Total, Text, Count, Need } of the current step, or nil

	StoryRuntime.Clock(secondsPerDay) -> function() return the current story day end  (os.time based)
	StoryRuntime.EnableTelemetry()  -- Studio playtests only: sends results to the Fatewright app
]]

local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")

local StoryRuntime = {}
StoryRuntime.__index = StoryRuntime

-- ------------------------------------------------------------------------------------------------
-- Conditions
-- ------------------------------------------------------------------------------------------------

type Token = { t: string, v: any }

local function tokenize(src: string): { Token }
	local tokens: { Token } = {}
	local i = 1
	local n = #src
	while i <= n do
		local c = string.sub(src, i, i)
		local two = string.sub(src, i, i + 1)
		if string.match(c, "%s") then
			i += 1
		elseif two == "==" or two == "!=" or two == "<=" or two == ">=" or two == "&&" or two == "||" then
			table.insert(tokens, { t = "op", v = two })
			i += 2
		elseif c == "<" or c == ">" or c == "!" or c == "(" or c == ")" then
			table.insert(tokens, { t = "op", v = c })
			i += 1
		elseif c == '"' or c == "'" then
			local j = string.find(src, c, i + 1, true)
			if not j then
				error("unclosed string")
			end
			table.insert(tokens, { t = "str", v = string.sub(src, i + 1, j - 1) })
			i = j + 1
		else
			local num = string.match(src, "^%-?%d+%.?%d*", i)
			local prev = tokens[#tokens]
			if num and (c ~= "-" or not prev or prev.t == "op") then
				table.insert(tokens, { t = "num", v = tonumber(num) })
				i += #num
			else
				local id = string.match(src, "^[%a_][%w_%.]*", i)
				if not id then
					error(`unexpected "{c}"`)
				end
				if id == "true" or id == "false" then
					table.insert(tokens, { t = "bool", v = id == "true" })
				elseif id == "and" then
					table.insert(tokens, { t = "op", v = "&&" })
				elseif id == "or" then
					table.insert(tokens, { t = "op", v = "||" })
				elseif id == "not" then
					table.insert(tokens, { t = "op", v = "!" })
				else
					table.insert(tokens, { t = "id", v = id })
				end
				i += #id
			end
		end
	end
	return tokens
end

local parseCache: { [string]: any } = {}

local function parse(src: string?): any
	if src == nil or string.match(src, "^%s*$") then
		return nil
	end
	local cached = parseCache[src :: string]
	if cached ~= nil then
		return if cached == false then nil else cached
	end
	local tokens = tokenize(src :: string)
	local p = 1
	local orExpr: () -> any
	local function primary(): any
		local tk = tokens[p]
		p += 1
		if not tk then
			error("unexpected end")
		end
		if tk.t == "op" and tk.v == "(" then
			local e = orExpr()
			if not tokens[p] or tokens[p].v ~= ")" then
				error('expected ")"')
			end
			p += 1
			return e
		elseif tk.t == "op" and tk.v == "!" then
			return { k = "not", e = primary() }
		elseif tk.t == "num" or tk.t == "str" or tk.t == "bool" then
			return { k = "lit", v = tk.v }
		elseif tk.t == "id" then
			return { k = "ref", v = tk.v }
		end
		error(`unexpected "{tostring(tk.v)}"`)
	end
	local function cmp(): any
		local l = primary()
		local tk = tokens[p]
		if tk and tk.t == "op" and (tk.v == "==" or tk.v == "!=" or tk.v == "<" or tk.v == "<=" or tk.v == ">" or tk.v == ">=") then
			p += 1
			return { k = "cmp", op = tk.v, l = l, r = primary() }
		end
		return l
	end
	local function andExpr(): any
		local l = cmp()
		while tokens[p] and tokens[p].v == "&&" do
			p += 1
			l = { k = "and", l = l, r = cmp() }
		end
		return l
	end
	orExpr = function(): any
		local l = andExpr()
		while tokens[p] and tokens[p].v == "||" do
			p += 1
			l = { k = "or", l = l, r = andExpr() }
		end
		return l
	end
	local ast = orExpr()
	if p <= #tokens then
		error(`unexpected "{tostring(tokens[p].v)}"`)
	end
	parseCache[src :: string] = ast
	return ast
end

local function truthy(v: any): boolean
	return v ~= nil and v ~= false
end

local function evaluate(ast: any, read: (string) -> any): any
	if ast == nil then
		return true
	end
	local k = ast.k
	if k == "lit" then
		return ast.v
	elseif k == "ref" then
		return read(ast.v)
	elseif k == "not" then
		return not truthy(evaluate(ast.e, read))
	elseif k == "and" then
		return truthy(evaluate(ast.l, read)) and truthy(evaluate(ast.r, read))
	elseif k == "or" then
		return truthy(evaluate(ast.l, read)) or truthy(evaluate(ast.r, read))
	elseif k == "cmp" then
		local a, b = evaluate(ast.l, read), evaluate(ast.r, read)
		local op = ast.op
		if op == "==" then
			return a == b or (tostring(a) == tostring(b) and type(a) ~= "table")
		elseif op == "!=" then
			return not (a == b or tostring(a) == tostring(b))
		end
		a, b = tonumber(a) or 0, tonumber(b) or 0
		if op == "<" then
			return a < b
		elseif op == "<=" then
			return a <= b
		elseif op == ">" then
			return a > b
		else
			return a >= b
		end
	end
	return false
end

StoryRuntime.Parse = parse

-- ------------------------------------------------------------------------------------------------
-- State
-- ------------------------------------------------------------------------------------------------

local function list(t: any): { any }
	return if type(t) == "table" then t else {}
end

function StoryRuntime.new(data: any, saved: any?, playerId: any?)
	local self = setmetatable({}, StoryRuntime)
	self.Data = data
	self.PlayerId = playerId
	-- The Studio plugin's "send playtest results" switch leaves a TelemetryUrl value next to this module.
	local flag = script.Parent and script.Parent:FindFirstChild("TelemetryUrl")
	if flag and flag:IsA("StringValue") and flag.Value ~= "" then
		StoryRuntime.EnableTelemetry(flag.Value)
	end
	self.OnChange = nil :: ((string, any) -> ())?
	local s = if type(saved) == "table" then saved else nil
	self.State = s or {
		Day = 0, Vars = {}, Quests = {}, Available = {}, Npcs = {}, Memories = {}, Factions = {}, Events = {},
		Scheduled = {}, Blocked = {}, Unlocked = {}, Inventory = {}, Times = {}, ResolvedAt = {},
	}
	local st = self.State
	st.Steps = st.Steps or {} -- questId -> { Index, Count }
	-- fill in anything new in the story since this player's state was saved
	for id, v in list(data.Variables) do
		if st.Vars[id] == nil then
			st.Vars[id] = if v.initial ~= nil then v.initial elseif v.type == "bool" then false elseif v.type == "number" then 0 else ""
		end
	end
	for id in list(data.Quests) do
		if st.Quests[id] == nil then
			st.Quests[id] = "not_started"
		end
	end
	for id, n in list(data.Npcs) do
		if st.Npcs[id] == nil then
			st.Npcs[id] = tonumber(n.attitude) or 0
		end
		st.Memories[id] = st.Memories[id] or {}
	end
	for id, f in list(data.Factions) do
		if st.Factions[id] == nil then
			st.Factions[id] = tonumber(f.attitude) or 0
		end
	end
	return self
end

function StoryRuntime:Value(name: string): any
	local st = self.State
	if name == "day" then
		return st.Day
	end
	local a, b, c = string.match(name, "^([^%.]+)%.?([^%.]*)%.?(.*)$")
	if a == "quest" then
		return st.Quests[b] or "unknown"
	elseif a == "event" then
		return st.Events[b] == true
	elseif a == "npc" then
		return st.Npcs[b] or 0
	elseif a == "faction" then
		return st.Factions[b] or 0
	elseif a == "memory" then
		return st.Memories[b] ~= nil and st.Memories[b][c] ~= nil
	elseif a == "item" then
		return st.Inventory[b] or 0
	elseif a == "times" then
		return st.Times[b] or 0
	end
	return st.Vars[name]
end

function StoryRuntime:Check(condition: string?): boolean
	local ok, result = pcall(function()
		return truthy(evaluate(parse(condition), function(n)
			return self:Value(n)
		end))
	end)
	return ok and result
end

function StoryRuntime:_emit(kind: string, info: any)
	if self.OnChange then
		task.spawn(self.OnChange, kind, info)
	end
	if StoryRuntime._telemetry then
		table.insert(StoryRuntime._telemetry, { kind = kind, day = self.State.Day, player = self.PlayerId, quest = info.Quest, result = info.Result, event = info.Event })
	end
end

function StoryRuntime:_apply(o: any, source: string)
	if type(o) ~= "table" then
		return
	end
	local st = self.State
	local data = self.Data
	for _, e in list(o.effects) do
		local t = tostring(e.target or "")
		local kind, id = string.match(t, "^(%a+)%.(.+)$")
		local value = if type(e.value) == "string" and tonumber(e.value) then tonumber(e.value) else e.value
		local function newValue(before: any): any
			if e.op == "add" then
				return (tonumber(before) or 0) + (tonumber(value) or 0)
			end
			return value
		end
		if kind == "npc" then
			st.Npcs[id] = newValue(st.Npcs[id])
		elseif kind == "faction" then
			st.Factions[id] = newValue(st.Factions[id])
		else
			local v = newValue(st.Vars[t])
			local def = data.Variables and data.Variables[t]
			if def and def.type == "number" and type(v) == "number" then
				if tonumber(def.min) then
					v = math.max(v, tonumber(def.min) :: number)
				end
				if tonumber(def.max) then
					v = math.min(v, tonumber(def.max) :: number)
				end
			end
			st.Vars[t] = v
		end
	end
	for _, a in list(o.attitude) do
		local kind, id = string.match(tostring(a.who or ""), "^(%a+)%.(.+)$")
		local bag = if kind == "faction" then st.Factions else st.Npcs
		if id then
			bag[id] = (bag[id] or 0) + (tonumber(a.delta) or 0)
		end
	end
	for _, m in list(o.memories) do
		st.Memories[m.npc] = st.Memories[m.npc] or {}
		st.Memories[m.npc][m.key] = m.text or true
	end
	for _, sc in list(o.schedule) do
		table.insert(st.Scheduled, { Event = sc.event, Day = st.Day + (tonumber(sc.delay) or 0), From = source })
	end
	for _, q in list(o.unlocks) do
		st.Unlocked[q] = true
	end
	for _, q in list(o.blocks) do
		st.Blocked[q] = true
		if st.Quests[q] == "not_started" or st.Quests[q] == "active" then
			st.Quests[q] = "blocked"
		end
	end
	for _, it in list(o.items) do
		if it.item then
			st.Inventory[it.item] = (st.Inventory[it.item] or 0) + (tonumber(it.count) or 1)
		end
	end
end

local function outcomeOf(q: any, id: string?): any
	for _, o in list(q.outcomes) do
		if o.id == id then
			return o
		end
	end
	return nil
end

local function outcomeKind(q: any, kind: string): any
	for _, o in list(q.outcomes) do
		if o.kind == kind then
			return o
		end
	end
	return nil
end

function StoryRuntime:_resolve(q: any, o: any, kind: string)
	local st = self.State
	st.Quests[q.id] = o and o.id or "expired"
	st.Times[q.id] = (st.Times[q.id] or 0) + 1
	st.ResolvedAt[q.id] = st.Day
	if o then
		self:_apply(o, "quest:" .. q.id)
	end
	self:_emit(kind, { Quest = q.id, Result = st.Quests[q.id] })
end

-- One day of the story: events, scheduled consequences, availability, deadlines.
function StoryRuntime:_step()
	local st = self.State
	local data = self.Data
	for id, e in list(data.Events) do
		local tr = e.trigger or {}
		local once = e.once ~= false
		if not (once and st.Events[id]) then
			local fire = (tr.kind == "day" and tonumber(tr.day) == st.Day) or (tr.kind == "condition" and tr.condition and self:Check(tr.condition))
			if fire then
				st.Events[id] = true
				self:_apply(e.outcome, "event:" .. id)
				self:_emit("event", { Event = id })
			end
		end
	end
	local keep = {}
	for _, d in st.Scheduled do
		if d.Day == st.Day then
			local e = data.Events and data.Events[d.Event]
			if e and not (e.once ~= false and st.Events[d.Event]) then
				st.Events[d.Event] = true
				self:_apply(e.outcome, "event:" .. d.Event)
				self:_emit("event", { Event = d.Event, From = d.From })
			end
		elseif d.Day > st.Day then
			table.insert(keep, d)
		end
	end
	st.Scheduled = keep
	for id, q in list(data.Quests) do
		local status = st.Quests[id]
		if not st.Blocked[id] and status ~= "active" and status ~= "blocked" and not (q.locked and not st.Unlocked[id]) then
			local appear = list(q.appearDays)
			local appearsToday = table.find(appear, st.Day) ~= nil
			local every = tonumber(q.repeatEvery) or 0
			local ok
			if status ~= "not_started" then
				ok = appearsToday or (every > 0 and st.ResolvedAt[id] ~= nil and st.Day == st.ResolvedAt[id] + every)
			elseif #appear > 0 then
				ok = appearsToday
			else
				ok = st.Day >= (tonumber(q.startDay) or 0)
			end
			if ok and (q.startCondition == nil or q.startCondition == "" or self:Check(q.startCondition)) then
				st.Quests[id] = "active"
				st.Available[id] = st.Day
				self:_emit("quest", { Quest = id, Result = "active" })
			end
		end
	end
	for id, q in list(data.Quests) do
		local dl = tonumber(q.deadlineDays) or 0
		if st.Quests[id] == "active" and dl > 0 and st.Day >= (st.Available[id] or 0) + dl then
			self:_resolve(q, outcomeKind(q, "expired") or outcomeKind(q, "ignored"), "inaction")
		end
	end
end

function StoryRuntime:AdvanceTo(day: number)
	local st = self.State
	if st.Started == nil then
		st.Started = true
		self:_step() -- day 0 (or the saved day) runs once
	end
	while st.Day < math.floor(day) do
		st.Day += 1
		self:_step()
	end
end

function StoryRuntime:Resolve(questId: string, outcomeId: string): (boolean, string?)
	local q = self.Data.Quests and self.Data.Quests[questId]
	if not q then
		return false, "no such quest"
	end
	if self.State.Quests[questId] ~= "active" then
		return false, "the quest isn't active"
	end
	local o = outcomeOf(q, outcomeId)
	if not o then
		return false, "no such outcome"
	end
	self:_resolve(q, o, "action")
	return true
end

function StoryRuntime:QuestStatus(questId: string): string
	return self.State.Quests[questId] or "unknown"
end

function StoryRuntime:ActiveQuests()
	local out = {}
	for id, q in list(self.Data.Quests) do
		if self.State.Quests[id] == "active" then
			local dl = tonumber(q.deadlineDays) or 0
			table.insert(out, { Id = id, Name = q.name, Deadline = if dl > 0 then (self.State.Available[id] or 0) + dl else nil })
		end
	end
	return out
end

-- Quest steps -----------------------------------------------------------------------------------

local STEP_VERB = { kill = "Defeat", talk = "Talk to", collect = "Collect", drop = "Get", reach = "Go to", use = "Use", custom = "" }

function StoryRuntime:_name(kind: string, id: any): string
	if id == nil or id == "" then
		return "anything"
	end
	local d = self.Data
	local t = (kind == "kill" or kind == "talk") and d.Npcs or (kind == "reach") and d.Locations or d.Items
	local x = t and t[id]
	return x and (x.name or x.title) or tostring(id)
end

function StoryRuntime:StepText(step: any): string
	if step.text and step.text ~= "" then
		return step.text
	end
	local need = math.max(1, tonumber(step.count) or 1)
	if step.kind == "drop" then
		return `Get {self:_name("drop", step.item)} from {self:_name("kill", step.target)}`
	end
	local verb = STEP_VERB[step.kind] or ""
	return (verb .. " " .. (if need > 1 then need .. " " else "") .. self:_name(step.kind, step.target)):gsub("^ ", "")
end

function StoryRuntime:StepOf(questId: string)
	local q = self.Data.Quests and self.Data.Quests[questId]
	local steps = q and list(q.steps) or {}
	if #steps == 0 or self.State.Quests[questId] ~= "active" then
		return nil
	end
	local p = self.State.Steps[questId] or { Index = 1, Count = 0 }
	local step = steps[p.Index]
	if not step then
		return nil
	end
	return { Index = p.Index, Total = #steps, Step = step, Text = self:StepText(step), Count = p.Count, Need = math.max(1, tonumber(step.count) or 1) }
end

local function matches(step: any, kind: string, target: any): boolean
	local want = if step.kind == "drop" then step.item else step.target
	local kindOk = step.kind == kind or (step.kind == "drop" and (kind == "collect" or kind == "drop")) or (step.kind == "collect" and kind == "drop")
	return kindOk and (want == nil or want == "" or want == target)
end

function StoryRuntime:Progress(kind: string, target: any, amount: number?): { string }
	local finished = {}
	for id, q in list(self.Data.Quests) do
		local cur = self:StepOf(id)
		if cur and matches(cur.Step, kind, target) then
			local p = self.State.Steps[id] or { Index = 1, Count = 0 }
			self.State.Steps[id] = p
			p.Count += amount or 1
			self:_emit("step", { Quest = id, Step = cur.Index, Count = math.min(p.Count, cur.Need), Need = cur.Need, Text = cur.Text })
			if p.Count >= cur.Need then
				p.Index += 1
				p.Count = 0
				if p.Index > cur.Total then
					local o = outcomeOf(q, q.completeWith) or outcomeKind(q, "completed") or list(q.outcomes)[1]
					self:_resolve(q, o, "action")
					table.insert(finished, id)
				end
			end
		end
	end
	return finished
end

-- An NPC died to this player: counts kill steps and rolls its drops. Returns the item ids that dropped.
function StoryRuntime:Killed(npcId: string, rng: Random?): { string }
	local r = rng or Random.new()
	local dropped = {}
	local npc = self.Data.Npcs and self.Data.Npcs[npcId]
	local function give(item: string)
		self.State.Inventory[item] = (self.State.Inventory[item] or 0) + 1
		table.insert(dropped, item)
	end
	-- quest-only drops first (a "get X from this boss" step that's current right now)
	for id, q in list(self.Data.Quests) do
		local cur = self:StepOf(id)
		if cur and cur.Step.kind == "drop" and cur.Step.target == npcId and cur.Step.item then
			local chance = tonumber(cur.Step.chance)
			if chance == nil or r:NextNumber() < chance then
				give(cur.Step.item)
			end
		end
	end
	for _, d in list(npc and npc.drops) do
		if d.item and not table.find(dropped, d.item) then
			local onlyQuest = d.quest and d.quest ~= ""
			if not onlyQuest or self.State.Quests[d.quest] == "active" then
				if r:NextNumber() < (tonumber(d.chance) or 1) then
					give(d.item)
				end
			end
		end
	end
	self:Progress("kill", npcId)
	for _, item in dropped do
		self:Progress("drop", item)
	end
	return dropped
end

function StoryRuntime:Bark(npcId: string): string?
	local npc = self.Data.Npcs and self.Data.Npcs[npcId]
	for _, line in list(npc and npc.dialogue) do
		if line.condition == nil or line.condition == "" or self:Check(line.condition) then
			return line.line
		end
	end
	return nil
end

-- Dialogue trees ---------------------------------------------------------------------------------

local Talk = {}
Talk.__index = Talk

function StoryRuntime:Talk(dialogueId: string)
	local d = self.Data.Dialogues and self.Data.Dialogues[dialogueId]
	if not d then
		return nil
	end
	if d.startCondition and d.startCondition ~= "" and not self:Check(d.startCondition) then
		return nil
	end
	local nodes = {}
	for _, n in list(d.nodes) do
		nodes[n.id] = n
	end
	if d.npc and d.npc ~= "" then
		self:Progress("talk", d.npc)
	end
	local talk = setmetatable({ Story = self, Dialogue = d, Nodes = nodes }, Talk)
	talk:_go(d.start or (list(d.nodes)[1] or {}).id)
	return talk
end

function Talk:_go(id: string?)
	local n = id and self.Nodes[id]
	self.Node = n
	if not n then
		self.Line, self.Speaker, self.Choices, self.Done = nil, nil, {}, true
		self.Story:_emit("dialogue", { Dialogue = self.Dialogue.id, Done = true })
		return
	end
	self.Story:_apply(n.outcome, "dialogue:" .. self.Dialogue.id)
	self.Line = n.text
	self.Speaker = if n.speaker == "npc" or n.speaker == nil then self.Dialogue.npc else n.speaker
	self.Choices = {}
	for _, c in list(n.choices) do
		if c.condition == nil or c.condition == "" or self.Story:Check(c.condition) then
			table.insert(self.Choices, { Id = c.id, Text = c.text })
		end
	end
	self.Done = #self.Choices == 0 and (n.next == nil or n.next == "")
end

function Talk:Next()
	if self.Node and #self.Choices == 0 then
		self:_go(self.Node.next)
	end
end

function Talk:Choose(choiceId: string): boolean
	if not self.Node then
		return false
	end
	for _, c in list(self.Node.choices) do
		if c.id == choiceId then
			local story = self.Story
			local o = c.outcome or {}
			story:_apply(o, "dialogue:" .. self.Dialogue.id)
			if o.startQuest and story.State.Quests[o.startQuest] == "not_started" then
				story.State.Quests[o.startQuest] = "active"
				story.State.Available[o.startQuest] = story.State.Day
				story:_emit("quest", { Quest = o.startQuest, Result = "active" })
			end
			if o.resolve and o.resolve.quest then
				story:Resolve(o.resolve.quest, o.resolve.outcome)
			end
			self:_go(c.next)
			return true
		end
	end
	return false
end

-- Saving / clock / telemetry ----------------------------------------------------------------------

function StoryRuntime:Serialize()
	-- memories keep their text; everything else is plain numbers, strings and booleans (DataStore-safe)
	return HttpService:JSONDecode(HttpService:JSONEncode(self.State))
end

function StoryRuntime.Clock(secondsPerDay: number, startTime: number?)
	local start = startTime or os.time()
	return function(): number
		return math.floor((os.time() - start) / secondsPerDay)
	end
end

-- Studio playtests only: what players did is sent to the Fatewright app (Simulator > Real players).
function StoryRuntime.EnableTelemetry(url: string?)
	if not RunService:IsStudio() or StoryRuntime._telemetry then
		return
	end
	StoryRuntime._telemetry = {}
	local target = url or "http://localhost:7420/api/telemetry"
	task.spawn(function()
		while true do
			task.wait(5)
			local batch = StoryRuntime._telemetry
			if #batch > 0 then
				StoryRuntime._telemetry = {}
				pcall(function()
					HttpService:PostAsync(target, HttpService:JSONEncode({ events = batch }), Enum.HttpContentType.ApplicationJson)
				end)
			end
		end
	end)
end

return StoryRuntime

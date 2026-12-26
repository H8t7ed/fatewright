--[[
	Fatewright Studio plugin: connects Roblox Studio to the Fatewright app on this PC.
	  Project    -> found by itself from this place's Place ID / Game ID (asks once if it isn't linked)
	  Sync       -> ReplicatedStorage.Fatewright.StoryData (the story) + StoryRuntime (runs it)
	  Auto-sync  -> re-syncs whenever the story changes in the app
	  Scan       -> reads the place's scripts and quest folders and sends them to the app, which finds
	               every quest however the game stores them. READ ONLY: it never changes a script.
	  Auto-scan  -> scans again a few seconds after any script changes
	  Open       -> the app's "open in Studio" buttons open the script at the quest's line
	  Playtests  -> with "send playtest results" on, the place's StoryRuntime reports what players did
	The panel is real instances (Panel.model.json, built by Rojo), cloned into the dock widget.
]]

local ChangeHistoryService = game:GetService("ChangeHistoryService")
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local ScriptEditorService = game:GetService("ScriptEditorService")

if RunService:IsRunning() then
	return -- not while a playtest runs (the playtest has its own copy of the place)
end

local FOLDER = "Fatewright"
local PLUGIN_VERSION = "1.6.1"
local toolbar = plugin:CreateToolbar("Fatewright")
local button = toolbar:CreateButton("Fatewright", "Story and quests from the Fatewright app", "rbxassetid://136757377249893", "Fatewright")
local widget = plugin:CreateDockWidgetPluginGuiAsync(
	"FatewrightWidget",
	DockWidgetPluginGuiInfo.new(Enum.InitialDockState.Right, false, false, 320, 560, 260, 360)
)
widget.Title = "Fatewright"
local panel = script:WaitForChild("Panel"):Clone()
panel.Parent = widget

local GOLD = Color3.fromRGB(216, 180, 106)
local JADE = Color3.fromRGB(111, 191, 160)
local RED = Color3.fromRGB(208, 97, 79)
local LINE = Color3.fromRGB(52, 57, 70)

local settings = {
	Url = plugin:GetSetting("FateUrl") or "http://localhost:7420",
	Auto = plugin:GetSetting("FateAuto") == true,
	AutoScan = plugin:GetSetting("FateAutoScan") ~= false, -- on unless turned off
	Telemetry = plugin:GetSetting("FateTelemetry") == true,
}
panel.Url.Text = settings.Url

-- who this plugin is (one per Studio install), how it's doing (sent to the app on every check-in), and what
-- the app told it about this game
local pluginId = plugin:GetSetting("FatePluginId")
if type(pluginId) ~= "string" or pluginId == "" then
	pluginId = HttpService:GenerateGUID(false)
	plugin:SetSetting("FatePluginId", pluginId)
end
local health = { st = "starting", err = "", ls = 0, sc = 0 }
local changed = {} -- [script] = true: edited since the last scan (only these are sent next time)
local skipPatterns = {} -- Lua patterns made from the app's skip list (backup folders...)
local readOnlyGame, mainScanner, needFull = false, true, true
local logLines = {}
local function log(text)
	table.insert(logLines, 1, os.date("%H:%M ") .. text)
	while #logLines > 6 do
		table.remove(logLines)
	end
	local l = panel:FindFirstChild("Log")
	if l then
		l.Text = table.concat(logLines, "\n")
	end
end
local function globToPattern(g: string): string
	local p = string.lower(g)
	p = (string.gsub(p, "[%(%)%.%%%+%-%[%]%^%$]", "%%%0"))
	p = (string.gsub(p, "%*", ".*"))
	p = (string.gsub(p, "%?", "."))
	return "^" .. p .. "$"
end
local function isSkipped(path: string): boolean
	local lp = string.lower(path)
	for _, pat in skipPatterns do
		if string.find(lp, pat) then
			return true
		end
	end
	return false
end
local function userName()
	local ok, id = pcall(function()
		return game:GetService("StudioService"):GetUserId()
	end)
	return if ok and id then tostring(id) else ""
end

local project = nil -- { id, name } once known
local lastVersion = nil
local scanDirty = false
local scanning = false
local hello -- forward declaration
local applyNumbers

local function status(text, color)
	panel.Status.Text = text
	panel.Status.TextColor3 = color or GOLD
end

-- An unpublished place has no Place ID: the project picked for it is remembered here, by the place's name.
local function unpublishedKey()
	return "FateUnpublished:" .. game.Name
end
local function query()
	local q = `place={game.PlaceId}&game={game.GameId}&name={HttpService:UrlEncode(game.Name)}`
	if game.PlaceId == 0 then
		local chosen = plugin:GetSetting(unpublishedKey())
		if type(chosen) == "string" and chosen ~= "" then
			q ..= "&project=" .. HttpService:UrlEncode(chosen)
		end
	end
	return q
end

local function request(method, path, body)
	local base = string.gsub(panel.Url.Text, "/+$", "")
	local sep = if string.find(path, "?", 1, true) then "&" else "?"
	local encoded = nil
	if body then
		local okEnc, enc = pcall(HttpService.JSONEncode, HttpService, body)
		if not okEnc then
			return nil, "couldn't turn the data into JSON: " .. tostring(enc), 0
		end
		encoded = enc
	end
	local ok, result = pcall(HttpService.RequestAsync, HttpService, {
		Url = base .. path .. sep .. query(),
		Method = method,
		Headers = { ["Content-Type"] = "application/json", ["x-fate-name"] = "Studio", ["x-fate-plugin"] = PLUGIN_VERSION, ["x-fate-plugin-id"] = pluginId },
		Body = encoded,
	})
	if not ok then
		return nil, tostring(result), 0
	end
	if not result.Success then
		return nil, result.Body, result.StatusCode
	end
	return result.Body, nil, result.StatusCode
end

local function json(body)
	local ok, v = pcall(HttpService.JSONDecode, HttpService, body or "")
	return if ok then v else nil
end

-- ------------------------------------------------------------------------------- project

local function showLink(projects)
	local list = panel.LinkBox.List
	for _, child in list:GetChildren() do
		if child:IsA("TextButton") and child.Name ~= "Template" then
			child:Destroy()
		end
	end
	for i, p in projects do
		local b = list.Template:Clone()
		b.Name = "Project_" .. p.id
		b.Text = p.name
		b.LayoutOrder = i
		b.Visible = true
		b.Parent = list
		b.Activated:Connect(function()
			if game.PlaceId == 0 then
				plugin:SetSetting(unpublishedKey(), p.id)
				panel.LinkBox.Visible = false
				hello()
				return
			end
			local _, err = request("POST", "/api/roblox/link", { project = p.id, placeName = game.Name })
			if err then
				local e = json(err)
				status("Couldn't link: " .. tostring(e and e.error or err), RED)
				return
			end
			panel.LinkBox.Visible = false
			hello()
		end)
	end
	panel.LinkBox.Visible = true
end

hello = function()
	local body, err = request("GET", "/api/roblox/hello")
	if not body then
		project = nil
		panel.Project.Text = "-"
		status("Can't reach the Fatewright app. Is it running? (" .. tostring(err) .. ")", RED)
		return false
	end
	local r = json(body)
	if not r then
		status("The app answered with something unexpected", RED)
		return false
	end
	if r.project then
		project = r.project
		panel.LinkBox.Visible = false
		panel.Project.Text = r.project.name .. (if r.project.place ~= "" then "  ·  " .. r.project.place else "")
		status("Connected", JADE)
		return true
	end
	project = nil
	panel.Project.Text = "Not linked"
	status(if game.PlaceId == 0 then "This place isn't published yet: pick its project (remembered on this PC by the place's name)" else "Pick the project for this place", GOLD)
	showLink(r.projects or {})
	return false
end

-- ------------------------------------------------------------------------------- story sync

local function setSource(module, source)
	local ok = pcall(function()
		ScriptEditorService:UpdateSourceAsync(module, function()
			return source
		end)
	end)
	if not ok then
		module.Source = source
	end
end

local function folder()
	local f = ReplicatedStorage:FindFirstChild(FOLDER)
	if not f then
		f = Instance.new("Folder")
		f.Name = FOLDER
		f.Parent = ReplicatedStorage
	end
	return f
end

local function module(parent, name)
	local m = parent:FindFirstChild(name)
	if not (m and m:IsA("ModuleScript")) then
		m = Instance.new("ModuleScript")
		m.Name = name
		m.Parent = parent
	end
	return m
end

local function refreshTelemetryFlag(f)
	local flag = f:FindFirstChild("TelemetryUrl")
	if settings.Telemetry then
		if not flag then
			flag = Instance.new("StringValue")
			flag.Name = "TelemetryUrl"
			flag.Parent = f
		end
		flag.Value = string.gsub(panel.Url.Text, "/+$", "") .. "/api/telemetry"
	elseif flag then
		flag:Destroy()
	end
end

local paint -- draws the panel buttons; set further down
local function sync(quiet)
	if not project and not hello() then
		return false
	end
	local data, err, code = request("GET", "/api/roblox/storydata")
	if code == 403 then
		settings.Auto = false -- a read-only game: never write into it
		plugin:SetSetting("FateAuto", false)
		paint()
		status("This game is read only in Fatewright: nothing was put into it", GOLD)
		return false
	end
	if not data then
		status("Couldn't get the story (" .. tostring(err) .. ")", RED)
		return false
	end
	local runtime, err2 = request("GET", "/api/roblox/runtime")
	if not runtime then
		status("Got the story but not the runtime (" .. tostring(err2) .. ")", RED)
		return false
	end
	local recording = ChangeHistoryService:TryBeginRecording("Fatewright sync")
	local f = folder()
	setSource(module(f, "StoryData"), data)
	setSource(module(f, "StoryRuntime"), runtime)
	refreshTelemetryFlag(f)
	if recording then
		ChangeHistoryService:FinishRecording(recording, Enum.FinishRecordingOperation.Commit)
	end
	status(`Synced {os.date("%H:%M:%S")}`, JADE)
	panel.Info.Text = `StoryData: {math.floor(#data / 1024)} KB, StoryRuntime: {math.floor(#runtime / 1024)} KB, in ReplicatedStorage.{FOLDER}`
	if not quiet then
		print(`[Fatewright] Synced the story into ReplicatedStorage.{FOLDER}`)
	end
	return true
end

-- ------------------------------------------------------------------------------- game scan (read only)

local SERVICES = { "Workspace", "ReplicatedStorage", "ReplicatedFirst", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Teams", "Lighting" }
local WORDS = { "quest", "mission", "objective", "bount", "giver", "reward", "task", "errand", "contract", "damage", "dmg", "health", "multiplier", "cooldown", "stat", "modifier", "weapon", "skill", "abilit", "move", "attack", "buff", "item", "race", "trait" }

-- JSONEncode refuses text that isn't valid UTF-8 (and NaN / infinite numbers): one bad byte in any
-- script or name used to fail the whole scan. Bad bytes become "?".
local function cleanText(s)
	if utf8.len(s) then
		return s
	end
	local out, i = {}, 1
	while i <= #s do
		local ok, bad = utf8.len(s, i)
		if ok then
			table.insert(out, string.sub(s, i))
			break
		end
		table.insert(out, string.sub(s, i, bad - 1))
		table.insert(out, "?")
		i = bad + 1
	end
	return table.concat(out)
end

local function pathOf(inst)
	local parts = {}
	local cur = inst
	while cur and cur ~= game do
		table.insert(parts, 1, cleanText(cur.Name))
		cur = cur.Parent
	end
	return table.concat(parts, "/")
end

local function findByPath(path)
	local cur = game
	for part in string.gmatch(path, "[^/]+") do
		cur = cur:FindFirstChild(part)
		if not cur then
			return nil
		end
	end
	return cur
end

local function mentionsQuests(text)
	local lower = string.lower(text)
	for _, w in WORDS do
		if string.find(lower, w, 1, true) then
			return true
		end
	end
	return false
end

local function sourceOf(s)
	local ok, src = pcall(ScriptEditorService.GetEditorSource, ScriptEditorService, s)
	if ok and type(src) == "string" then
		return src
	end
	local ok2, src2 = pcall(function()
		return s.Source
	end)
	return if ok2 then src2 else ""
end

local function plainValue(v)
	local t = typeof(v)
	if t == "string" then
		return cleanText(v)
	elseif t == "number" then
		return if v ~= v or v == math.huge or v == -math.huge then tostring(v) else v
	elseif t == "boolean" then
		return v
	elseif t == "Instance" then
		return pathOf(v)
	elseif t == "nil" then
		return nil
	end
	return tostring(v)
end

local nodeBudget = 0
local function instanceNode(inst, depth)
	nodeBudget -= 1
	local node = { name = cleanText(inst.Name), className = inst.ClassName, path = pathOf(inst), attributes = {}, children = {} }
	for k, v in inst:GetAttributes() do
		node.attributes[cleanText(k)] = plainValue(v)
	end
	if inst:IsA("ValueBase") then
		node.value = plainValue((inst :: any).Value)
	end
	if depth < 6 and nodeBudget > 0 then
		for _, c in inst:GetChildren() do
			if not c:IsA("LuaSourceContainer") and not c:IsA("BasePart") and not c:IsA("GuiObject") then
				table.insert(node.children, instanceNode(c, depth + 1))
			end
		end
	end
	return node
end

-- What a scan sends: every script (no keyword filter; the app decides what matters), minus skipped folders.
-- full = false: only the scripts edited since the last scan (plus the list of every path, so the app knows
-- what still exists). Also data that lives in the place: folders of Values, and NPC models (where they stand
-- and their attributes).
local function hasValues(d: Instance): boolean
	for _, c in d:GetChildren() do
		if c:IsA("ValueBase") then
			return true
		end
	end
	return false
end
local function collect(full: boolean?, onlyThese: { [Instance]: boolean }?)
	local scripts, instances, paths, npcs = {}, {}, {}, {}
	local own = ReplicatedStorage:FindFirstChild(FOLDER)
	nodeBudget = 6000
	local Players = game:GetService("Players")
	for _, name in SERVICES do
		local ok, service = pcall(game.GetService, game, name)
		if ok and service then
			for _, d in service:GetDescendants() do
				if own and d:IsDescendantOf(own) then
					continue
				end
				if d:IsA("LuaSourceContainer") then
					local path = pathOf(d)
					if isSkipped(path) then
						continue
					end
					table.insert(paths, path)
					if not full and not (onlyThese and onlyThese[d]) then
						continue
					end
					local src = sourceOf(d)
					if #src < 2000000 then
						local entry = { path = path, source = cleanText(src), className = d.ClassName }
						if pcall(HttpService.JSONEncode, HttpService, entry) then
							table.insert(scripts, entry)
						else
							warn(`[Fatewright] Couldn't send {path} to the app (it has data JSON can't carry); skipped it`)
						end
					end
				elseif (d:IsA("Folder") or d:IsA("Configuration")) and (mentionsQuests(d.Name) or hasValues(d)) and #d:GetChildren() > 0 then
					if isSkipped(pathOf(d)) then
						continue
					end
					local parent = d.Parent
					local nested = false
					while parent and parent ~= game do
						if (parent:IsA("Folder") or parent:IsA("Configuration")) and (mentionsQuests(parent.Name) or hasValues(parent)) then
							nested = true
							break
						end
						parent = parent.Parent
					end
					if not nested and nodeBudget > 0 then
						local node = instanceNode(d, 0)
						if pcall(HttpService.JSONEncode, HttpService, node) then
							table.insert(instances, node)
						else
							warn(`[Fatewright] Couldn't send {pathOf(d)} to the app; skipped it`)
						end
					end
				elseif name == "Workspace" and d:IsA("Model") and #npcs < 3000 and d:FindFirstChildOfClass("Humanoid") and not Players:GetPlayerFromCharacter(d) then
					local okp, p = pcall(function()
						return d:GetPivot().Position
					end)
					if okp then
						local attrs = {}
						for k, v in d:GetAttributes() do
							attrs[cleanText(k)] = plainValue(v)
						end
						table.insert(npcs, { name = cleanText(d.Name), path = pathOf(d), x = math.floor(p.X), y = math.floor(p.Y), z = math.floor(p.Z), attributes = attrs })
					end
				end
			end
		end
		task.wait() -- big places: let Studio breathe between services
	end
	return scripts, instances, paths, npcs
end

local function scan(quiet, full)
	if scanning then
		return
	end
	if not project and not hello() then
		return
	end
	full = full or needFull
	scanning = true
	scanDirty = false
	health.st = "scanning"
	if not quiet then
		status(if full then "Scanning everything..." else "Scanning what changed...", GOLD)
	end
	local sentChanged = changed
	changed = {}
	local scripts, instances, paths, npcs = collect(full, sentChanged)
	-- send in parts of about 700 KB (Studio limits how much one request can carry)
	local batches, current, size = {}, {}, 0
	for _, s in scripts do
		if size > 0 and size + #s.source > 700000 then
			table.insert(batches, current)
			current, size = {}, 0
		end
		table.insert(current, s)
		size += #s.source + #s.path
	end
	table.insert(batches, current)
	local scanId = HttpService:GenerateGUID(false)
	local body, err
	for i, batch in batches do
		body, err = request("POST", "/api/roblox/scan", {
			scanId = scanId,
			part = i,
			parts = #batches,
			scripts = batch,
			instances = if i == 1 then instances else {},
			npcs = if i == 1 then npcs else {},
			paths = if i == 1 and not full then paths else nil,
			delta = not full,
			placeName = game.Name,
		})
		if not body then
			break
		end
		if not quiet and #batches > 1 then
			status(`Scanning... sent {i} of {#batches}`, GOLD)
		end
	end
	scanning = false
	if not body then
		local e = json(err)
		for k in sentChanged do
			changed[k] = true -- not sent: try them again next time
		end
		health.st, health.err = "scan failed", tostring(e and e.error or err)
		status("Scan failed: " .. health.err, RED)
		log("Scan failed: " .. health.err)
		return
	end
	local r = json(body) or {}
	if r.needFull then -- the app has no earlier scan to add the changes to: send everything
		needFull = true
		for k in sentChanged do
			changed[k] = true
		end
		return scan(quiet, true)
	end
	needFull = false
	health.st, health.err, health.ls, health.sc = "ok", "", os.time(), #paths
	log(`Scanned ${if full then "everything" else "changes"}: ${#scripts} sent, ${r.skipped or 0} skipped, ${r.total or 0} quests`)
	local changes = (r.added or 0) + (r.changed or 0) + (r.removed or 0)
	if not quiet or changes > 0 then
		status(`Scanned {os.date("%H:%M:%S")}: {r.total or 0} quests`, JADE)
		panel.ScanInfo.Text = `{r.added or 0} new, {r.changed or 0} changed, {r.removed or 0} gone from the game ({r.scripts or #scripts} scripts read). Read only: no script was changed.`
	end
	if changes > 0 then
		print(`[Fatewright] Scan: {r.added} new, {r.changed} changed, {r.removed} gone`)
	end
end

-- Auto-scan: any script edit (Studio, Rojo, KosherSync...) marks the scan dirty; it runs a few seconds later.
local watched = {}
local function watch(d)
	if d:IsA("LuaSourceContainer") and not watched[d] then
		local ok, conn = pcall(function()
			return d:GetPropertyChangedSignal("Source"):Connect(function()
				changed[d] = true
				scanDirty = true
			end)
		end)
		if ok then
			watched[d] = conn
		end
	end
end
task.defer(function()
	for _, name in SERVICES do
		local ok, service = pcall(game.GetService, game, name)
		if ok and service then
			for _, d in service:GetDescendants() do
				watch(d)
			end
			service.DescendantAdded:Connect(function(d)
				watch(d)
				if d:IsA("LuaSourceContainer") then
					changed[d] = true
				end
				if d:IsA("LuaSourceContainer") or d:IsA("Folder") then
					scanDirty = true
				end
			end)
			service.DescendantRemoving:Connect(function(d)
				if watched[d] then
					watched[d]:Disconnect()
					watched[d] = nil
					scanDirty = true
				end
			end)
		end
	end
end)
ScriptEditorService.TextDocumentDidClose:Connect(function()
	scanDirty = true
end)

-- ------------------------------------------------------------------------------- rebalance -> the game
-- The app sends the numbers to change; for each script the plugin sends its current source, gets the
-- new one back (only those numbers changed) and puts it in as one undo step (Ctrl+Z undoes it).
applyNumbers = function(cmd)
	local byPath, order = {}, {}
	for _, e in cmd.edits or {} do
		if not byPath[e.path] then
			byPath[e.path] = {}
			table.insert(order, e.path)
		end
		table.insert(byPath[e.path], e)
	end
	local results = {}
	local recording = ChangeHistoryService:TryBeginRecording(if cmd.undo then "Fatewright: undo rebalance" else "Fatewright: rebalance")
	for _, path in order do
		local target = findByPath(path)
		if not (target and target:IsA("LuaSourceContainer")) then
			for _, e in byPath[path] do
				e.done = false
				e.reason = "script not found in this place"
				table.insert(results, e)
			end
			continue
		end
		local body = request("POST", "/api/roblox/rewrite", { source = sourceOf(target), edits = byPath[path] })
		local r = json(body)
		if not r then
			for _, e in byPath[path] do
				e.done = false
				e.reason = "the app didn't answer"
				table.insert(results, e)
			end
			continue
		end
		local any = false
		for _, x in r.results do
			any = any or x.done
			table.insert(results, x)
		end
		if any then
			setSource(target, r.source)
		end
	end
	if recording then
		ChangeHistoryService:FinishRecording(recording, Enum.FinishRecordingOperation.Commit)
	end
	local done = 0
	for _, x in results do
		if x.done then
			done += 1
		end
	end
	request("POST", "/api/roblox/applied", { pass = cmd.pass, undo = cmd.undo, results = results })
	status(`{if cmd.undo then "Undid" else "Put in"} {done} numbers{if done < #results then `, {#results - done} couldn't be` else ""} (Ctrl+Z undoes it)`, if done == #results then JADE else GOLD)
	print(`[Fatewright] {if cmd.undo then "Undo rebalance" else "Rebalance"}: {done} of {#results} numbers changed`)
end

-- ------------------------------------------------------------------------------- buttons

local function toggle(btn, on, text)
	btn.Text = text .. (if on then "ON" else "OFF")
	btn.Stroke.Color = if on then JADE else LINE
end

function paint()
	toggle(panel.Auto, settings.Auto, "Auto-sync: ")
	toggle(panel.AutoScan, settings.AutoScan, "Auto-scan when scripts change: ")
	toggle(panel.Telemetry, settings.Telemetry, "Send playtest results to the app: ")
end

-- ------------------------------------------------------------------------------- world map (read only)
-- Looks straight down on the place: one ray per pixel, coloured by what it hits (shaded by height),
-- plus where every island, quest NPC and boss spawn is. Nothing in the place changes.

local B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local function base64(buf: buffer): string
	local n = buffer.len(buf)
	local out = table.create(math.ceil(n / 3))
	local chars = table.create(64)
	for i = 1, 64 do
		chars[i - 1] = string.sub(B64, i, i)
	end
	for i = 0, n - 1, 3 do
		local a = buffer.readu8(buf, i)
		local b = if i + 1 < n then buffer.readu8(buf, i + 1) else 0
		local c = if i + 2 < n then buffer.readu8(buf, i + 2) else 0
		local v = a * 65536 + b * 256 + c
		local s1 = chars[bit32.extract(v, 18, 6)]
		local s2 = chars[bit32.extract(v, 12, 6)]
		local s3 = if i + 1 < n then chars[bit32.extract(v, 6, 6)] else "="
		local s4 = if i + 2 < n then chars[bit32.extract(v, 0, 6)] else "="
		table.insert(out, s1 .. s2 .. s3 .. s4)
		if #out % 20000 == 0 then
			task.wait()
		end
	end
	return table.concat(out)
end

local ISLANDISH = { "island", "station", "dominion", "world", "sea", "village", "town", "arena", "kingdom" }
local function isIslandName(name: string): boolean
	local lower = string.lower(name)
	for _, w in ISLANDISH do
		if string.find(lower, w, 1, true) then
			return true
		end
	end
	return false
end

-- bounding box of anything (Model, Folder of models, part): min/max corners, or nil
local function boxOf(inst: Instance, depth: number?): (Vector3?, Vector3?)
	depth = depth or 0
	if inst:IsA("Model") then
		local ok, cf, size = pcall(function()
			return inst:GetBoundingBox()
		end)
		if ok and size.Magnitude > 0 then
			local half = size / 2
			-- axis-aligned box of the oriented one
			local corners = {}
			for _, sx in { -1, 1 } do
				for _, sy in { -1, 1 } do
					for _, sz in { -1, 1 } do
						table.insert(corners, cf * Vector3.new(half.X * sx, half.Y * sy, half.Z * sz))
					end
				end
			end
			local lo, hi = corners[1], corners[1]
			for _, p in corners do
				lo = lo:Min(p)
				hi = hi:Max(p)
			end
			return lo, hi
		end
		return nil, nil
	elseif inst:IsA("BasePart") then
		local half = inst.Size / 2
		return inst.Position - half, inst.Position + half
	elseif inst:IsA("Folder") and depth < 3 then
		local lo, hi
		for _, c in inst:GetChildren() do
			local a, b = boxOf(c, depth + 1)
			if a and b then
				lo = if lo then lo:Min(a) else a
				hi = if hi then hi:Max(b) else b
			end
		end
		return lo, hi
	end
	return nil, nil
end

local function mapShot(size: number?, island: string?)
	if not project and not hello() then
		status("Not linked to a game yet", RED)
		return
	end
	size = math.clamp(size or 1536, 128, 2048)
	status("Making the world map...", GOLD)
	-- 1) what to frame: island-like containers (all big ones if none are named like islands)
	local islands, big = {}, {}
	for _, c in workspace:GetChildren() do
		if c == workspace.CurrentCamera or c:IsA("Terrain") or not (c:IsA("Model") or c:IsA("Folder")) then
			continue
		end
		if game:GetService("Players"):GetPlayerFromCharacter(c) then
			continue
		end
		local lo, hi = boxOf(c)
		if lo and hi then
			local span = hi - lo
			local entry = { name = cleanText(c.Name), lo = lo, hi = hi }
			if isIslandName(c.Name) and span.X < 20000 and span.Z < 20000 then
				table.insert(islands, entry)
			elseif span.X > 150 and span.Z > 150 and span.X < 20000 and span.Z < 20000 then
				table.insert(big, entry)
			end
		end
	end
	local frame = if #islands >= 2 then islands else big
	if island then
		-- a close-up: frame only the island the app asked for
		local one = {}
		for _, e in islands do
			if e.name == island then
				table.insert(one, e)
			end
		end
		if #one == 0 then
			for _, e in big do
				if e.name == island then
					table.insert(one, e)
				end
			end
		end
		if #one == 0 then
			status("Couldn't find the island " .. island, RED)
			return
		end
		frame = one
	end
	if #frame == 0 then
		status("Couldn't find islands or big models to frame", RED)
		return
	end
	local lo, hi = frame[1].lo, frame[1].hi
	for _, e in frame do
		lo = lo:Min(e.lo)
		hi = hi:Max(e.hi)
	end
	local pad = math.max(hi.X - lo.X, hi.Z - lo.Z) * 0.04
	lo = Vector3.new(lo.X - pad, lo.Y, lo.Z - pad)
	hi = Vector3.new(hi.X + pad, hi.Y, hi.Z + pad)
	local spanX, spanZ = hi.X - lo.X, hi.Z - lo.Z
	local w = if spanX >= spanZ then size else math.max(64, math.floor(size * spanX / spanZ))
	local hgt = if spanZ >= spanX then size else math.max(64, math.floor(size * spanZ / spanX))
	-- 2) rays: skip invisible parts (barriers, hitboxes) so the picture shows what players see
	local skip = {}
	for _, d in workspace:GetDescendants() do
		if d:IsA("BasePart") and d.Transparency >= 0.9 then
			table.insert(skip, d)
		end
	end
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = skip
	params.IgnoreWater = false
	local top = hi.Y + 100
	local depth = (hi.Y - lo.Y) + 600
	local terrain = workspace.Terrain
	local px = buffer.create(w * hgt * 3)
	local hits = 0
	for row = 0, hgt - 1 do
		local z = lo.Z + (row + 0.5) / hgt * spanZ
		for col = 0, w - 1 do
			local x = lo.X + (col + 0.5) / w * spanX
			local r = workspace:Raycast(Vector3.new(x, top, z), Vector3.new(0, -depth, 0), params)
			local cr, cg, cb = 22, 48, 82 -- open sea
			if r then
				hits += 1
				local color
				if r.Instance == terrain then
					if r.Material == Enum.Material.Water then
						color = Color3.fromRGB(38, 92, 150)
					else
						local ok, c = pcall(terrain.GetMaterialColor, terrain, r.Material)
						color = if ok then c else Color3.fromRGB(120, 120, 110)
					end
				else
					color = (r.Instance :: BasePart).Color
				end
				local shade = 0.55 + 0.45 * math.clamp((r.Position.Y - lo.Y) / math.max(1, hi.Y - lo.Y), 0, 1)
				cr = math.floor(math.clamp(color.R * 255 * shade, 0, 255))
				cg = math.floor(math.clamp(color.G * 255 * shade, 0, 255))
				cb = math.floor(math.clamp(color.B * 255 * shade, 0, 255))
			end
			local i = (row * w + col) * 3
			buffer.writeu8(px, i, cr)
			buffer.writeu8(px, i + 1, cg)
			buffer.writeu8(px, i + 2, cb)
		end
		if row % 8 == 0 then
			status(`Making the world map... {math.floor(row / hgt * 100)}%`, GOLD)
			task.wait()
		end
	end
	-- 3) pins: islands (with their box), quest NPCs and other service NPCs, boss spawns
	local pins = {}
	for _, e in frame do
		local c = (e.lo + e.hi) / 2
		table.insert(pins, { kind = "island", name = e.name, x = c.X, z = c.Z, minX = e.lo.X, maxX = e.hi.X, minZ = e.lo.Z, maxZ = e.hi.Z })
	end
	local service = workspace:FindFirstChild("ServiceNPCs")
	for _, folder in { service, workspace:FindFirstChild("NPCs"), workspace:FindFirstChild("QuestNPCs") } do
		if folder then
			for _, n in folder:GetChildren() do
				if n:IsA("Model") then
					local ok, p = pcall(function()
						return n:GetPivot().Position
					end)
					if ok then
						table.insert(pins, { kind = "npc", name = cleanText(n.Name), x = p.X, z = p.Z, path = pathOf(n) })
					end
				end
			end
		end
	end
	for _, d in workspace:GetChildren() do
		local bossName = string.match(d.Name, "^BossSpawn_(.+)$") or string.match(d.Name, "^TimedBossSpawn_(.+)_Container$")
		if bossName then
			local ok, p = pcall(function()
				return if d:IsA("Model") then d:GetPivot().Position else (d :: BasePart).Position
			end)
			if ok then
				table.insert(pins, { kind = "boss", name = cleanText(bossName), x = p.X, z = p.Z, path = pathOf(d) })
			end
		end
	end
	-- 4) send (in parts: Studio limits one request's size)
	status("Sending the world map...", GOLD)
	-- encode and send one slice at a time (a big picture as one string would use a lot of memory)
	local shotId = HttpService:GenerateGUID(false)
	local SLICE = 450000 -- bytes per part (a multiple of 3, so the base64 pieces join up)
	local total = buffer.len(px)
	local parts = math.max(1, math.ceil(total / SLICE))
	local body, err
	for i = 1, parts do
		local from = (i - 1) * SLICE
		local len = math.min(SLICE, total - from)
		local piece = buffer.create(len)
		buffer.copy(piece, 0, px, from, len)
		status(`Sending the world map... part ${i} of ${parts}`, GOLD)
		body, err = request("POST", "/api/roblox/mapshot", {
			shotId = shotId,
			part = i,
			parts = parts,
			data = base64(piece),
			width = w,
			height = hgt,
			bounds = { minX = lo.X, maxX = hi.X, minZ = lo.Z, maxZ = hi.Z, minY = lo.Y, maxY = hi.Y },
			pins = if i == 1 then pins else {},
			placeName = cleanText(game.Name),
			hits = hits,
			area = island,
		})
		if not body then
			break
		end
	end
	if not body then
		local e = json(err)
		status("World map failed: " .. tostring(e and e.error or err), RED)
		return
	end
	local r = json(body) or {}
	status(`World map sent: {w}x{hgt}, {r.pins or #pins} pins`, JADE)
	panel.MapInfo.Text = `{#frame} islands, {r.npcPlaced or 0} NPCs placed on islands, {r.pins or #pins} pins. Open World map in the app. Read only: nothing in the place changed.`
end

local function safeMapShot(size, island)
	local ok, e = pcall(mapShot, size, island)
	if not ok then
		warn("[Fatewright] World map failed: " .. tostring(e))
		status("World map failed (see Output)", RED)
	end
end

-- a scan that errors must not leave "scanning" stuck or stop the background loop
local function safeScan(quiet, full)
	local ok, e = pcall(scan, quiet, full)
	if not ok then
		scanning = false
		health.st, health.err = "scan failed", tostring(e)
		warn("[Fatewright] Scan failed: " .. tostring(e))
		status("Scan failed (see Output)", RED)
		log("Scan failed: " .. tostring(e))
	end
end

-- the panel shows whether this game is read only, and hides what could write into it
local function paintMode()
	local m = panel:FindFirstChild("Mode")
	if m then
		m.Text = (if readOnlyGame then "Read only: Fatewright only reads this game." else "Sync can put the story into ReplicatedStorage.Fatewright.")
			.. (if mainScanner then "" else " A teammate's plugin is scanning this place.")
		m.TextColor3 = if readOnlyGame then JADE else GOLD
	end
	panel.Sync.Visible = not readOnlyGame
	panel.Auto.Visible = not readOnlyGame
	local head = panel:FindFirstChild("StoryHead")
	if head then
		head.Visible = not readOnlyGame
	end
end

-- "show in Studio": select it and look at it (only the Studio camera moves; nothing in the place changes)
local Selection = game:GetService("Selection")
local function showInStudio(path)
	local target = findByPath(path or "")
	if not target then
		status("Couldn't find " .. tostring(path) .. " in this place", RED)
		return
	end
	Selection:Set({ target })
	local ok, cf = pcall(function()
		return if target:IsA("Model") then target:GetPivot() elseif target:IsA("BasePart") then target.CFrame else nil
	end)
	if ok and cf then
		local cam = workspace.CurrentCamera
		cam.CFrame = CFrame.lookAt(cf.Position + Vector3.new(0, 45, 70), cf.Position)
		cam.Focus = cf
	end
	status("Showing " .. target.Name, JADE)
end

panel.Sync.Activated:Connect(function()
	sync(false)
end)
panel.Scan.Activated:Connect(function()
	safeScan(false, true)
end)
panel.MapShot.Activated:Connect(function()
	task.spawn(safeMapShot, 1536)
end)
panel.Auto.Activated:Connect(function()
	settings.Auto = not settings.Auto
	plugin:SetSetting("FateAuto", settings.Auto)
	paint()
	if settings.Auto then
		sync(true)
	end
end)
panel.AutoScan.Activated:Connect(function()
	settings.AutoScan = not settings.AutoScan
	plugin:SetSetting("FateAutoScan", settings.AutoScan)
	paint()
	if settings.AutoScan then
		safeScan(true)
	end
end)
panel.Telemetry.Activated:Connect(function()
	settings.Telemetry = not settings.Telemetry
	plugin:SetSetting("FateTelemetry", settings.Telemetry)
	paint()
	refreshTelemetryFlag(folder())
end)
panel.Url.FocusLost:Connect(function()
	plugin:SetSetting("FateUrl", panel.Url.Text)
	lastVersion = nil
	hello()
end)
button.Click:Connect(function()
	widget.Enabled = not widget.Enabled
end)
widget:GetPropertyChangedSignal("Enabled"):Connect(function()
	button:SetActive(widget.Enabled)
end)
paint()

-- ------------------------------------------------------------------------------- background loop
-- Every 2 s: find the project (until found), auto-sync when the story changed, auto-scan when scripts
-- changed, and open scripts the app asked for.
task.spawn(function()
	local firstScan = true
	local since = 0
	while true do
		task.wait(2)
		since += 2
		if not project then
			if since >= 6 then
				since = 0
				hello()
			end
			continue
		end
		local hq = `/api/roblox/poll?st=${HttpService:UrlEncode(health.st)}&err=${HttpService:UrlEncode(string.sub(health.err, 1, 200))}&ls=${health.ls}&sc=${health.sc}&user=${userName()}`
		local body, _, code = request("GET", hq)
		if not body then
			if code == 409 then
				project = nil
				hello()
			else
				status("Lost the app: is it still running?", RED)
			end
			continue
		end
		local r = json(body)
		if not r then
			continue
		end
		if panel.Status.Text == "Lost the app: is it still running?" then
			status("Connected", JADE)
		end
		readOnlyGame = r.readOnly == true
		mainScanner = r.mainScanner ~= false
		if r.needFull then
			needFull = true
		end
		if type(r.skip) == "table" then
			local list = {}
			for _, g in r.skip do
				if type(g) == "string" and g ~= "" then
					table.insert(list, globToPattern(g))
				end
			end
			skipPatterns = list
		end
		paintMode()
		if health.st == "starting" then
			health.st = "ok"
		end
		for _, cmd in r.commands or {} do
			if cmd.kind == "rewrite" then
				applyNumbers(cmd)
			end
			if cmd.kind == "mapshot" then
				task.spawn(safeMapShot, cmd.size, if type(cmd.island) == "string" then cmd.island else nil)
			end
			if cmd.kind == "scan" then
				task.spawn(safeScan, false, cmd.full == true)
			end
			if cmd.kind == "show" then
				showInStudio(cmd.path)
			end
			if cmd.kind == "open" then
				local target = findByPath(cmd.path or "")
				if target and target:IsA("LuaSourceContainer") then
					local ok = pcall(function()
						plugin:OpenScript(target, cmd.line or 1)
					end)
					if not ok then
						pcall(ScriptEditorService.OpenScriptDocumentAsync, ScriptEditorService, target)
					end
					status("Opened " .. target.Name, JADE)
				else
					status("Couldn't find " .. tostring(cmd.path) .. " in this place", RED)
				end
			end
		end
		if r.readOnly and settings.Auto then -- read-only game: auto-sync goes off and stays off
			settings.Auto = false
			plugin:SetSetting("FateAuto", false)
			paint()
			status("Read-only game: auto-sync is off", GOLD)
		end
		if settings.Auto and not r.readOnly and r.version ~= lastVersion then
			if sync(true) then
				lastVersion = r.version
			end
		end
		local mode = r.scanMode or "watch" -- this game's setting in the app: watch | open | manual
		if mode == "manual" then
			firstScan, scanDirty = false, false
		elseif mode == "open" then
			scanDirty = false
		end
		if settings.AutoScan and mainScanner and (firstScan or scanDirty) and not scanning then
			firstScan = false
			task.wait(if scanDirty then 3 else 0) -- let a burst of edits finish
			safeScan(true) -- one bad scan must never stop this loop
		end
	end
end)

task.defer(hello)

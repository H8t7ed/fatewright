// Writes roblox/plugin/src/Panel.model.json: the plugin's panel as real instances (Rojo model), so the
// plugin only clones and fills it in. Run after changing the layout: node tools/make_panel.js
"use strict";
const fs = require("fs");
const path = require("path");

const C = (hex) => { const n = parseInt(hex.slice(1), 16); return { Color3: [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((x) => Math.round(x * 1000) / 1000) }; };
const U2 = (sx, ox, sy, oy) => ({ UDim2: [[sx, ox], [sy, oy]] });
const U = (s, o) => ({ UDim: [s, o] });
const BG = "#0b0d12", PANEL = "#151922", LINE = "#343946", GOLD = "#d8b46a", INK = "#e9e4d8", DIM = "#9a9fad", JADE = "#6fbfa0";

const corner = () => ({ Name: "Corner", ClassName: "UICorner", Properties: { CornerRadius: U(0, 6) } });
const stroke = (color = LINE) => ({ Name: "Stroke", ClassName: "UIStroke", Properties: { Color: C(color), ApplyStrokeMode: "Border", Thickness: 1 } });
const pad = (n) => ({ Name: "Pad", ClassName: "UIPadding", Properties: { PaddingLeft: U(0, n), PaddingRight: U(0, n), PaddingTop: U(0, n), PaddingBottom: U(0, n) } });

let order = 0;
function label(Name, Text, { size = 15, color = INK, font = "SourceSans", h = 20, wrap = false, auto = false } = {}) {
  return { Name, ClassName: "TextLabel", Properties: { LayoutOrder: ++order, Size: U2(1, 0, 0, h), BackgroundTransparency: 1, Text, Font: font, TextSize: size, TextColor3: C(color),
    TextXAlignment: "Left", TextYAlignment: "Top", TextWrapped: wrap, ...(auto ? { AutomaticSize: "Y" } : {}) } };
}
function button(Name, Text, { primary = false, h = 34 } = {}) {
  return { Name, ClassName: "TextButton", Properties: { LayoutOrder: ++order, Size: U2(1, 0, 0, h), BackgroundColor3: C(primary ? GOLD : PANEL), AutoButtonColor: true, Text,
    Font: primary ? "SourceSansBold" : "SourceSansSemibold", TextSize: 16, TextColor3: C(primary ? "#1a1409" : INK) }, Children: [corner(), stroke(primary ? GOLD : LINE)] };
}
function section(Name, Text) { return label(Name, Text.toUpperCase(), { size: 12, color: DIM, font: "SourceSansBold", h: 16 }); }

const panel = {
  ClassName: "ScrollingFrame",
  Properties: { Size: U2(1, 0, 1, 0), BackgroundColor3: C(BG), BorderSizePixel: 0, CanvasSize: U2(0, 0, 0, 0), AutomaticCanvasSize: "Y", ScrollBarThickness: 6, ScrollBarImageColor3: C(LINE), ScrollingDirection: "Y" },
  Children: [
    { Name: "Padding", ClassName: "UIPadding", Properties: { PaddingLeft: U(0, 12), PaddingRight: U(0, 14), PaddingTop: U(0, 12), PaddingBottom: U(0, 16) } },
    { Name: "Layout", ClassName: "UIListLayout", Properties: { Padding: U(0, 8), SortOrder: "LayoutOrder" } },
    label("Title", "Fatewright", { size: 24, color: "#f1d28a", font: "Garamond", h: 28 }),
    label("Status", "Looking for the app...", { size: 15, color: GOLD, font: "SourceSansSemibold", wrap: true, auto: true, h: 18 }),
    {
      Name: "LinkBox", ClassName: "Frame", Properties: { LayoutOrder: ++order, Size: U2(1, 0, 0, 0), AutomaticSize: "Y", BackgroundColor3: C(PANEL), Visible: false },
      Children: [corner(), stroke(GOLD), pad(10),
        { Name: "Layout", ClassName: "UIListLayout", Properties: { Padding: U(0, 6), SortOrder: "LayoutOrder" } },
        { Name: "Ask", ClassName: "TextLabel", Properties: { LayoutOrder: 1, Size: U2(1, 0, 0, 18), AutomaticSize: "Y", BackgroundTransparency: 1, TextWrapped: true, Font: "SourceSans", TextSize: 15, TextColor3: C(INK), TextXAlignment: "Left", Text: "This place isn't linked to a project yet. Which game is it part of?" } },
        { Name: "List", ClassName: "Frame", Properties: { LayoutOrder: 2, Size: U2(1, 0, 0, 0), AutomaticSize: "Y", BackgroundTransparency: 1 },
          Children: [{ Name: "Layout", ClassName: "UIListLayout", Properties: { Padding: U(0, 4), SortOrder: "LayoutOrder" } },
            { Name: "Template", ClassName: "TextButton", Properties: { Visible: false, Size: U2(1, 0, 0, 30), BackgroundColor3: C(BG), Text: "Project", Font: "SourceSansSemibold", TextSize: 15, TextColor3: C(INK), AutoButtonColor: true }, Children: [corner(), stroke()] }] },
      ],
    },
    section("ProjectHead", "Project"),
    label("Project", "-", { size: 17, font: "SourceSansSemibold", h: 22, wrap: true, auto: true }),
    label("Mode", "", { size: 14, color: DIM, wrap: true, auto: true, h: 18 }),
    section("StoryHead", "Story"),
    button("Sync", "Sync story into this place", { primary: true }),
    button("Auto", "Auto-sync: OFF"),
    section("GameHead", "Game quests"),
    button("Scan", "Scan this place's quests"),
    button("AutoScan", "Auto-scan when scripts change: OFF"),
    label("ScanInfo", "The scan only reads the game. It never changes your scripts.", { size: 14, color: DIM, wrap: true, auto: true, h: 18 }),
    section("MapHead", "World map"),
    button("MapShot", "Make world map (top-down picture)"),
    label("MapInfo", "Looks down on the place from above and sends the picture, the islands and the NPCs to the app. Read only.", { size: 14, color: DIM, wrap: true, auto: true, h: 18 }),
    section("PlaytestHead", "Playtests"),
    button("Telemetry", "Send playtest results to the app: OFF"),
    label("Info", "", { size: 14, color: DIM, wrap: true, auto: true, h: 18 }),
    section("LogHead", "Recent"),
    label("Log", "", { size: 13, color: DIM, wrap: true, auto: true, h: 18 }),
    section("UrlHead", "App address"),
    { Name: "Url", ClassName: "TextBox", Properties: { LayoutOrder: ++order, Size: U2(1, 0, 0, 30), BackgroundColor3: C(PANEL), Text: "http://localhost:7420", PlaceholderText: "http://localhost:7420",
      Font: "Code", TextSize: 14, TextColor3: C(INK), ClearTextOnFocus: false, TextXAlignment: "Left" }, Children: [corner(), stroke(), { Name: "Pad", ClassName: "UIPadding", Properties: { PaddingLeft: U(0, 8) } }] },
    label("Help", "Start the Fatewright app on this PC. The plugin finds the project for this place by itself. Sync puts the story in ReplicatedStorage.Fatewright.", { size: 13, color: DIM, wrap: true, auto: true, h: 18 }),
  ],
};

const out = path.join(__dirname, "..", "roblox", "plugin", "src", "Panel.model.json");
fs.writeFileSync(out, JSON.stringify(panel, null, 1));
console.log("wrote", out);

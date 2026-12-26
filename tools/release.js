// Publishes a new Fatewright version to GitHub Releases, so every copy of the app can update itself.
//   set GITHUB_TOKEN=...   (a fine-grained token with "Contents: read and write" on the repo)
//   node tools/release.js <owner/repo> <version> "what changed"
// It sets package.json's version, builds dist/Fatewright-<version>.zip, creates the release v<version>
// and uploads the zip. The repo needs at least one commit (GitHub makes the tag from it).
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const [repo, version, notes = ""] = process.argv.slice(2);
const token = process.env.GITHUB_TOKEN;
if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "") || !/^\d+\.\d+\.\d+$/.test(version || "")) { console.log('usage: node tools/release.js <owner/repo> <1.2.3> "what changed"'); process.exit(2); }
if (!token) { console.log("set GITHUB_TOKEN first (github.com > Settings > Developer settings > Fine-grained tokens)"); process.exit(2); }

const ROOT = path.join(__dirname, "..");
const pkgFile = path.join(ROOT, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
pkg.version = version;
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
execFileSync(process.execPath, [path.join(__dirname, "package.js")], { stdio: "inherit" });
const zip = path.join(ROOT, "dist", `Fatewright-${version}.zip`);

const gh = async (url, opts = {}) => {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "Fatewright-release", ...(opts.headers || {}) } });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${body && body.message ? body.message : text.slice(0, 200)}`);
  return body;
};
(async () => {
  const rel = await gh(`https://api.github.com/repos/${repo}/releases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tag_name: `v${version}`, name: `Fatewright ${version}`, body: notes, draft: false, prerelease: false }) });
  await gh(`https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(path.basename(zip))}`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: fs.readFileSync(zip) });
  console.log(`published ${rel.html_url}`);
})().catch((e) => { console.error(e.message); process.exit(1); });

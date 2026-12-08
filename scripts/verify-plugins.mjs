#!/usr/bin/env node
// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
// Verifies the plugin registry: manifest schema, capability allowlist,
// entry-file existence, enabled-state references, merge determinism.
// Exit 0 = pass, 1 = fail.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const PLUGINS_DIR = path.join(ROOT, "plugins");
const STATE_FILE = path.join(ROOT, "data", "plugins-state.json");

const CHECK = "✓";
const FAIL = "✗";
let failures = 0;

function check(ok, label, detail = "") {
  console.log(`  ${ok ? CHECK : FAIL}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const KINDS = new Set(["design", "marketing", "both"]);
const CAPABILITIES = new Set(["system-prompt-fragment", "slash-commands", "style-preset"]);

function validateManifest(raw, dirName) {
  const errors = [];
  if (!raw || typeof raw !== "object") return ["manifest is not an object"];
  if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) errors.push("id must match " + ID_RE);
  if (raw.id !== dirName) errors.push(`id "${raw.id}" must equal directory name "${dirName}"`);
  if (typeof raw.version !== "string" || !SEMVER_RE.test(raw.version)) errors.push("version must be semver x.y.z");
  if (typeof raw.name !== "string" || !raw.name.trim()) errors.push("name required");
  if (!KINDS.has(raw.kind)) errors.push(`kind must be one of ${[...KINDS].join(", ")}`);
  if (!Array.isArray(raw.capabilities) || raw.capabilities.length === 0) errors.push("capabilities must be a non-empty array");
  else raw.capabilities.forEach((c) => { if (!CAPABILITIES.has(c)) errors.push(`capability "${c}" not in allowlist`); });
  if (!raw.entry || typeof raw.entry !== "object") errors.push("entry object required");
  else {
    for (const [cap, rel] of Object.entries(raw.entry)) {
      if (typeof rel === "string" && rel.includes("..")) errors.push(`entry.${cap} must not contain ".."`);
    }
    if (raw.capabilities?.includes("system-prompt-fragment") && typeof raw.entry.promptFragment !== "string") errors.push("entry.promptFragment required for system-prompt-fragment");
    if (raw.capabilities?.includes("slash-commands") && typeof raw.entry.commands !== "string") errors.push("entry.commands required for slash-commands");
    if (raw.capabilities?.includes("style-preset") && typeof raw.entry.stylePreset !== "string") errors.push("entry.stylePreset required for style-preset");
  }
  return errors;
}

function loadState() {
  if (!existsSync(STATE_FILE)) return { state: { enabled: [] }, error: null };
  try {
    return { state: JSON.parse(readFileSync(STATE_FILE, "utf-8")), error: null };
  } catch (e) {
    return { state: null, error: e.message };
  }
}

function discover() {
  if (!existsSync(PLUGINS_DIR)) return { plugins: [], warnings: ["plugins/ directory missing"] };
  const plugins = [];
  const warnings = [];
  const dirs = [];
  for (const d of readdirSync(PLUGINS_DIR).sort()) {
    let isDir = false;
    try { isDir = statSync(path.join(PLUGINS_DIR, d)).isDirectory(); }
    catch (e) { warnings.push(`${d}: unreadable (${e.message})`); continue; }
    if (isDir) dirs.push(d);
  }
  for (const dir of dirs) {
    const manifestPath = path.join(PLUGINS_DIR, dir, "plugin.json");
    if (!existsSync(manifestPath)) { warnings.push(`${dir}: no plugin.json`); continue; }
    let raw;
    try { raw = JSON.parse(readFileSync(manifestPath, "utf-8")); }
    catch (e) { warnings.push(`${dir}: plugin.json invalid JSON (${e.message})`); continue; }
    const errors = validateManifest(raw, dir);
    if (errors.length > 0) { warnings.push(`${dir}: ${errors.join("; ")}`); continue; }
    let entryInvalid = false;
    for (const [cap, rel] of Object.entries(raw.entry)) {
      if (typeof rel !== "string") continue;
      if (!existsSync(path.join(PLUGINS_DIR, dir, rel))) { warnings.push(`${dir}: entry.${cap} file missing (${rel})`); continue; }
      if (rel.endsWith(".json")) {
        try { JSON.parse(readFileSync(path.join(PLUGINS_DIR, dir, rel), "utf-8")); }
        catch (e) { warnings.push(`${dir}: entry.${cap} invalid (${e.message})`); entryInvalid = true; break; }
      }
    }
    if (entryInvalid) continue;
    plugins.push(raw);
  }
  return { plugins, warnings };
}

// Run 1
const a = discover();
const stateA = loadState();
// Run 2 (determinism)
const b = discover();
const stateB = loadState();

console.log("");
check(a.plugins.length > 0, "at least one valid plugin", `${a.plugins.length} found`);
for (const w of a.warnings) check(false, "warning-free", w);
check(JSON.stringify(a.plugins) === JSON.stringify(b.plugins), "merge determinism", "two discoveries deep-equal");

check(stateA.error === null, "state file readable", stateA.error ? `state file unreadable: ${stateA.error}` : "ok");
check(stateB.error === null, "state file readable (run 2)", stateB.error ? `state file unreadable: ${stateB.error}` : "ok");
const stateReadable = stateA.error === null && stateB.error === null;
check(!stateReadable || JSON.stringify(stateA.state) === JSON.stringify(stateB.state), "state read determinism");

const ids = new Set(a.plugins.map((p) => p.id));
const enabledIsArray = stateReadable && Array.isArray(stateA.state?.enabled);
check(enabledIsArray, "state.enabled is an array", enabledIsArray ? `${stateA.state.enabled.length} enabled` : "state.enabled missing or not an array");
const enabled = enabledIsArray ? stateA.state.enabled : [];
const dangling = enabled.filter((id) => !ids.has(id));
check(dangling.length === 0, "enabled state references existing plugins", dangling.length ? `dangling: ${dangling.join(", ")}` : `${enabled.length} enabled`);

console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log(`  all plugin checks passed (${a.plugins.length} plugins)`);
process.exit(0);

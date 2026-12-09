// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import { readdir, readFile, stat } from "fs/promises";
import path from "path";
import { readDataSafe, writeData } from "./data";
import type {
  LoadedPlugin,
  PluginCapability,
  PluginCommand,
  PluginManifest,
  PluginSummary,
} from "@/types/plugin";

const PLUGINS_DIR = path.resolve(process.cwd(), "plugins");
const STATE_FILE = "plugins-state.json";

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const KINDS = new Set(["design", "marketing", "both"]);
const CAPABILITIES = new Set<PluginCapability>([
  "system-prompt-fragment",
  "slash-commands",
  "style-preset",
]);

interface PluginState {
  enabled: string[];
}

async function loadState(): Promise<PluginState> {
  const s = await readDataSafe<PluginState>(STATE_FILE, { enabled: [] });
  return { enabled: Array.isArray(s.enabled) ? s.enabled : [] };
}

async function saveState(state: PluginState): Promise<void> {
  await writeData(STATE_FILE, state);
}

function validateManifest(raw: unknown, dirName: string): string[] {
  const errors: string[] = [];
  const m = raw as Partial<PluginManifest>;
  if (!m || typeof m !== "object") return ["manifest is not an object"];
  if (typeof m.id !== "string" || !ID_RE.test(m.id)) errors.push("invalid id");
  if (m.id !== dirName) errors.push(`id must equal directory name (${dirName})`);
  if (typeof m.version !== "string" || !SEMVER_RE.test(m.version)) errors.push("version must be semver");
  if (typeof m.name !== "string" || !m.name.trim()) errors.push("name required");
  if (!KINDS.has(m.kind as string)) errors.push("invalid kind");
  if (!Array.isArray(m.capabilities) || m.capabilities.length === 0) {
    errors.push("capabilities must be non-empty");
  } else {
    for (const c of m.capabilities) if (!CAPABILITIES.has(c as PluginCapability)) errors.push(`capability not allowed: ${c}`);
  }
  if (!m.entry || typeof m.entry !== "object") {
    errors.push("entry required");
  } else {
    for (const [cap, rel] of Object.entries(m.entry)) {
      if (typeof rel === "string" && rel.includes("..")) errors.push(`entry.${cap} must not contain ".."`);
    }
    if (m.capabilities?.includes("system-prompt-fragment") && typeof m.entry.promptFragment !== "string") errors.push("entry.promptFragment required");
    if (m.capabilities?.includes("slash-commands") && typeof m.entry.commands !== "string") errors.push("entry.commands required");
    if (m.capabilities?.includes("style-preset") && typeof m.entry.stylePreset !== "string") errors.push("entry.stylePreset required");
  }
  return errors;
}

async function fileExists(p: string): Promise<boolean> {
  try { await stat(p); return true; } catch { return false; }
}

interface Discovered {
  manifest: PluginManifest;
  dir: string;
  commands?: PluginCommand[];
  stylePreset?: Record<string, unknown>;
}

async function discover(): Promise<{ plugins: Discovered[]; warnings: string[] }> {
  const plugins: Discovered[] = [];
  const warnings: string[] = [];
  let dirs: string[] = [];
  try { dirs = await readdir(PLUGINS_DIR); } catch { return { plugins, warnings: ["plugins/ directory missing"] }; }
  dirs.sort(); // deterministic merge order
  for (const dir of dirs) {
    const abs = path.join(PLUGINS_DIR, dir);
    let isDir = false;
    try { isDir = (await stat(abs)).isDirectory(); }
    catch (e) { warnings.push(`${dir}: unreadable (${(e as Error).message})`); continue; }
    if (!isDir) continue;
    const manifestPath = path.join(abs, "plugin.json");
    if (!(await fileExists(manifestPath))) { warnings.push(`${dir}: no plugin.json`); continue; }
    let raw: unknown;
    try { raw = JSON.parse(await readFile(manifestPath, "utf-8")); }
    catch (e) { warnings.push(`${dir}: invalid JSON (${(e as Error).message})`); continue; }
    const errors = validateManifest(raw, dir);
    if (errors.length > 0) { warnings.push(`${dir}: ${errors.join("; ")}`); continue; }
    const manifest = raw as PluginManifest;
    const parsed: { commands?: PluginCommand[]; stylePreset?: Record<string, unknown> } = {};
    let invalidEntry = false;
    for (const [cap, rel] of Object.entries(manifest.entry)) {
      if (typeof rel !== "string") continue;
      if (!(await fileExists(path.join(abs, rel)))) { warnings.push(`${dir}: entry.${cap} missing (${rel})`); continue; }
      if (rel.endsWith(".json")) {
        try {
          const data: unknown = JSON.parse(await readFile(path.join(abs, rel), "utf-8"));
          if (cap === "commands") parsed.commands = data as PluginCommand[];
          if (cap === "stylePreset") parsed.stylePreset = data as Record<string, unknown>;
        } catch (e) {
          warnings.push(`${dir}: entry.${cap} invalid (${(e as Error).message})`);
          invalidEntry = true;
          break;
        }
      }
    }
    if (invalidEntry) continue;
    plugins.push({ manifest, dir: abs, ...parsed });
  }
  return { plugins, warnings };
}

export async function listPluginSummaries(): Promise<{ plugins: PluginSummary[]; warnings: string[] }> {
  const [{ plugins, warnings }, state] = await Promise.all([discover(), loadState()]);
  return {
    plugins: plugins.map(({ manifest }) => ({
      id: manifest.id,
      version: manifest.version,
      name: manifest.name,
      kind: manifest.kind,
      capabilities: manifest.capabilities,
      description: manifest.description,
      enabled: state.enabled.includes(manifest.id),
    })),
    warnings,
  };
}

async function loadPlugin({
  manifest,
  dir,
  commands,
  stylePreset,
}: Discovered): Promise<LoadedPlugin | null> {
  const lp: LoadedPlugin = { manifest };
  if (manifest.entry.promptFragment) {
    try {
      lp.promptFragment = await readFile(path.join(dir, manifest.entry.promptFragment), "utf-8");
    } catch {
      return null; // vanished between discovery and load — skip rather than 500
    }
  }
  lp.commands = commands;
  lp.stylePreset = stylePreset;
  return lp;
}

/**
 * All plugins on disk as LoadedPlugin, WITHOUT the enabled-state filter.
 * Used by trace replay, which reconstructs what WAS injected regardless of
 * current toggle state. Same validation/discovery as getEnabledPlugins.
 */
export async function discoverAllPlugins(): Promise<LoadedPlugin[]> {
  const { plugins } = await discover();
  const loaded: LoadedPlugin[] = [];
  for (const p of plugins) {
    const lp = await loadPlugin(p);
    if (lp) loaded.push(lp);
  }
  return loaded;
}

export async function getEnabledPlugins(): Promise<LoadedPlugin[]> {
  const [{ plugins }, state] = await Promise.all([discover(), loadState()]);
  const loaded: LoadedPlugin[] = [];
  for (const p of plugins) {
    if (!state.enabled.includes(p.manifest.id)) continue;
    const lp = await loadPlugin(p);
    if (lp) loaded.push(lp);
  }
  return loaded;
}

export async function setPluginEnabled(id: string, enabled: boolean): Promise<boolean> {
  const { plugins } = await discover();
  if (!plugins.some((p) => p.manifest.id === id)) return false;
  const state = await loadState();
  const set = new Set(state.enabled);
  if (enabled) set.add(id); else set.delete(id);
  await saveState({ enabled: [...set].sort() });
  return true;
}

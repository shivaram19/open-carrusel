// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
export type PluginKind = "design" | "marketing" | "both";

export type PluginCapability =
  | "system-prompt-fragment"
  | "slash-commands"
  | "style-preset";

export interface PluginManifest {
  id: string;
  version: string;
  name: string;
  kind: PluginKind;
  capabilities: PluginCapability[];
  description?: string;
  entry: {
    promptFragment?: string; // markdown, relative to plugin dir
    commands?: string; // json, relative to plugin dir
    stylePreset?: string; // json, relative to plugin dir
  };
}

export interface PluginCommand {
  name: string;
  description: string;
  prompt: string;
}

export interface PluginSummary {
  id: string;
  version: string;
  name: string;
  kind: PluginKind;
  capabilities: PluginCapability[];
  description?: string;
  enabled: boolean;
}

export interface LoadedPlugin {
  manifest: PluginManifest;
  promptFragment?: string;
  commands?: PluginCommand[];
  // raw design-pack preset json (brand merged at apply time)
  stylePreset?: Record<string, unknown>;
}

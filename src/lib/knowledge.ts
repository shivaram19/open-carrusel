// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Knowledge index: governed brand docs from the parent repo, indexed for
// deterministic retrieval into the chat system prompt. Plain fs, no deps.
import { mkdir, readdir, readFile, stat, writeFile } from "fs/promises";
import path from "path";
import type { KnowledgeChunk } from "@/types/knowledge";

export type { KnowledgeChunk };

export interface KnowledgeIndexEntry {
  /** Repo-relative path, always forward slashes — e.g. "docs/voice.md" */
  path: string;
  /** Absolute path on disk (for reading + staleness checks) */
  absPath: string;
  title: string;
  headings: string[];
  tags: string[];
  mtimeMs: number;
  sizeBytes: number;
}

export interface KnowledgeIndex {
  generatedAt: string;
  entries: KnowledgeIndexEntry[];
}

const ROOT = path.resolve(process.cwd());
const INDEX_FILE = path.join(ROOT, "data", "knowledge-index.json");
const SOURCE_DIRS = [path.join(ROOT, "..", "docs"), path.join(ROOT, "..", "content")];

// Always-on brand rules. Deliberately excludes docs/first-principles.md
// (meta-doc that mentions "R1–R7"; governed source defines R1–R6) and
// docs/superpowers/ (build plans, not brand rules).
const ALWAYS_ON = [
  "docs/audience-vocabulary.md",
  "docs/voice.md",
  "docs/content-rotation.md",
  "docs/segment-dialects.md",
  "docs/research-backed-fundamentals.md",
];

// Extra tags beyond the filename slug.
const TAG_MAP: Record<string, string[]> = {
  "docs/audience-vocabulary.md": ["voice", "v9", "lexicon"],
  "docs/voice.md": ["voice"],
  "docs/content-rotation.md": ["rotation", "strategies"],
  "docs/segment-dialects.md": ["segments", "personas"],
  "docs/audience-personas.md": ["personas", "segments"],
  "docs/research-backed-fundamentals.md": ["principles", "checklist"],
  "docs/design-perception.md": ["design", "distinctive-assets"],
  "docs/instagram-attention.md": ["attention", "hooks"],
};

function slugOf(relPath: string): string {
  const base = path.posix.basename(relPath).replace(/\.md$/, "");
  return base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

async function walkMarkdown(dir: string, relPrefix: string, out: string[]): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return; // source dir absent (e.g. deployed fork) — skip, never fatal
  }
  for (const name of names.sort()) {
    const abs = path.join(dir, name);
    const rel = relPrefix + "/" + name;
    const st = await stat(abs).catch(() => null);
    if (!st) continue;
    if (st.isDirectory()) {
      if (name === "superpowers" || name.startsWith(".")) continue;
      await walkMarkdown(abs, rel, out);
    } else if (name.endsWith(".md")) {
      out.push(rel);
    }
  }
}

/** Sorted repo-relative paths of all markdown sources in ../docs and ../content. */
export async function listMarkdownPaths(): Promise<string[]> {
  const relPaths: string[] = [];
  for (const dir of SOURCE_DIRS) {
    const prefix = path.basename(dir) === "docs" ? "docs" : "content";
    await walkMarkdown(dir, prefix, relPaths);
  }
  relPaths.sort();
  return relPaths;
}

function extractTitle(content: string, relPath: string): string {
  const h1 = content.match(/^#\s+(.+)$/m);
  return h1 ? h1[1].trim() : slugOf(relPath);
}

function extractHeadings(content: string): string[] {
  return content.split("\n")
    .filter((l) => l.startsWith("## "))
    .map((l) => l.slice(3).trim())
    .slice(0, 20);
}

export async function buildKnowledgeIndex(): Promise<KnowledgeIndex> {
  const relPaths = await listMarkdownPaths();

  const entries: KnowledgeIndexEntry[] = [];
  for (const rel of relPaths) {
    const absPath = path.join(ROOT, "..", rel);
    try {
      const [content, st] = await Promise.all([readFile(absPath, "utf-8"), stat(absPath)]);
      entries.push({
        path: rel,
        absPath,
        title: extractTitle(content, rel),
        headings: extractHeadings(content),
        tags: [slugOf(rel), ...(TAG_MAP[rel] ?? [])],
        mtimeMs: st.mtimeMs,
        sizeBytes: st.size,
      });
    } catch {
      // unreadable file — skip with silent omission; verify:knowledge catches staleness
    }
  }
  return { generatedAt: new Date().toISOString(), entries };
}

export async function writeKnowledgeIndex(index: KnowledgeIndex): Promise<void> {
  await mkdir(path.dirname(INDEX_FILE), { recursive: true });
  await writeFile(INDEX_FILE, JSON.stringify(index, null, 2));
}

export async function readKnowledgeIndex(): Promise<KnowledgeIndex | null> {
  try {
    const raw = JSON.parse(await readFile(INDEX_FILE, "utf-8"));
    if (raw && Array.isArray(raw.entries)) return raw as KnowledgeIndex;
    return null;
  } catch {
    return null;
  }
}

/** Deterministic always-on selection, sorted by path. Missing sources are dropped. */
export function selectKnowledgeChunkPaths(index: KnowledgeIndex): string[] {
  const present = new Set(index.entries.map((e) => e.path));
  return ALWAYS_ON.filter((p) => present.has(p)).sort();
}

/**
 * Load chunk content for the selected paths, fresh from disk (index is for
 * selection; the file is the truth). Missing/unreadable files are omitted
 * from chunks and reported in missing — buildSystemPrompt proceeds without
 * them, per spec error handling.
 */
export async function getKnowledgeChunks(
  paths: string[]
): Promise<{ chunks: KnowledgeChunk[]; missing: string[] }> {
  const chunks: KnowledgeChunk[] = [];
  const missing: string[] = [];
  for (const rel of [...paths].sort()) {
    const absPath = path.join(ROOT, "..", rel);
    try {
      const content = await readFile(absPath, "utf-8");
      const title = extractTitle(content, rel);
      // Excerpt: strip heading lines, take first ~600 chars, end at paragraph boundary
      const body = content.split("\n").filter((l) => !l.startsWith("#")).join("\n").trim();
      let excerpt = body.slice(0, 600);
      const lastBreak = excerpt.lastIndexOf("\n\n");
      if (lastBreak > 200) excerpt = excerpt.slice(0, lastBreak);
      chunks.push({ path: rel, title, excerpt: excerpt.trim() });
    } catch {
      missing.push(rel);
    }
  }
  return { chunks, missing };
}

/** Rebuild the index if missing or stale; return the current index. */
export async function ensureFreshIndex(): Promise<KnowledgeIndex> {
  const existing = await readKnowledgeIndex();
  if (existing) {
    let stale = false;
    for (const e of existing.entries) {
      try {
        const st = await stat(e.absPath);
        if (st.mtimeMs !== e.mtimeMs) { stale = true; break; }
      } catch { stale = true; break; }
    }
    if (!stale) {
      // Additions were never stat'ed above — a new file in ../docs or
      // ../content only shows up as a path-set difference. Compare sorted
      // sets; any difference (addition or deletion) forces a rebuild.
      const diskPaths = await listMarkdownPaths();
      const indexPaths = existing.entries.map((e) => e.path).sort();
      if (diskPaths.length === indexPaths.length
          && diskPaths.every((p, i) => p === indexPaths[i])) {
        return existing;
      }
    }
  }
  const index = await buildKnowledgeIndex();
  await writeKnowledgeIndex(index);
  return index;
}

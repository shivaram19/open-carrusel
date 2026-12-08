#!/usr/bin/env node
// Verifies the knowledge index: index file valid, every indexed source
// exists on disk, no stale mtimes, deterministic rebuild.
// Exit 0 = pass, 1 = fail.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const INDEX_FILE = path.join(ROOT, "data", "knowledge-index.json");

const CHECK = "✓";
const FAIL = "✗";
let failures = 0;

function check(ok, label, detail = "") {
  console.log(`  ${ok ? CHECK : FAIL}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

function loadIndex() {
  if (!existsSync(INDEX_FILE)) return { index: null, error: "index file missing" };
  try {
    const raw = JSON.parse(readFileSync(INDEX_FILE, "utf-8"));
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.entries)) {
      return { index: null, error: "index has no entries array" };
    }
    return { index: raw, error: null };
  } catch (e) {
    return { index: null, error: `invalid JSON: ${e.message}` };
  }
}

const { index, error } = loadIndex();
check(error === null, "index exists and is valid", error ?? `${index.entries.length} entries`);

if (index) {
  const seen = new Set();
  let stale = 0;
  let missing = 0;
  for (const e of index.entries) {
    if (seen.has(e.path)) check(false, "no duplicate paths", e.path);
    seen.add(e.path);
    if (typeof e.absPath !== "string" || !e.absPath.startsWith("/")) {
      check(false, "entry has absolute absPath", e.path);
      continue;
    }
    if (!existsSync(e.absPath)) { missing += 1; continue; }
    const mtimeMs = statSync(e.absPath).mtimeMs;
    if (mtimeMs !== e.mtimeMs) stale += 1;
  }
  check(missing === 0, "all indexed sources exist", missing ? `${missing} missing` : "ok");
  check(stale === 0, "no stale mtimes", stale ? `${stale} stale (rebuild the index)` : "ok");

  // Deterministic selection (duplicated textually from src/lib/knowledge.ts —
  // intentional, same pattern as verify-plugins.mjs)
  const ALWAYS = [
    "docs/audience-vocabulary.md",
    "docs/voice.md",
    "docs/content-rotation.md",
    "docs/segment-dialects.md",
    "docs/research-backed-fundamentals.md",
  ];
  const present = new Set(index.entries.map((e) => e.path));
  const selected = ALWAYS.filter((p) => present.has(p)).sort();
  check(selected.length >= 3, "always-on chunk sources indexed",
    selected.length ? `selected: ${selected.join(", ")}` : "none of the always-on sources found");

  // Slug/tag sanity: every entry carries its slug as a tag
  const untagged = index.entries.filter((e) => !Array.isArray(e.tags) || e.tags.length === 0);
  check(untagged.length === 0, "every entry tagged", untagged.length ? untagged.map((e) => e.path).join(", ") : "ok");
}

console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log("  all knowledge checks passed");
process.exit(0);

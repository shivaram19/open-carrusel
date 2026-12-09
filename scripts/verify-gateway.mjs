#!/usr/bin/env node
// Verifies the approval gateway: state machine legality by log replay,
// gateway.json ↔ log coherence, checklist gate on approved/exported,
// note integrity against carousels.json.
// Exit 0 = pass, 1 = fail. Check-only: never writes.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const GATEWAY_FILE = path.join(ROOT, "data", "gateway.json");
const LOG_FILE = path.join(ROOT, "data", "gateway-log.jsonl");
const CAROUSELS_FILE = path.join(ROOT, "data", "carousels.json");

const CHECK = "✓", FAIL = "✗";
let failures = 0;
function check(ok, label, detail = "") {
  console.log(`  ${ok ? CHECK : FAIL}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

// Duplicated textually from src/lib/gateway.ts — intentional (verify-plugins idiom)
const LEGAL = {
  draft: ["staged"],
  staged: ["approved", "draft"],
  approved: ["exported", "staged"],
  exported: [],
};
const STATES = Object.keys(LEGAL);
const CHECK_COUNT = 6;

function loadJson(file) {
  try { return JSON.parse(readFileSync(file, "utf-8")); }
  catch (e) { return { __error: e.message }; }
}

// --- gateway.json ---
const gw = existsSync(GATEWAY_FILE) ? loadJson(GATEWAY_FILE) : { carousels: {} };
check(!gw.__error, "gateway.json parses", gw.__error ?? "ok");
const carousels = loadJson(CAROUSELS_FILE);
check(!carousels.__error && Array.isArray(carousels.carousels), "carousels.json loads",
  carousels.__error ?? `${carousels.carousels?.length ?? 0} carousels`);
const slideIds = new Set();
for (const c of carousels.carousels ?? []) for (const s of c.slides ?? []) slideIds.add(s.id);

const entries = gw.carousels && typeof gw.carousels === "object" ? gw.carousels : {};
let badState = 0, badChecks = 0, badNote = 0;
for (const e of Object.values(entries)) {
  if (!STATES.includes(e.state)) { badState++; continue; }
  if ((e.state === "approved" || e.state === "exported")) {
    if (!Array.isArray(e.checks) || e.checks.length !== CHECK_COUNT || !e.checks.every(Boolean)) badChecks++;
  }
  for (const n of e.notes ?? []) {
    if (n.slideId !== null && !slideIds.has(n.slideId)) badNote++;
  }
}
check(badState === 0, "all gateway states valid", badState ? `${badState} invalid` : "ok");
check(badChecks === 0, "approved/exported entries have complete checklist", badChecks ? `${badChecks} incomplete` : "ok");
check(badNote === 0, "all notes reference existing slides (or carousel-level)", badNote ? `${badNote} dangling` : "ok");

// --- log replay ---
if (!existsSync(LOG_FILE)) {
  console.log("  ○  no gateway log yet — skipping replay");
} else {
  const lines = readFileSync(LOG_FILE, "utf-8").split("\n").filter(Boolean);
  const replayed = {}; // carouselId -> state
  let illegal = 0, incoherent = 0, unparsed = 0;
  for (const line of lines) {
    let ev;
    try { ev = JSON.parse(line); } catch { unparsed++; continue; }
    if (ev.to === "note") continue; // notes don't change state
    const from = replayed[ev.carouselId] ?? "draft";
    if (!(LEGAL[from] ?? []).includes(ev.to)) { illegal++; continue; }
    if (ev.from !== from) { incoherent++; }
    replayed[ev.carouselId] = ev.to;
  }
  check(unparsed === 0, "all log lines parse", unparsed ? `${unparsed} bad` : `${lines.length} events`);
  check(illegal === 0, "all logged transitions legal per machine", illegal ? `${illegal} illegal` : "ok");
  check(incoherent === 0, "log from-states chain coherently", incoherent ? `${incoherent} gaps` : "ok");
  let mismatch = 0;
  for (const [cid, e] of Object.entries(entries)) {
    if ((replayed[cid] ?? "draft") !== e.state) mismatch++;
  }
  check(mismatch === 0, "gateway.json states match log replay", mismatch ? `${mismatch} mismatched` : "ok");
}

console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log("  all gateway checks passed");
process.exit(0);

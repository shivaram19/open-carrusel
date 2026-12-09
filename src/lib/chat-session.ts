// Server-side conversation store: data/chats/<sessionId>.json
// The client only sends the latest message + sessionId, so conversation
// continuity lives here, in OpenAI message format.
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { Mutex } from "async-mutex";

export interface StoredMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
  tool_call_id?: string;
}

const CHATS_DIR = path.resolve(process.cwd(), "data", "chats");
export function isValidSessionId(sessionId: string): boolean {
  return /^[a-zA-Z0-9-]+$/.test(sessionId);
}

export const HISTORY_CAP = 40;

function fileFor(sessionId: string): string {
  // Session ids are UUIDs we generate — refuse anything path-shaped.
  if (!/^[a-zA-Z0-9-]+$/.test(sessionId)) {
    throw new Error(`Invalid session id: ${sessionId}`);
  }
  return path.join(CHATS_DIR, `${sessionId}.json`);
}

export function newSessionId(): string {
  return randomUUID();
}

export async function loadSession(sessionId: string): Promise<StoredMessage[]> {
  try {
    const raw = await readFile(fileFor(sessionId), "utf-8");
    const parsed = JSON.parse(raw) as { messages?: StoredMessage[] };
    return Array.isArray(parsed.messages) ? parsed.messages : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function saveSession(
  sessionId: string,
  messages: StoredMessage[]
): Promise<void> {
  await mkdir(CHATS_DIR, { recursive: true });
  const filePath = fileFor(sessionId);
  const tmpPath = filePath + ".tmp";
  await writeFile(
    tmpPath,
    JSON.stringify({ messages: messages.slice(-HISTORY_CAP) }, null, 2),
    "utf-8"
  );
  await rename(tmpPath, filePath);
}

// Serialize read-modify-write per session: a double-submit would otherwise
// lose a turn to last-write-wins (atomic rename prevents torn files only).
const sessionLocks = new Map<string, Mutex>();

export async function withSessionLock<T>(
  sessionId: string,
  fn: () => Promise<T>
): Promise<T> {
  let mutex = sessionLocks.get(sessionId);
  if (!mutex) {
    mutex = new Mutex();
    sessionLocks.set(sessionId, mutex);
  }
  return mutex.runExclusive(fn);
}

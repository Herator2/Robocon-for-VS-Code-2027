import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export interface LockOptions {
  /** Give up after this long. Default 30 minutes. */
  waitMs?: number;
  pollMs?: number;
  /** Where lock files live. Default the OS temp folder, which every worktree on this computer shares. */
  dir?: string;
  /** Called once, if the lock is taken when first tried. */
  onWait?(): void;
}

/** A lock file younger than this with no readable owner is still being written. */
const UNREADABLE_GRACE_MS = 10_000;

/** Names of the locks this process holds now. */
const held = new Set<string>();
export const holds = (name: string) => held.has(name);

/** The lock file for `name`, e.g. a robot's address. */
export const lockFile = (name: string, dir = tmpdir()) => path.join(dir, `robocon-${name.replace(/[^\w.-]/g, "_")}.lock`);

/** Create `file` only if it doesn't exist. False if it does. */
function create(file: string, content: string): boolean {
  try {
    writeFileSync(file, content, { flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
}

const read = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

/**
 * Run `fn` holding an exclusive lock on `name`, waiting in turn behind other processes.
 * Locks left by processes that have died are taken over.
 */
export async function withLock<T>(name: string, fn: () => Promise<T>, options: LockOptions = {}): Promise<T> {
  const { waitMs = 30 * 60_000, pollMs = 250, onWait } = options;
  const file = lockFile(name, options.dir);
  const content = JSON.stringify({ pid: process.pid, token: randomUUID(), since: new Date().toISOString() });
  const deadline = Date.now() + waitMs;
  let waited = false;
  while (!create(file, content)) {
    if (removeIfStale(file)) continue;
    if (Date.now() > deadline) throw new Error(`${name} is still in use by another run (lock ${file})`);
    if (!waited) onWait?.();
    waited = true;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  held.add(name);
  try {
    return await fn();
  } finally {
    held.delete(name);
    // Only remove our own lock: never one another process took over.
    if (read(file) === content) rmSync(file, { force: true });
  }
}

/**
 * Remove `file` if its owner has died. Two waiters may both see it stale, so the removal happens under a
 * second lock and re-checks first: otherwise the slower one could remove the lock the faster one just took.
 */
function removeIfStale(file: string): boolean {
  if (!isStale(file)) return false;
  const guard = `${file}.cleanup`;
  if (!create(guard, String(process.pid))) {
    // Someone else is cleaning up; a guard left by a crash is cleared after a while.
    if (isStale(guard)) rmSync(guard, { force: true });
    return false;
  }
  try {
    if (isStale(file)) rmSync(file, { force: true });
  } finally {
    rmSync(guard, { force: true });
  }
  return true;
}

function isStale(file: string): boolean {
  const text = read(file);
  if (text === undefined) return false; // gone: just try again
  let pid: unknown;
  try {
    pid = JSON.parse(text) as unknown;
    if (pid && typeof pid === "object") pid = (pid as { pid?: unknown }).pid;
  } catch {
    pid = undefined;
  }
  if (!Number.isInteger(pid) || (pid as number) <= 0) {
    // Half written, or not ours to understand: stale only once it has sat there a while.
    try {
      return Date.now() - statSync(file).mtimeMs > UNREADABLE_GRACE_MS;
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid as number, 0);
    return false;
  } catch (err) {
    // EPERM: alive, but someone else's.
    return (err as NodeJS.ErrnoException).code === "ESRCH";
  }
}

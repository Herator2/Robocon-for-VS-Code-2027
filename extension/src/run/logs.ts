import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Written to the log websocket when the robot returns to `ready`. */
export const CLEAR_SCREEN = "\x1b[2J";

/** Save one run's log under `<workspace>/.robocon/logs/` and return the file path. */
export function saveRunLog(workspace: string, text: string, startedAt: Date): string {
  const dir = path.join(workspace, ".robocon", "logs");
  mkdirSync(dir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}.log`);
  writeFileSync(file, text);
  return file;
}

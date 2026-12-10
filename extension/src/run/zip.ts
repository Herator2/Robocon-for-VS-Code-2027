import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";

// Never uploaded: tooling folders, and `blocks.json` (Blockly is out of scope and must never be touched).
const SKIP = new Set([".git", ".robocon", ".vscode", "node_modules", "__pycache__", ".venv", "venv", "blocks.json"]);

/** Zip a workspace folder with `main.py` at the root, as `/upload/file` expects. */
export function zipWorkspace(root: string): Uint8Array {
  if (!existsSync(path.join(root, "main.py"))) throw new Error(`No main.py in ${root}`);
  const files: Record<string, Uint8Array> = {};
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), `${name}/`);
      else if (entry.isFile()) files[name] = readFileSync(path.join(dir, entry.name));
    }
  };
  walk(root, "");
  return zipSync(files);
}

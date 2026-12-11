import { cpSync, rmSync } from "node:fs";
import { build } from "esbuild";

const common = { bundle: true, platform: "node", format: "cjs", target: "node20", minify: true };

await build({ ...common, entryPoints: ["src/extension.ts"], outfile: "out/extension.js", external: ["vscode"] });

// The `robocon` command line runs a private fake core, which runs code with the fake `robocon` library.
// Bundled, the fake core looks for that library in `stub/` next to `out/`.
await build({ ...common, entryPoints: ["src/cli.ts"], outfile: "out/cli.js" });
rmSync("stub", { recursive: true, force: true });
cpSync("../fake-core/stub", "stub", { recursive: true, filter: (src) => !/__pycache__|\.pyc$/.test(src) });

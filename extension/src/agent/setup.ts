import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** How the shim starts the command line: VS Code's own Node (its Electron binary) and the bundled cli.js. */
export interface CliLocation {
  node: string;
  cli: string;
}

const START = "<!-- robocon:start -->";
const END = "<!-- robocon:end -->";

export const AGENTS_SECTION = `${START}
## Robot code (Robocon)

This folder is code for a RoboCon robot (a Gen 2 BrainBox running the \`robocon\` library). The robot runs \`main.py\`.

Run and measure it with \`.robocon/bin/robocon\` (on Windows \`.robocon\\bin\\robocon.cmd\`), from this folder. By default it uses a private fake robot on this computer, so nothing else needs to be running and several agents can work at once.

- \`robocon run --json\`: runs \`main.py\` (\`--entry other.py\` for another file) until it ends or \`--timeout\` (default 30s), and prints the result: \`outcome\` (\`ok\`, \`traceback\`, \`timeout\`, \`error\`), the traceback's file and line in this folder, the \`@@plot\` series, call counts and timings, and paths to the log and the actuator trace. Exit code 0 ok, 1 the code failed, 2 the tool or robot failed. \`--mode comp\` runs as in a match, which ends after 180 s.
- \`robocon compare --base HEAD --json\`: runs the committed code and the working tree alternately (\`--runs 5\`) with the same sensor readings and seed, and reports \`behaviour.same\` (whether the actuator trace changed: every motor, servo, pin and power call in order, with its arguments) and \`speed\` (wall time, CPU time, peak memory, loop rate: median, min and max). \`--profile\` adds the top functions by time. Exit code 1 means behaviour changed. Reports are kept in \`.robocon/runs/\`.

How the fake robot differs from a real one:
- Sensors read from \`.robocon/scenarios/default.json\` (or \`--scenario file.json\`): ultrasound, digital and analog pins, encoders and the markers the camera sees, each as \`[[seconds, value], ...]\` steps. Without one, ultrasound reads 1 m and the camera sees nothing.
- \`time.sleep\` is virtual: a 180 s comp run takes about a second. Each call that drives the robot moves the clock on by 1 ms; sensor reads don't (except in a loop that only reads), so caching a reading doesn't change the trace. Code that starts threads runs in real time.
- \`random\` is seeded (\`--seed\`), so runs repeat exactly.
- Laptop timings are not robot timings, and the fake does no image processing. To confirm a speed-up on the robot, use \`--target robot.local\` once it is reachable; runs on the robot take turns, and the robot is stopped afterwards.

Print \`@@tick\` on its own line once per main loop to measure loop rate, and \`@@plot <name> <number>\` to record a value.

### Making code faster
1. \`robocon run --json\`: check the code works before changing it.
2. Make one change.
3. \`robocon compare --base HEAD --json\`.
4. Keep the change only if \`behaviour.same\` is true and a speed metric improved with \`significant: true\`. Never commit a change that alters the actuator trace unless you were asked to change what the robot does.
5. Report the trace diff (if any) and the speed table from \`.robocon/runs/<id>/compare.md\`.
${END}
`;

export const SAMPLE_SCENARIO = {
  gpio: {
    "0": { ultrasound: [[0, 1.5], [3, 0.4], [6, 1.5]] },
    "1": { digital: [[0, false], [10, true]] },
    "2": { encoder: [[0, 0], [5, 1200]] },
  },
  markers: [
    [0, []],
    [2, [{ id: 0, dist: 1.2, bearing: -15 }]],
    [4, [{ id: 0, dist: 0.5, bearing: 0 }, { id: 100, dist: 2.5, bearing: 30 }]],
  ],
};

const shimPaths = (root: string) => ({ sh: path.join(root, ".robocon", "bin", "robocon"), cmd: path.join(root, ".robocon", "bin", "robocon.cmd") });

function shims({ node, cli }: CliLocation): { sh: string; cmd: string } {
  const note = "Written by the Robocon extension: runs its command line with VS Code's own Node. Rewritten when the extension updates.";
  const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
  return {
    sh: `#!/bin/sh\n# ${note}\nELECTRON_RUN_AS_NODE=1 exec ${quote(node)} ${quote(cli)} "$@"\n`,
    // setlocal keeps ELECTRON_RUN_AS_NODE out of the caller's shell, where it would break `code`.
    cmd: `@echo off\r\nrem ${note}\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${node}" "${cli}" %*\r\n`,
  };
}

function writeShims(root: string, cli: CliLocation): void {
  const { sh, cmd } = shimPaths(root);
  const content = shims(cli);
  mkdirSync(path.dirname(sh), { recursive: true });
  writeFileSync(sh, content.sh);
  chmodSync(sh, 0o755);
  writeFileSync(cmd, content.cmd);
  // The shims hold this computer's paths, so they never belong in git.
  writeFileSync(path.join(path.dirname(sh), ".gitignore"), "*\n");
}

/** Put the Robocon section in AGENTS.md, replacing an earlier one and keeping everything else. */
function writeAgentsSection(file: string): void {
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const start = current.indexOf(START);
  const end = current.indexOf(END);
  const next =
    start >= 0 && end > start
      ? current.slice(0, start) + AGENTS_SECTION.trimEnd() + current.slice(end + END.length)
      : `${current}${current && !current.endsWith("\n\n") ? (current.endsWith("\n") ? "\n" : "\n\n") : ""}${AGENTS_SECTION}`;
  writeFileSync(file, next);
}

/** Make sure an agent's own instructions file imports AGENTS.md (Claude Code and Gemini CLI both read `@file` imports). */
function importAgents(file: string): void {
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^@AGENTS\.md\s*$/m.test(current)) return;
  writeFileSync(file, `${current}${current && !current.endsWith("\n") ? "\n" : ""}@AGENTS.md\n`);
}

/** Set a robot code folder up for coding agents. Returns the files written, relative to `root`. */
export function setUpForAgents(root: string, cli: CliLocation): string[] {
  writeShims(root, cli);
  writeAgentsSection(path.join(root, "AGENTS.md"));
  importAgents(path.join(root, "CLAUDE.md"));
  importAgents(path.join(root, "GEMINI.md"));
  const written = [".robocon/bin/robocon", ".robocon/bin/robocon.cmd", "AGENTS.md", "CLAUDE.md", "GEMINI.md"];
  const scenario = path.join(root, ".robocon", "scenarios", "default.json");
  if (!existsSync(scenario)) {
    mkdirSync(path.dirname(scenario), { recursive: true });
    writeFileSync(scenario, `${JSON.stringify(SAMPLE_SCENARIO, null, 2)}\n`);
    written.push(".robocon/scenarios/default.json");
  }
  return written;
}

/** Point an existing shim at this copy of the extension, which moves when the extension updates. */
export function refreshShims(root: string, cli: CliLocation): boolean {
  const { sh } = shimPaths(root);
  if (!existsSync(sh) || readFileSync(sh, "utf8") === shims(cli).sh) return false;
  writeShims(root, cli);
  return true;
}

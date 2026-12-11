// The `robocon` command line, for coding agents and scripts: run robot code on a fake robot or a real one,
// read a structured result, and compare a change against a git ref. Bundled into the extension as out/cli.js;
// "Robocon: Set Up for AI Agents" writes a .robocon/bin/robocon shim that runs it with VS Code's own Node.
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { compare, markdown } from "./agent/compare";
import { holds, type LockOptions } from "./agent/lock";
import { exclusive, newRunDir, openTarget, readScenario, runOnce, type RunResult, type Target } from "./agent/run";
import { CLEAR_SCREEN, saveRunLog } from "./run/logs";
import { RunSession } from "./run/session";
import { MODES, ZONES, type Mode, type Zone } from "./shepherd/client";
import { subscribe } from "./shepherd/topic";

const USAGE = `Usage: robocon <command> [options]

Commands:
  run       Upload this folder's code, run it until it ends or times out, and report the result.
  compare   Run the working tree and a git ref alternately, and compare behaviour and speed.
  stop      Stop the robot.            (robot targets)
  logs      Print the robot's current log; --follow keeps streaming.   (robot targets)
  status    Whether the robot answers, its services and hardware report.  (robot targets)

Options:
  --target fake|<host[:port]>  fake (default for run and compare): a private fake robot on this computer.
                               Otherwise a robot's address, e.g. robot.local (default for stop, logs, status).
  --entry <file.py>            Run this file instead of main.py.
  --zone red|yellow|green|blue (default red)    --mode dev|comp (default dev)
  --timeout <30s|2m>           Stop the run after this long (default 30s, 200s for comp).
                               On the fake it also limits the virtual clock.
  --scenario <file.json>       Fake: sensor readings over time (default .robocon/scenarios/default.json if present).
  --seed <n>                   Fake: seed for random and hashing (default 1).
  --realtime                   Fake: real sleeps instead of the virtual clock.
  --profile                    Fake: top functions by cumulative time (cProfile).
  --base <ref>                 compare: the git ref to compare with, e.g. HEAD.
  --runs <n>                   compare: runs of each version (default 5).
  --json                       Print the result as JSON.
  --ws-port, --status-port     A fake core's websocket ports, when --target is one on non-default ports.
  --lock-wait <30m>            Robot targets: how long to wait for other runs to finish.

Exit codes: 0 ok; 1 the code failed (traceback or timeout) or compare found a behaviour change; 2 the tool or robot failed.`;

/** Things to undo if the command is interrupted: a fake's Python process, a robot left running. */
const cleanups = new Set<() => Promise<unknown>>();

class UsageError extends Error {}

function duration(text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  const m = /^(\d+(?:\.\d+)?)(ms|s|m)?$/.exec(text.trim());
  if (!m) throw new UsageError(`not a duration: ${text} (try 30s, 2m or 500ms)`);
  return Number(m[1]) * { ms: 1, s: 1000, m: 60_000 }[(m[2] ?? "s") as "ms" | "s" | "m"];
}

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if (!allowed.includes(value as T)) throw new UsageError(`--${name} must be one of ${allowed.join(", ")}`);
  return value as T;
}

function integer(name: string, value: string | undefined, fallback: number, min = 0): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new UsageError(`--${name} must be a whole number of at least ${min}`);
  return n;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      target: { type: "string" },
      entry: { type: "string" },
      zone: { type: "string" },
      mode: { type: "string" },
      timeout: { type: "string" },
      scenario: { type: "string" },
      seed: { type: "string" },
      realtime: { type: "boolean" },
      profile: { type: "boolean" },
      base: { type: "string" },
      runs: { type: "string" },
      json: { type: "boolean" },
      follow: { type: "boolean" },
      "ws-port": { type: "string" },
      "status-port": { type: "string" },
      "lock-wait": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = positionals[0];
  if (values.help || !command || command === "help") {
    console.log(USAGE);
    return command || values.help ? 0 : 2;
  }
  const root = process.cwd();
  const robotOnly = ["stop", "logs", "status"].includes(command);
  const targetName = values.target ?? (robotOnly ? "robot.local" : "fake");
  if (robotOnly && targetName === "fake") throw new UsageError(`${command} needs a robot: a private fake only lives for one run`);
  const targetOptions = {
    wsPort: values["ws-port"] === undefined ? undefined : integer("ws-port", values["ws-port"], 0, 1),
    statusPort: values["status-port"] === undefined ? undefined : integer("status-port", values["status-port"], 0, 1),
  };
  const lock = { waitMs: duration(values["lock-wait"], 30 * 60_000), onWait: () => console.error(`robocon: waiting for another run on ${targetName} to finish`) };

  switch (command) {
    case "run":
    case "compare": {
      const fake = targetName === "fake";
      const zone = oneOf<Zone>("zone", values.zone, ZONES, "red");
      const mode = oneOf<Mode>("mode", values.mode, MODES, "dev");
      const fast = fake && !values.realtime;
      const defaultScenario = path.join(root, ".robocon", "scenarios", "default.json");
      const scenario = values.scenario ? path.resolve(values.scenario) : fake && existsSync(defaultScenario) ? defaultScenario : undefined;
      if (scenario && !existsSync(scenario)) throw new UsageError(`no scenario file ${scenario}`);
      if (scenario) {
        try {
          readScenario(scenario);
        } catch (err) {
          throw new UsageError((err as Error).message);
        }
      }
      if (values.entry && !existsSync(path.join(root, values.entry))) throw new UsageError(`no ${values.entry} in ${root}`);
      if (!values.entry && !existsSync(path.join(root, "main.py"))) throw new UsageError(`no main.py in ${root}: run robocon from the robot code folder, or pass --entry`);
      const common = {
        entry: values.entry,
        zone,
        mode,
        // A comp run ends itself at 180 s (virtual seconds on the fast fake), so give it room.
        timeoutMs: duration(values.timeout, mode === "comp" ? 200_000 : 30_000),
        scenario,
        seed: fake ? integer("seed", values.seed, 1) : undefined,
        fast,
      };
      if (command === "compare" && !values.base) throw new UsageError("compare needs --base <git ref>, e.g. --base HEAD");
      const target = await openTarget(targetName, targetOptions);
      cleanups.add(() => target.close());
      // Only stop the robot if this process holds it: one still waiting in the queue must leave another agent's run alone.
      if (!fake) cleanups.add(async () => holds(target.name) && new RunSession(target.endpoints).stop());
      try {
        return command === "run"
          ? await runCommand(target, root, { ...common, profile: !!values.profile }, lock, !!values.json)
          : await compareCommand(target, root, { ...common, base: values.base!, runs: integer("runs", values.runs, 5, 1), profile: !!values.profile }, lock, !!values.json);
      } finally {
        cleanups.clear();
        await target.close();
      }
    }
    case "stop": {
      const target = await openTarget(targetName, targetOptions);
      await new RunSession(target.endpoints).stop();
      return 0;
    }
    case "logs":
      return logsCommand(await openTarget(targetName, targetOptions), !!values.follow);
    case "status":
      return statusCommand(await openTarget(targetName, targetOptions), !!values.json);
  }
  throw new UsageError(`unknown command ${command}`);
}

type CommonOptions = Omit<Parameters<typeof runOnce>[1], "root" | "runDir" | "onLog">;

async function runCommand(target: Target, root: string, options: CommonOptions, lock: LockOptions, json: boolean): Promise<number> {
  const startedAt = new Date();
  const runDir = newRunDir(root, "run");
  const { logText, ...result } = await exclusive(
    target,
    () => runOnce(target, { ...options, root, runDir, onLog: json ? undefined : (text) => process.stdout.write(text.replaceAll(CLEAR_SCREEN, "")) }),
    lock,
  );
  // Also where the extension keeps each run's log, so a person sees the run too.
  if (logText) result.log = path.relative(root, saveRunLog(root, logText, startedAt)).split(path.sep).join("/");
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.error(`\n${summary(result)}`);
  return exitCode(result);
}

const exitCode = (r: RunResult) => ({ ok: 0, traceback: 1, timeout: 1, error: 2 })[r.outcome];

function summary(r: RunResult): string {
  const lines = [`robocon: ${r.outcome} on ${r.target} after ${(r.durationMs / 1000).toFixed(1)}s`];
  if (r.error) lines.push(`  error: ${r.error}`);
  if (r.traceback) lines.push(`  ${r.traceback.file}:${r.traceback.line}: ${r.traceback.message}`);
  if (r.stats) lines.push(`  ${r.stats.calls} robocon calls, ${r.stats.cpuSeconds.toFixed(2)}s CPU, ${r.stats.virtualSeconds.toFixed(1)}s on the ${r.stats.clock} clock`);
  for (const [name, p] of Object.entries(r.plots)) lines.push(`  plot ${name}: n=${p.n} min=${p.min} max=${p.max} mean=${p.mean.toFixed(3)} last=${p.last}`);
  lines.push(`  log ${r.log}${r.trace ? `, trace ${r.trace}` : ""}${r.profile ? `, profile ${r.profile}` : ""}`);
  return lines.join("\n");
}

async function compareCommand(
  target: Target,
  root: string,
  options: CommonOptions & { base: string; runs: number },
  lock: LockOptions,
  json: boolean,
): Promise<number> {
  const dir = newRunDir(root, "compare");
  if (!json) console.error(`robocon: comparing the working tree with ${options.base}, ${options.runs} run(s) each on ${target.name}`);
  const result = await compare(target, { ...options, root, dir, lock });
  console.log(json ? JSON.stringify(result, null, 2) : markdown(result));
  return { same: 0, changed: 1, error: 2 }[result.verdict];
}

async function logsCommand(target: Target, follow: boolean): Promise<number> {
  return new Promise((resolve) => {
    let quiet: NodeJS.Timeout | undefined;
    let opened = false;
    const done = (code: number) => {
      clearTimeout(quiet);
      sub.close();
      resolve(code);
    };
    // The robot replays the current run's log on connect; without --follow, stop once it goes quiet.
    const settle = () => {
      if (follow) return;
      clearTimeout(quiet);
      quiet = setTimeout(() => done(0), 500);
    };
    const sub = subscribe(`${target.endpoints.ws}/robot/log`, {
      onOpen: () => ((opened = true), settle()),
      onMessage: (data) => (process.stdout.write(data.toString("utf8").replaceAll(CLEAR_SCREEN, "")), settle()),
      onClose: () => {},
    });
    setTimeout(() => !opened && (console.error(`robocon: cannot reach ${target.name}`), done(2)), 10_000);
  });
}

async function statusCommand(target: Target, json: boolean): Promise<number> {
  const session = new RunSession(target.endpoints);
  const reachable = await session.reachable();
  session.connect();
  // The status summary and the log replay arrive on connect.
  await new Promise((resolve) => setTimeout(resolve, reachable ? 1500 : 0));
  const status = {
    target: target.name,
    reachable,
    connected: session.isConnected,
    offline: session.offline,
    hardware: session.hardware?.fields,
    log: session.recentLog(10),
  };
  session.dispose();
  if (json) console.log(JSON.stringify(status, null, 2));
  else {
    console.log(`${target.name}: ${reachable ? "reachable" : "not reachable"}${status.offline.length ? `, offline: ${status.offline.join(", ")}` : ""}`);
    for (const [key, value] of Object.entries(status.hardware ?? {})) console.log(`  ${key}: ${value}`);
  }
  return reachable ? 0 : 2;
}

async function interrupted(): Promise<never> {
  const pending = [...cleanups].map((fn) => fn().catch(() => {}));
  await Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, 3000))]);
  process.exit(130);
}

if (require.main === module) {
  process.on("SIGINT", () => void interrupted());
  process.on("SIGTERM", () => void interrupted());
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`robocon: ${(err as Error).message}`);
      if (err instanceof UsageError) console.error("Run robocon help for usage.");
      process.exit(2);
    },
  );
}

export { main };

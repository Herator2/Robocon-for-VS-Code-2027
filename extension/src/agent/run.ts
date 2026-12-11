import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startFakeCore, type FakeCore } from "robocon-fake-core";
import { lastTraceback, LogParser, workspaceFile } from "../run/logParse";
import { RunSession } from "../run/session";
import { zipWorkspace } from "../run/zip";
import { endpointsFor, type Endpoints, type Mode, type Zone } from "../shepherd/client";
import { withLock, type LockOptions } from "./lock";

export type Outcome = "ok" | "traceback" | "timeout" | "error";

/** What the stub's `_robocon_sim.py` writes when the code exits. Only the fake has it. */
export interface RunStats {
  calls: number;
  writes: number;
  wallSeconds: number;
  cpuSeconds: number;
  virtualSeconds: number;
  peakMemoryKb: number | null;
  clock: "virtual" | "real";
}

export interface PlotSummary {
  n: number;
  min: number;
  max: number;
  mean: number;
  last: number;
}

export interface RunResult {
  outcome: Outcome;
  target: string;
  entry: string;
  zone: Zone;
  mode: Mode;
  /** From the start command to the end of the run. */
  durationMs: number;
  /** Why the tool or robot failed, for `error`. */
  error?: string;
  /** The last traceback through the student's code, with `file` relative to the workspace. */
  traceback?: { file: string; line: number; message: string };
  /** The HARDWARE REPORT's `Key: value` lines. */
  hardware?: Record<string, string>;
  plots: Record<string, PlotSummary>;
  /** `@@tick` lines printed: one per main loop, if the code prints them. */
  ticks: number;
  /** Fake only. */
  stats?: RunStats;
  /** Paths relative to the workspace. The trace and profile are fake only. */
  trace?: string;
  profile?: string;
  log?: string;
}

/** A robot, or a private fake core that lives as long as this object. */
export interface Target {
  /** `fake`, or the robot's address. */
  name: string;
  endpoints: Endpoints;
  core?: FakeCore;
  close(): Promise<void>;
}

export interface TargetOptions {
  /** Websocket ports, when a robot address points at a fake core that isn't on the brain's ports. */
  wsPort?: number;
  statusPort?: number;
  /** Comp-mode limit of a private fake. */
  compTimeoutMs?: number;
}

/** `fake` starts a private fake core on free ports; anything else is a robot's address (host or host:port). */
export async function openTarget(spec: string, options: TargetOptions = {}): Promise<Target> {
  if (spec !== "fake") {
    return { name: spec, endpoints: endpointsFor(spec, { ws: options.wsPort, status: options.statusPort }), close: async () => {} };
  }
  const core = await startFakeCore({
    httpPort: 0,
    wsPort: 0,
    statusPort: 0,
    ...(options.compTimeoutMs !== undefined && { compTimeoutMs: options.compTimeoutMs }),
  });
  return { name: "fake", endpoints: { http: core.httpUrl, ws: core.wsUrl, status: core.statusUrl }, core, close: () => core.close() };
}

export interface RunOptions {
  /** The workspace: the folder holding main.py. */
  root: string;
  /** Run this file instead of main.py (relative to `root`). */
  entry?: string;
  zone: Zone;
  mode: Mode;
  /** Real time; with `fast` on the fake, the same limit applies to the virtual clock. */
  timeoutMs: number;
  /** Where this run's trace, stats, profile and log go. */
  runDir: string;
  /** Fake only: sensor readings over time, seed, virtual clock, cProfile. */
  scenario?: string;
  seed?: number;
  fast?: boolean;
  profile?: boolean;
  onLog?(text: string): void;
}

/** How long after the program ends to wait for the robot to report it. */
const END_GRACE_MS = 10_000;
/** Printed by the fake when the virtual clock passes the run's timeout. */
export const FAKE_TIME_LIMIT_NOTICE = "[robocon] time limit reached";
/** Printed by the fake core when it can't run Python. */
const FAKE_SPAWN_FAILED = /^failed to start \S+: /m;

/**
 * Hold the robot for `fn`, so concurrent agents take turns. A private fake needs no lock.
 * There is one robot and possibly several agents, each in its own worktree, so the lock lives in the OS temp folder.
 */
export function exclusive<T>(target: Target, fn: () => Promise<T>, options?: LockOptions): Promise<T> {
  return target.core ? fn() : withLock(target.name, fn, options);
}

/**
 * Upload the workspace, start it, wait for it to end or time out, and stop the robot.
 * Robot targets must be held with `exclusive` around this.
 * Never throws for a failed run: the result's outcome says what happened, and `error` why.
 */
export async function runOnce(target: Target, options: RunOptions): Promise<RunResult & { logText: string }> {
  const { root, zone, mode, runDir } = options;
  const entry = options.entry ?? "main.py";
  mkdirSync(runDir, { recursive: true });
  const files = {
    trace: path.join(runDir, "trace.jsonl"),
    stats: path.join(runDir, "stats.json"),
    profile: path.join(runDir, "profile.json"),
    log: path.join(runDir, "log.txt"),
  };
  if (target.core) {
    target.core.robot.instrumentation = {
      traceFile: files.trace,
      statsFile: files.stats,
      scenarioFile: options.scenario,
      seed: options.seed,
      fast: options.fast,
      timeLimitSeconds: options.timeoutMs / 1000,
      profileFile: options.profile ? files.profile : undefined,
    };
  }

  let resolveLog!: (text: string) => void;
  const logSaved = new Promise<string>((resolve) => (resolveLog = resolve));
  const session = new RunSession(target.endpoints, { settleMs: 300, retryMs: 500, saveLog: (text) => resolveLog(text) });
  if (options.onLog) session.on("log", options.onLog);
  const result: RunResult = { outcome: "ok", target: target.name, entry, zone, mode, durationMs: 0, plots: {}, ticks: 0 };
  let startedAt = 0;
  let logText = "";
  try {
    if (options.scenario) readScenario(options.scenario);
    const zip = zipWorkspace(root, options.entry);
    session.connect();
    await session.start(zip, zone, mode);
    startedAt = Date.now();
    try {
      await session.waitForState("post_run", 0, options.timeoutMs);
    } catch {
      result.outcome = "timeout";
      await session.stop();
      await session.waitForState("post_run", 0, END_GRACE_MS);
    }
    result.durationMs = Date.now() - startedAt;
    // The session hands over the whole log once the robot reports the end; if it never does, keep what arrived.
    logText = (await withTimeout(logSaved, END_GRACE_MS)) ?? session.recentLog(Infinity).join("\n");
  } catch (err) {
    result.outcome = "error";
    result.error = (err as Error).message;
    // Before the start, the log the robot replayed is an earlier run's: don't report it as this one's.
    if (startedAt) {
      result.durationMs = Date.now() - startedAt;
      logText = session.recentLog(Infinity).join("\n");
    }
  } finally {
    // Leave a robot stopped, whatever happened. A fake goes away with its target.
    if (!target.core) await session.stop().catch(() => {});
    session.dispose();
  }

  writeFileSync(files.log, logText);
  Object.assign(result, summariseLog(logText, root, options.entry));
  if (result.outcome === "ok" && target.core && FAKE_SPAWN_FAILED.test(logText)) {
    result.outcome = "error";
    result.error = "the fake robot could not start Python: install Python 3 as python3 (python on Windows)";
  }
  if (result.outcome === "ok" && result.traceback) result.outcome = "traceback";
  if (result.outcome === "ok" && logText.split("\n").some((line) => line.trim() === FAKE_TIME_LIMIT_NOTICE)) result.outcome = "timeout";
  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");
  result.log = relative(files.log);
  if (target.core) {
    if (existsSync(files.stats)) result.stats = JSON.parse(readFileSync(files.stats, "utf8")) as RunStats;
    if (existsSync(files.trace)) result.trace = relative(files.trace);
    if (existsSync(files.profile)) result.profile = relative(files.profile);
  }
  return { ...result, logText };
}

/** What a run's log says: the hardware report, plotted series, ticks and the last traceback. */
export function summariseLog(log: string, root: string, entry?: string): Pick<RunResult, "hardware" | "plots" | "ticks" | "traceback"> {
  const parsed = new LogParser().push(log.endsWith("\n") ? log : `${log}\n`);
  const series = new Map<string, number[]>();
  for (const { series: name, value } of parsed.samples) {
    const values = series.get(name) ?? [];
    series.set(name, values);
    values.push(value);
  }
  const plots: Record<string, PlotSummary> = {};
  for (const [name, values] of series) {
    // A loop, not Math.min(...values): a long run can print more values than a call takes arguments.
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const v of values) {
      min = Math.min(min, v);
      max = Math.max(max, v);
      sum += v;
    }
    plots[name] = { n: values.length, min, max, mean: sum / values.length, last: values.at(-1)! };
  }
  const ticks = log.split("\n").filter((line) => line.trim() === "@@tick").length;
  const tb = lastTraceback(log);
  let traceback: RunResult["traceback"];
  if (tb) {
    // The robot ran `entry` as main.py; name the workspace's file.
    const file = workspaceFile(root, tb.file, entry);
    traceback = { file: file ? path.relative(root, file).split(path.sep).join("/") : tb.file, line: tb.line, message: tb.message };
  }
  return { hardware: parsed.hardware?.fields, plots, ticks, traceback };
}

/**
 * Check a scenario file before a run: Python would only warn about a broken one and run without it.
 * Throws with the reason.
 */
export function readScenario(file: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`scenario ${file}: ${(err as Error).message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`scenario ${file}: must be a JSON object like {"gpio": {...}, "markers": [...]}`);
  return value;
}

/** `.robocon/runs/<time>-<random>`: one folder per run or comparison. */
export function newRunDir(root: string, kind: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(root, ".robocon", "runs", `${stamp}-${kind}-${Math.random().toString(36).slice(2, 6)}`);
}

/** `promise`'s value, or undefined if it takes longer than `ms`. */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)));
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

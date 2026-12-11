import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LockOptions } from "./lock";
import { exclusive, runOnce, type RunOptions, type RunResult, type Target } from "./run";

export interface CompareOptions extends Omit<RunOptions, "runDir" | "root"> {
  /** The working tree being tested. */
  root: string;
  /** The git ref to compare against. */
  base: string;
  runs: number;
  /** Where the comparison's runs and report go. */
  dir: string;
  lock?: LockOptions;
}

export interface Spread {
  median: number;
  min: number;
  max: number;
}

export interface MetricComparison {
  metric: string;
  base?: Spread;
  head?: Spread;
  /** (head - base) / base. Negative is less: faster, for times. */
  change?: number;
  /** The medians differ by more than either version's spread. */
  significant: boolean;
}

export interface TraceDiff {
  /** Undefined when there is no trace to compare (a robot target). */
  same?: boolean;
  baseCalls?: number;
  headCalls?: number;
  /** The first call that differs, and up to 10 calls from there in each version. */
  firstDifference?: number;
  base?: string[];
  head?: string[];
}

export interface Comparison {
  base: string;
  target: string;
  runs: number;
  behaviour: TraceDiff & {
    /** Each version's runs gave the same trace every time. False means randomness or real time got in. */
    deterministic: boolean;
    outcomes: { base: string[]; head: string[] };
    /** The first failing run's error or traceback in each version, if any. */
    failures: { base?: string; head?: string };
  };
  speed: MetricComparison[];
  /** Top functions by cumulative time, with --profile. */
  profile?: { base?: unknown; head?: unknown };
  dir: string;
  /** The behaviour changed, or a run failed with an error. */
  verdict: "same" | "changed" | "error";
}

/** Run the working tree and `base` alternately on one target, and compare their actuator traces and timings. */
export async function compare(target: Target, options: CompareOptions): Promise<Comparison> {
  const { root, base, runs, dir } = options;
  mkdirSync(dir, { recursive: true });
  const worktree = checkOut(root, base);
  try {
    const roots = { base: worktree.root, head: root };
    const results: Record<Version, RunResult[]> = { base: [], head: [] };
    const runVersion = (version: Version, runDir: string, profile = false) => runOnce(target, { ...options, root: roots[version], runDir, profile });
    const all = async () => {
      // Alternate, so drift in the machine's speed hits both versions alike.
      for (let i = 0; i < runs; i++) {
        for (const version of ["base", "head"] as const) results[version].push(await runVersion(version, path.join(dir, `${version}-${i + 1}`)));
      }
      if (!options.profile || !target.core) return undefined;
      // Profiling slows code down, so it gets runs of its own.
      const profile: Record<string, unknown> = {};
      for (const version of ["base", "head"] as const) {
        const result = await runVersion(version, path.join(dir, `${version}-profile`), true);
        if (result.profile) profile[version] = JSON.parse(readFileSync(path.resolve(roots[version], result.profile), "utf8"));
      }
      return profile;
    };
    // One lock for the whole comparison, so another agent can't run in between.
    const profile = await exclusive(target, all, options.lock);
    return summarise(target, options, roots, results, profile);
  } finally {
    worktree.remove();
  }
}

/** Check `ref` out into a temporary worktree, and find the workspace's folder in it. */
function checkOut(root: string, ref: string): { root: string; remove(): void } {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  // The workspace's folder within the repository, from git itself: path.relative would go wrong through a symlink.
  let prefix: string;
  try {
    prefix = git("rev-parse", "--show-prefix");
  } catch {
    throw new Error(`${root} is not in a git repository, so there is no base to compare with`);
  }
  const parent = mkdtempSync(path.join(tmpdir(), "robocon-base-"));
  const checkout = path.join(parent, "base");
  try {
    git("worktree", "add", "--detach", "--quiet", checkout, ref);
  } catch (err) {
    rmSync(parent, { recursive: true, force: true });
    throw new Error(`cannot check out ${ref}: ${((err as { stderr?: string }).stderr ?? (err as Error).message).trim()}`);
  }
  const remove = () => {
    process.off("exit", remove);
    try {
      git("worktree", "remove", "--force", checkout);
    } catch {
      /* removed below; `git worktree prune` tidies the record */
    }
    try {
      rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      /* a file held open (antivirus, say): it's in the temp folder, so leave it */
    }
  };
  // Also if the command is interrupted: `exit` handlers run synchronously, as these calls are.
  process.on("exit", remove);
  return { root: path.join(checkout, prefix), remove };
}

/** A trace's actuator calls, as `call(args)`. Times are left out: virtual time moves with every read, which an optimisation may remove. */
export function readCalls(file: string): string[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const { call, args } = JSON.parse(line) as { call: string; args: unknown[] };
      return `${call}(${args.map((a) => JSON.stringify(a)).join(", ")})`;
    });
}

export function diffCalls(base: string[], head: string[]): TraceDiff {
  const length = Math.max(base.length, head.length);
  let first = 0;
  while (first < length && base[first] === head[first]) first++;
  if (first === length) return { same: true, baseCalls: base.length, headCalls: head.length };
  return { same: false, baseCalls: base.length, headCalls: head.length, firstDifference: first, base: base.slice(first, first + 10), head: head.slice(first, first + 10) };
}

export function spread(values: number[]): Spread | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const round = (n: number) => Number(n.toPrecision(4));
  return { median: round(median), min: round(sorted[0]!), max: round(sorted.at(-1)!) };
}

export function compareMetric(metric: string, baseValues: number[], headValues: number[]): MetricComparison {
  const base = spread(baseValues);
  const head = spread(headValues);
  if (!base || !head) return { metric, base, head, significant: false };
  const change = base.median ? Number(((head.median - base.median) / base.median).toFixed(4)) : undefined;
  const noise = Math.max(base.max - base.min, head.max - head.min);
  // With one run there is no spread to measure noise by, so nothing counts.
  const enough = baseValues.length > 1 && headValues.length > 1;
  return { metric, base, head, change, significant: enough && Math.abs(head.median - base.median) > noise };
}

/** Per-run measurements. Wall time is the program's own when the fake measured it, else the robot's run time. */
const METRICS: { name: string; value(r: RunResult): number | undefined }[] = [
  { name: "wallMs", value: (r) => (r.stats ? r.stats.wallSeconds * 1000 : r.durationMs) },
  { name: "cpuMs", value: (r) => r.stats && r.stats.cpuSeconds * 1000 },
  { name: "peakMemoryKb", value: (r) => r.stats?.peakMemoryKb ?? undefined },
  { name: "callsPerSec", value: (r) => r.stats && r.stats.wallSeconds > 0 ? r.stats.calls / r.stats.wallSeconds : undefined },
  {
    name: "ticksPerSec",
    value: (r) => {
      const seconds = r.stats ? r.stats.wallSeconds : r.durationMs / 1000;
      return r.ticks && seconds > 0 ? r.ticks / seconds : undefined;
    },
  },
];

type Version = "base" | "head";

function summarise(
  target: Target,
  options: CompareOptions,
  roots: Record<Version, string>,
  results: Record<Version, RunResult[]>,
  profile: Record<string, unknown> | undefined,
): Comparison {
  // Each run's paths are relative to the root it ran from, though every run's files are under `dir`.
  const calls = (version: Version, i: number) => {
    const r = results[version][i];
    return r?.trace ? readCalls(path.resolve(roots[version], r.trace)) : undefined;
  };
  const failure = (rs: RunResult[]) => {
    const r = rs.find((x) => x.outcome !== "ok");
    if (!r) return undefined;
    return r.error ?? (r.traceback ? `${r.traceback.file}:${r.traceback.line}: ${r.traceback.message}` : r.outcome);
  };
  const outcomes = { base: results.base.map((r) => r.outcome), head: results.head.map((r) => r.outcome) };
  const firstBase = calls("base", 0);
  const firstHead = calls("head", 0);
  const diff: TraceDiff = firstBase && firstHead ? diffCalls(firstBase, firstHead) : {};
  const deterministic = (["base", "head"] as const).every((v) =>
    results[v].every((_, i) => JSON.stringify(calls(v, i)) === JSON.stringify(calls(v, 0))),
  );
  // Every run of both versions must end the same way: a crash in some head runs is a change too.
  const outcomesMatch = [...outcomes.base, ...outcomes.head].every((o) => o === outcomes.base[0]);
  const errored = [...results.base, ...results.head].some((r) => r.outcome === "error");
  const comparison: Comparison = {
    base: options.base,
    target: target.name,
    runs: options.runs,
    behaviour: { ...diff, deterministic, outcomes, failures: { base: failure(results.base), head: failure(results.head) } },
    speed: METRICS.map(({ name, value }) => {
      const values = (rs: RunResult[]) => rs.filter((r) => r.outcome !== "error").map(value).filter((v): v is number => v !== undefined);
      return compareMetric(name, values(results.base), values(results.head));
    }).filter((m) => m.base || m.head),
    ...(profile && { profile }),
    dir: path.relative(options.root, options.dir).split(path.sep).join("/"),
    verdict: errored ? "error" : diff.same === false || !outcomesMatch ? "changed" : "same",
  };
  writeFileSync(path.join(options.dir, "compare.json"), JSON.stringify(comparison, null, 2));
  writeFileSync(path.join(options.dir, "compare.md"), markdown(comparison));
  return comparison;
}

const number = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));
const cell = (s?: Spread) => (s ? `${number(s.median)} (${number(s.min)}–${number(s.max)})` : "–");

/** The comparison as a Markdown report, for people and for agents to paste. */
export function markdown(c: Comparison): string {
  const b = c.behaviour;
  const lines = [`# robocon compare: working tree vs ${c.base}`, "", `Target: ${c.target}, ${c.runs} run(s) each. Verdict: **${c.verdict}**.`, ""];
  lines.push("## Behaviour", "");
  if (b.same === undefined) lines.push("No actuator trace on this target, so behaviour is not compared.");
  else if (b.same) lines.push(`Actuator trace unchanged (${b.baseCalls} calls).`);
  else {
    lines.push(`Actuator trace differs from call ${b.firstDifference! + 1} (base ${b.baseCalls} calls, working tree ${b.headCalls}):`, "", "```diff");
    for (const line of b.base ?? []) lines.push(`- ${line}`);
    for (const line of b.head ?? []) lines.push(`+ ${line}`);
    lines.push("```");
  }
  lines.push("", `Outcomes: base ${b.outcomes.base.join(", ")}; working tree ${b.outcomes.head.join(", ")}.`);
  if (b.failures.base) lines.push(`Base failed: ${b.failures.base}`);
  if (b.failures.head) lines.push(`Working tree failed: ${b.failures.head}`);
  if (!b.deterministic) lines.push("", "Warning: runs of the same version gave different traces (randomness or real time), so the comparison is unreliable.");
  lines.push("", "## Speed", "", "Median (min–max) over the runs. A change counts only when it is bigger than the spread.", "");
  lines.push("| metric | base | working tree | change | significant |", "|---|---|---|---|---|");
  for (const m of c.speed) {
    const change = m.change === undefined ? "–" : `${m.change > 0 ? "+" : ""}${(m.change * 100).toFixed(1)}%`;
    lines.push(`| ${m.metric} | ${cell(m.base)} | ${cell(m.head)} | ${change} | ${m.significant ? "yes" : "no"} |`);
  }
  return `${lines.join("\n")}\n`;
}

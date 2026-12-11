import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeCore } from "robocon-fake-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compare, compareMetric, diffCalls } from "./compare";
import { lockFile, withLock } from "./lock";
import { exclusive, newRunDir, openTarget, runOnce, type RunOptions, type Target } from "./run";
import { AGENTS_SECTION, refreshShims, setUpForAgents } from "./setup";

const LOOP = [
  "import time",
  "from robocon.brain import IO",
  "I = IO()",
  "for i in range(5):",
  "    I.motors[0] = i * 10",
  "    print('@@tick')",
  "    print(f'@@plot speed {i}')",
  "    time.sleep(1)",
].join("\n");

function workspace(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "robocon-agent-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, name), text);
  return root;
}

const options = (root: string, extra: Partial<RunOptions> = {}): RunOptions => ({
  root,
  zone: "red",
  mode: "dev",
  timeoutMs: 10_000,
  runDir: newRunDir(root, "test"),
  seed: 1,
  fast: true,
  ...extra,
});

let fake: Target;
beforeAll(async () => {
  fake = await openTarget("fake", { compTimeoutMs: 180_000 });
});
afterAll(() => fake.close());

describe("robocon run", () => {
  it("reports a finished run: plots, ticks, hardware, stats and trace", async () => {
    const root = workspace({ "main.py": LOOP });
    const result = await runOnce(fake, options(root));
    expect(result).toMatchObject({ outcome: "ok", target: "fake", entry: "main.py", ticks: 5 });
    expect(result.plots.speed).toEqual({ n: 5, min: 0, max: 4, mean: 2, last: 4 });
    expect(result.hardware?.Battery).toBe("12.1V");
    // Five one-second sleeps take no real time on the virtual clock.
    expect(result.stats).toMatchObject({ clock: "virtual", writes: 6 });
    expect(result.stats!.virtualSeconds).toBeGreaterThanOrEqual(5);
    const trace = readFileSync(path.join(root, result.trace!), "utf8").trim().split("\n");
    expect(trace).toHaveLength(6);
    expect(readFileSync(path.join(root, result.log!), "utf8")).toContain("@@tick");
  });

  it("maps a traceback to the workspace file that was run", async () => {
    const root = workspace({ "main.py": "print('main')\n", "demo.py": "def f():\n    return 1 / 0\nf()\n" });
    const result = await runOnce(fake, options(root, { entry: "demo.py" }));
    expect(result.outcome).toBe("traceback");
    expect(result.traceback).toEqual({ file: "demo.py", line: 2, message: "ZeroDivisionError: division by zero" });
  });

  it("times out on the virtual clock, without waiting in real time", async () => {
    const root = workspace({ "main.py": "import time\nwhile True:\n    time.sleep(1)\n" });
    const started = Date.now();
    const result = await runOnce(fake, options(root, { timeoutMs: 60_000 }));
    expect(result.outcome).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("times out in real time, and stops the code", async () => {
    const root = workspace({ "main.py": "import time\nwhile True:\n    time.sleep(0.1)\n" });
    const result = await runOnce(fake, options(root, { fast: false, timeoutMs: 1000 }));
    expect(result.outcome).toBe("timeout");
    expect(fake.core!.robot.state).toBe("post_run");
  });

  it("reports a syntax error as a traceback", async () => {
    const root = workspace({ "main.py": "x = = 1\n" });
    const result = await runOnce(fake, options(root));
    expect(result.outcome).toBe("traceback");
    expect(result.traceback).toMatchObject({ file: "main.py", line: 1, message: expect.stringContaining("SyntaxError") as unknown });
  });

  it("keeps the stats of a run stopped at its real-time timeout", async () => {
    const root = workspace({ "main.py": "import time\nwhile True:\n    time.sleep(0.1)\n" });
    const result = await runOnce(fake, options(root, { fast: false, timeoutMs: 1000 }));
    expect(result.outcome).toBe("timeout");
    if (process.platform !== "win32") expect(result.stats).toMatchObject({ clock: "real" });
  });

  it("reports a broken scenario and a missing Python as errors", async () => {
    const root = workspace({ "main.py": "print(1)\n", "bad.json": "{nope" });
    expect(await runOnce(fake, options(root, { scenario: path.join(root, "bad.json") }))).toMatchObject({ outcome: "error", error: expect.stringContaining("scenario") as unknown });
    const core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0, python: "no-such-python" });
    try {
      const noPython: Target = { name: "fake", endpoints: { http: core.httpUrl, ws: core.wsUrl, status: core.statusUrl }, core, close: () => core.close() };
      expect(await runOnce(noPython, options(root))).toMatchObject({ outcome: "error", error: expect.stringContaining("Python") as unknown });
    } finally {
      await core.close();
    }
  });

  it("reports a run that can't start as an error", async () => {
    const root = workspace({ "main.py": "print(1)\n" });
    const result = await runOnce(fake, options(root, { entry: "missing.py" }));
    expect(result.outcome).toBe("error");
    expect(result.error).toContain("missing.py");
  });

  it("runs two private fakes at once, as two worktrees would", async () => {
    const other = await openTarget("fake");
    try {
      expect(other.endpoints.ws).not.toBe(fake.endpoints.ws);
      const [a, b] = await Promise.all([
        runOnce(fake, options(workspace({ "main.py": "print('a')\n" }))),
        runOnce(other, options(workspace({ "main.py": "print('b')\n" }))),
      ]);
      expect([a.outcome, b.outcome]).toEqual(["ok", "ok"]);
    } finally {
      await other.close();
    }
  });
});

describe("the robot lock", () => {
  it("serialises runs against one robot", async () => {
    // A fake core reached by address, as a real robot would be.
    const core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0 });
    const port = (url: string) => Number(new URL(url).port);
    const robot = await openTarget(new URL(core.httpUrl).host, { wsPort: port(core.wsUrl), statusPort: port(core.statusUrl) });
    const dir = mkdtempSync(path.join(tmpdir(), "robocon-lock-"));
    const spans: [number, number][] = [];
    const timed = (root: string) =>
      exclusive(
        robot,
        async () => {
          const start = Date.now();
          const result = await runOnce(robot, options(root, { fast: false }));
          spans.push([start, Date.now()]);
          return result;
        },
        { dir },
      );
    try {
      const program = "import time\ntime.sleep(0.5)\n";
      const results = await Promise.all([timed(workspace({ "main.py": program })), timed(workspace({ "main.py": program }))]);
      expect(results.map((r) => r.outcome)).toEqual(["ok", "ok"]);
      spans.sort((a, b) => a[0] - b[0]);
      expect(spans[1]![0]).toBeGreaterThanOrEqual(spans[0]![1]);
      expect(existsSync(lockFile(robot.name, dir))).toBe(false);
    } finally {
      await core.close();
    }
  });

  it("takes over a lock left by a process that died", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "robocon-lock-"));
    writeFileSync(lockFile("robot.local", dir), JSON.stringify({ pid: 2 ** 22 + 12345, since: "" }));
    expect(await withLock("robot.local", async () => "ran", { dir, waitMs: 1000 })).toBe("ran");
  });

  it("never removes a lock another process holds", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "robocon-lock-"));
    const file = lockFile("robot.local", dir);
    await withLock(
      "robot.local",
      async () => {
        // Another process takes over while this one runs (as after a wrongly judged stale lock).
        writeFileSync(file, JSON.stringify({ pid: process.pid, token: "theirs" }));
      },
      { dir },
    );
    expect(readFileSync(file, "utf8")).toContain("theirs");
  });

  it("gives up after waiting", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "robocon-lock-"));
    writeFileSync(lockFile("robot.local", dir), JSON.stringify({ pid: process.pid, since: "" }));
    await expect(withLock("robot.local", async () => "ran", { dir, waitMs: 300 })).rejects.toThrow("still in use");
  });
});

describe("robocon compare", () => {
  const git = (root: string, ...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  /** A repository whose robot code is in a subfolder, committed as `program`. */
  function repo(program: string): string {
    const top = mkdtempSync(path.join(tmpdir(), "robocon-repo-"));
    const root = path.join(top, "robot");
    mkdirSync(root);
    writeFileSync(path.join(root, "main.py"), program);
    git(top, "init", "-q");
    git(top, "add", ".");
    git(top, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
    return root;
  }
  const compareWith = (root: string) => compare(fake, { ...options(root), base: "HEAD", runs: 2, dir: newRunDir(root, "compare") });

  it("finds no behaviour change in a refactor", async () => {
    const root = repo(LOOP);
    writeFileSync(path.join(root, "main.py"), LOOP.replace("I.motors[0] = i * 10", "power = i * 10\n    I.motors[0] = power"));
    const result = await compareWith(root);
    expect(result.verdict).toBe("same");
    expect(result.behaviour).toMatchObject({ same: true, baseCalls: 6, headCalls: 6, deterministic: true });
    expect(result.speed.map((m) => m.metric)).toEqual(["wallMs", "cpuMs", "peakMemoryKb", "callsPerSec", "ticksPerSec"]);
    expect(readFileSync(path.join(root, result.dir, "compare.md"), "utf8")).toContain("Actuator trace unchanged");
    expect(git(root, "worktree", "list").trim().split("\n")).toHaveLength(1);
  });

  it("reports a behaviour change", async () => {
    const root = repo(LOOP);
    writeFileSync(path.join(root, "main.py"), LOOP.replace("i * 10", "i * 20"));
    const result = await compareWith(root);
    expect(result.verdict).toBe("changed");
    expect(result.behaviour).toMatchObject({ same: false, firstDifference: 2, base: expect.arrayContaining(["motors[0](10)"]) as unknown });
  });

  it("finds the base through a symlinked path", async () => {
    const root = repo(LOOP);
    writeFileSync(path.join(root, "main.py"), LOOP.replace("i * 10", "i * 20"));
    const link = path.join(mkdtempSync(path.join(tmpdir(), "robocon-link-")), "repo");
    symlinkSync(path.dirname(root), link, "dir");
    const linkedRoot = path.join(link, "robot");
    const result = await compare(fake, { ...options(linkedRoot), base: "HEAD", runs: 1, dir: newRunDir(linkedRoot, "compare") });
    expect(result.verdict).toBe("changed");
  });

  it("refuses a ref that doesn't exist", async () => {
    const root = repo(LOOP);
    await expect(compare(fake, { ...options(root), base: "no-such-ref", runs: 1, dir: newRunDir(root, "compare") })).rejects.toThrow("cannot check out");
  });

  it("only counts a speed change bigger than the spread", () => {
    expect(compareMetric("wallMs", [100, 110, 105], [50, 52, 51])).toMatchObject({ significant: true, change: -0.5143 });
    expect(compareMetric("wallMs", [100, 140, 120], [110, 125, 115])).toMatchObject({ significant: false });
    expect(compareMetric("wallMs", [100], [50])).toMatchObject({ significant: false });
    expect(diffCalls(["a", "b"], ["a", "b"])).toEqual({ same: true, baseCalls: 2, headCalls: 2 });
    expect(diffCalls(["a", "b"], ["a"])).toMatchObject({ same: false, firstDifference: 1, base: ["b"], head: [] });
  });
});

describe("setting a folder up for agents", () => {
  const cli = { node: "/opt/VS Code/code", cli: "/ext/robocon-1/out/cli.js" };

  it("writes the shims, AGENTS.md with imports for Claude and Gemini, and a scenario", () => {
    const root = workspace({ "main.py": "", "CLAUDE.md": "# Team notes\n" });
    expect(setUpForAgents(root, cli)).toContain(".robocon/scenarios/default.json");
    const sh = path.join(root, ".robocon", "bin", "robocon");
    expect(readFileSync(sh, "utf8")).toContain(`ELECTRON_RUN_AS_NODE=1 exec '/opt/VS Code/code' '/ext/robocon-1/out/cli.js' "$@"`);
    if (process.platform !== "win32") expect(statSync(sh).mode & 0o111).toBeTruthy();
    expect(readFileSync(path.join(root, ".robocon", "bin", "robocon.cmd"), "utf8")).toContain('"/opt/VS Code/code" "/ext/robocon-1/out/cli.js" %*');
    expect(readFileSync(path.join(root, "AGENTS.md"), "utf8")).toBe(AGENTS_SECTION);
    expect(readFileSync(path.join(root, "CLAUDE.md"), "utf8")).toBe("# Team notes\n@AGENTS.md\n");
    expect(readFileSync(path.join(root, "GEMINI.md"), "utf8")).toBe("@AGENTS.md\n");
    expect(JSON.parse(readFileSync(path.join(root, ".robocon", "scenarios", "default.json"), "utf8"))).toHaveProperty("gpio");
  });

  it("keeps the rest of AGENTS.md and replaces its own section when run again", () => {
    const root = workspace({ "AGENTS.md": "# Our rules\nBe nice.\n" });
    setUpForAgents(root, cli);
    setUpForAgents(root, cli);
    const agents = readFileSync(path.join(root, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Our rules\nBe nice.\n\n<!-- robocon:start -->")).toBe(true);
    expect(agents.split("<!-- robocon:start -->")).toHaveLength(2);
    expect(readFileSync(path.join(root, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  });

  it("points an existing shim at the updated extension, and leaves folders without one alone", () => {
    const root = workspace({});
    expect(refreshShims(root, cli)).toBe(false);
    setUpForAgents(root, cli);
    expect(refreshShims(root, cli)).toBe(false);
    expect(refreshShims(root, { ...cli, cli: "/ext/robocon-2/out/cli.js" })).toBe(true);
    expect(readFileSync(path.join(root, ".robocon", "bin", "robocon"), "utf8")).toContain("robocon-2");
  });
});

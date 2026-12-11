import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const STUB_DIR = path.join(__dirname, "..", "stub");
const EXAMPLES = path.join(__dirname, "..", "..", "test", "stubs", "docs_examples.py");
const python = process.platform === "win32" ? "python" : "python3";

/** Run Python with the fake robocon library, as the fake core does. */
function run(args: string[], env: Record<string, string> = {}) {
  const res = spawnSync(python, args, { env: { ...process.env, PYTHONPATH: STUB_DIR, ROBOCON_ZONE: "blue", ROBOCON_MODE: "comp", ...env }, encoding: "utf8" });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

describe("fake robocon library", () => {
  it("runs every example from the docs", () => {
    const { code, out, err } = run([EXAMPLES]);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out).toContain("[robocon] motors[0] = 60");
    expect(out).toContain("docs examples done");
  });

  it("gives the run's zone and mode as the real enums", () => {
    const { out } = run(["-c", "import robocon; print(robocon.zone, robocon.zone == robocon.TEAM.T3, robocon.mode is robocon.MODE.COMP)"]);
    expect(out.trim()).toBe("TEAM.BLUE True True");
  });

  it("raises the same errors as the robot", () => {
    const script = [
      "from robocon.brain import IO",
      "I = IO()",
      "for attempt in (lambda: I.motors.__setitem__(2, 50), lambda: I.servos.__setitem__(0, 50), IO):",
      "    try:",
      "        attempt()",
      "    except Exception as e:",
      "        print(type(e).__name__)",
    ].join("\n");
    expect(run(["-c", script]).out.split("\n").filter((l) => !l.startsWith("[robocon]"))).toEqual(["IndexError", "OSError", "RuntimeError", ""]);
  });

  it("reaches robocon.brain after only import robocon, like the robot", () => {
    expect(run(["-c", "import robocon; print(robocon.brain.IO.__name__)"]).out.trim()).toBe("IO");
  });
});

describe("measuring the fake robot", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "robocon-sim-"));
  const scenario = path.join(dir, "scenario.json");
  writeFileSync(
    scenario,
    JSON.stringify({
      gpio: { "0": { ultrasound: [[0, 1.0], [2, 0.3]] }, "1": { encoder: [[0, 0], [1, 100]] } },
      markers: [[0, []], [3, [{ id: 5, dist: 0.8, bearing: 12 }]]],
    }),
  );
  // Drives on until the scenario's wall appears, using every kind of reading, and some randomness.
  const program = [
    "import random, time",
    "from robocon.brain import IO, INPUT_ULTRASOUND, INPUT_QUADRATURE",
    "from robocon.vision import Camera",
    "I = IO(); C = Camera()",
    "I.gpio[0].mode = INPUT_ULTRASOUND",
    "I.gpio[1].mode = INPUT_QUADRATURE",
    "while True:",
    "    I.motors[0] = 50 if I.gpio[0].ultrasound_read() > 0.5 else -50",
    "    I.motors[1] = random.randint(0, 100)",
    "    seen = C.capture()",
    "    if seen: print('saw', seen[0].info.id, seen[0].dist, seen[0].bearing.y, I.gpio[1].qe_value)",
    "    time.sleep(0.5)",
  ].join("\n");
  const env = (name: string, extra: Record<string, string> = {}) => ({
    ROBOCON_FAST: "1",
    ROBOCON_SEED: "7",
    PYTHONHASHSEED: "7",
    ROBOCON_SCENARIO: scenario,
    ROBOCON_TRACE: path.join(dir, `${name}.jsonl`),
    ROBOCON_STATS: path.join(dir, `${name}.json`),
    ...extra,
  });

  it("gives byte-identical traces for the same scenario and seed", () => {
    run(["-c", program], env("a"));
    run(["-c", program], env("b"));
    const trace = readFileSync(path.join(dir, "a.jsonl"), "utf8");
    expect(trace).toBe(readFileSync(path.join(dir, "b.jsonl"), "utf8"));
    const calls = trace.trim().split("\n").map((l) => JSON.parse(l) as { t: number; call: string; args: unknown[] });
    expect(calls[0]).toMatchObject({ call: "IO" });
    // The scenario's wall appears at 2 s.
    expect(calls.find((c) => c.call === "motors[0]" && c.args[0] === -50)!.t).toBeGreaterThanOrEqual(2);
  });

  it("ends a 180 s comp run on the virtual clock in well under 5 s, and reports its stats", () => {
    const started = Date.now();
    const { out } = run(["-c", program], env("comp"));
    expect(Date.now() - started).toBeLessThan(5000);
    expect(out).toContain("[robocon] comp time limit reached");
    expect(out).toContain("saw 5 0.8 12.0 100");
    const stats = JSON.parse(readFileSync(path.join(dir, "comp.json"), "utf8")) as Record<string, unknown>;
    expect(stats).toMatchObject({ virtualSeconds: 180, clock: "virtual" });
    expect(stats.calls).toBeGreaterThan(1000);
  });

  it("cuts a dev run off at its time limit", () => {
    const { out } = run(["-c", program], env("dev", { ROBOCON_MODE: "dev", ROBOCON_TIME_LIMIT: "5" }));
    expect(out).toContain("[robocon] time limit reached");
  });

  it("runs code that starts threads in real time, and says so", () => {
    const threaded = "import threading, time\nt = threading.Thread(target=lambda: None); t.start(); t.join()\nstart = time.monotonic(); time.sleep(0.2)\nprint(round(time.monotonic() - start, 1))";
    const { out } = run(["-c", threaded], env("threads"));
    expect(out).toContain("runs it in real time");
    expect(out.trim().split("\n").at(-1)).toBe("0.2");
    expect(JSON.parse(readFileSync(path.join(dir, "threads.json"), "utf8"))).toMatchObject({ clock: "real" });
  });

  it("leaves the trace alone when code reads a sensor less often", () => {
    const loop = (reads: number) =>
      [
        "import time",
        "from robocon.brain import IO, INPUT_ULTRASOUND",
        "I = IO()",
        "I.gpio[0].mode = INPUT_ULTRASOUND",
        "while True:",
        `    d = [I.gpio[0].ultrasound_read() for _ in range(${reads})][-1]`,
        "    I.motors[0] = 50 if d > 0.5 else -50",
        "    time.sleep(0.05)",
      ].join("\n");
    run(["-c", loop(3)], env("reads3"));
    run(["-c", loop(1)], env("reads1"));
    expect(readFileSync(path.join(dir, "reads1.jsonl"), "utf8")).toBe(readFileSync(path.join(dir, "reads3.jsonl"), "utf8"));
  });

  it("still ends a loop that only reads", () => {
    const busy = "from robocon.brain import IO, INPUT_ULTRASOUND\nI = IO()\nI.gpio[0].mode = INPUT_ULTRASOUND\nwhile I.gpio[0].ultrasound_read() > 0.5:\n    pass\nprint('wall reached')";
    expect(run(["-c", busy], env("busy")).out).toContain("wall reached");
  });

  it("does nothing unless asked", () => {
    expect(run(["-c", "import time, robocon; s = time.monotonic(); time.sleep(0.2); print(time.monotonic() - s >= 0.2)"]).out.trim()).toBe("True");
  });
});

import { spawnSync } from "node:child_process";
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

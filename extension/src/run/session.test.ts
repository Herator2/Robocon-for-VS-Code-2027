import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { startFakeCore, type FakeCore } from "robocon-fake-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { saveRunLog } from "./logs";
import { RunSession } from "./session";
import { zipWorkspace } from "./zip";
import { statusText } from "../ui/statusText";

let core: FakeCore;
let session: RunSession;
let workspace: string;
let saved: Promise<string>;

beforeAll(async () => {
  core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0, compTimeoutMs: 1500 });
});
afterAll(() => core.close());
afterEach(() => session?.dispose());

async function connect(code: string): Promise<void> {
  workspace = mkdtempSync(path.join(tmpdir(), "robocon-ws-"));
  writeFileSync(path.join(workspace, "main.py"), code);
  let resolveSaved!: (file: string) => void;
  saved = new Promise((r) => (resolveSaved = r));
  session = new RunSession(
    { http: core.httpUrl, ws: core.wsUrl, status: core.statusUrl },
    { settleMs: 100, saveLog: (text, at) => resolveSaved(saveRunLog(workspace, text, at)) },
  );
  session.connect();
  await expect.poll(() => session.isConnected).toBe(true);
}

const logOf = (file: string) => readFileSync(file, "utf8");

describe("run session against the fake core", () => {
  it("runs the workspace, then saves the run's log", async () => {
    await connect('print("hello from main")\n');
    expect(await session.reachable()).toBe(true);
    await session.start(zipWorkspace(workspace), "blue", "dev");
    await session.waitForState("post_run");
    const file = await saved;
    expect(file).toContain(path.join(".robocon", "logs"));
    expect(logOf(file)).toContain("HARDWARE REPORT");
    expect(logOf(file)).toContain("hello from main");
    expect(session.recentLog(20)).toContain("hello from main");
  });

  it("runs a chosen file instead of main.py", async () => {
    await connect('print("hello from main")\n');
    writeFileSync(path.join(workspace, "demo.py"), 'print("hello from demo")\n');
    await session.start(zipWorkspace(workspace, "demo.py"), "red", "dev");
    await session.waitForState("post_run");
    const log = logOf(await saved);
    expect(log).toContain("hello from demo");
    expect(log).not.toContain("hello from main");
  });

  it("stops a running program, and restart returns to ready", async () => {
    await connect("import time\nprint('started', flush=True)\ntime.sleep(60)\n");
    const started = new Promise<void>((resolve) => {
      let seen = "";
      session.on("log", (text) => (seen += text).includes("started") && resolve());
    });
    await session.start(zipWorkspace(workspace), "red", "dev");
    await session.waitForState("running");
    expect(session.run?.zone).toBe("red");
    await started;
    await session.stop();
    await session.waitForState("post_run");
    await session.restart();
    await session.waitForState("ready");
    const file = await saved;
    expect(readdirSync(path.dirname(file))).toHaveLength(1);
    expect(logOf(file)).toContain("started");
  });

  it("counts down in comp mode and the robot ends the run at its limit", async () => {
    await connect("import time\ntime.sleep(60)\n");
    await session.start(zipWorkspace(workspace), "green", "comp");
    await session.waitForState("running");
    expect(statusText(session)).toMatch(/running 3:00|running 2:5\d/);
    await session.waitForState("post_run");
    expect(statusText(session)).toBe("$(circuit-board) Robot: post_run");
  });

  it("reports a service going offline, and a dropped connection", async () => {
    await connect("print('x')\n");
    await fetch(`${core.httpUrl}/__fake/service`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service: "shepherd-run", status: "offline" }),
    });
    await expect.poll(() => statusText(session)).toContain("shepherd-run offline");
    await fetch(`${core.httpUrl}/__fake/service`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service: "shepherd-run", status: "online" }),
    });
    await fetch(`${core.httpUrl}/__fake/drop-ws`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await expect.poll(() => session.isConnected, { timeout: 5000 }).toBe(false);
    await expect.poll(() => session.isConnected, { timeout: 5000 }).toBe(true);
    await expect.poll(() => session.offline).toEqual([]);
  });
});

describe("zipWorkspace", () => {
  it("requires main.py and skips tooling and Blockly files", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "robocon-zip-"));
    expect(() => zipWorkspace(dir)).toThrow(/No main.py/);
    writeFileSync(path.join(dir, "main.py"), "x");
    writeFileSync(path.join(dir, "blocks.json"), "{}");
    mkdirSync(path.join(dir, ".robocon/logs"), { recursive: true });
    writeFileSync(path.join(dir, ".robocon/logs/a.log"), "x");
    mkdirSync(path.join(dir, "lib"));
    writeFileSync(path.join(dir, "lib/util.py"), "x");
    const names = Object.keys(unzipSync(zipWorkspace(dir))).sort();
    expect(names).toEqual(["lib/util.py", "main.py"]);
  });

  it("uploads another file as main.py, leaving the workspace's main.py out of it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "robocon-zip-"));
    expect(() => zipWorkspace(dir, "tests/arm_test.py")).toThrow(/No tests\/arm_test.py/);
    writeFileSync(path.join(dir, "main.py"), "real main");
    mkdirSync(path.join(dir, "tests"));
    writeFileSync(path.join(dir, "tests/arm_test.py"), "arm test");
    const files = unzipSync(zipWorkspace(dir, "tests/arm_test.py"));
    expect(new TextDecoder().decode(files["main.py"])).toBe("arm test");
    expect(new TextDecoder().decode(files["tests/arm_test.py"])).toBe("arm test");
    // Works without a main.py at all.
    const bare = mkdtempSync(path.join(tmpdir(), "robocon-zip-"));
    writeFileSync(path.join(bare, "plot.py"), "plot");
    expect(Object.keys(unzipSync(zipWorkspace(bare, "plot.py"))).sort()).toEqual(["main.py", "plot.py"]);
  });
});

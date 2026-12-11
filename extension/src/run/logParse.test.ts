import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeCore, type FakeCore } from "robocon-fake-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CameraFeed } from "./camera";
import { findTracebackRefs, LogParser, parsePlotLine, workspaceFile } from "./logParse";
import { RunSession } from "./session";
import { zipWorkspace } from "./zip";

describe("tracebacks", () => {
  it("finds brain paths and maps them into the workspace", () => {
    const line = '  File "/var/shepherd/usercode/current/lib/arm.py", line 12, in grab';
    const [ref] = findTracebackRefs(line);
    expect(ref).toMatchObject({ file: "lib/arm.py", line: 12 });
    expect(line.slice(ref!.startIndex, ref!.startIndex + ref!.length)).toBe('"/var/shepherd/usercode/current/lib/arm.py", line 12');
    expect(workspaceFile("/work", "lib/arm.py")).toBe("/work/lib/arm.py");
    // Run This File uploads the file as main.py, so main.py in a traceback means that file.
    expect(workspaceFile("/work", "main.py", "examples/plot.py")).toBe("/work/examples/plot.py");
    expect(workspaceFile("/work", "lib/arm.py", "examples/plot.py")).toBe("/work/lib/arm.py");
  });

  it("ignores other paths and refuses to leave the workspace", () => {
    expect(findTracebackRefs('File "/usr/lib/python3/x.py", line 3')).toEqual([]);
    expect(workspaceFile("/work", "../etc/passwd")).toBeUndefined();
  });
});

describe("log parser", () => {
  it("reads the hardware report and plot samples across chunk boundaries", () => {
    const parser = new LogParser();
    const log = "------HARDWARE REPORT------\r\nPatch Version:     p1-3\nBattery Voltage: 10.5v\nRobocon Board:   Yes (v4)\n---------------------------\nBattery low\n@@plot speed 1.5\nhi\n@@plot turn -2\n";
    const results = [...log].map((c) => parser.push(c));
    expect(results.flatMap((r) => r.samples)).toEqual([
      { series: "speed", value: 1.5 },
      { series: "turn", value: -2 },
    ]);
    const hardware = results.find((r) => r.hardware)!.hardware!;
    expect(hardware).toMatchObject({ batteryVolts: 10.5, warnings: ["Battery low"] });
    expect(hardware.fields["Robocon Board"]).toBe("Yes (v4)");
  });

  it("reports no warnings when the hardware looks good, and drops half-read state on clear", () => {
    const parser = new LogParser();
    expect(parser.push("------HARDWARE REPORT------\nBattery Voltage: 11.95v\n------\n\nHardware looks good\n").hardware?.warnings).toEqual([]);
    parser.push("@@plot a ");
    expect(parser.push("\x1b[2J@@plot a 2\n").samples).toEqual([{ series: "a", value: 2 }]);
  });

  it("only accepts well-formed plot lines", () => {
    expect(parsePlotLine("@@plot x 3e2")).toEqual({ series: "x", value: 300 });
    for (const bad of ["@@plot x", "@@plot x abc", "@@plot x 1 2", "say @@plot x 1"]) expect(parsePlotLine(bad)).toBeUndefined();
  });
});

describe("against the fake core", () => {
  let core: FakeCore;
  beforeAll(async () => {
    core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0 });
  });
  afterAll(() => core.close());

  it("surfaces the hardware report and plots of a run, and clears plots on reset", async () => {
    core.robot.batteryVolts = 10.2;
    const root = mkdtempSync(path.join(tmpdir(), "robocon-ws-"));
    writeFileSync(path.join(root, "main.py"), "for i in range(3):\n    print(f'@@plot count {i}', flush=True)\n");
    const session = new RunSession({ http: core.httpUrl, ws: core.wsUrl, status: core.statusUrl }, { settleMs: 50 });
    try {
      session.connect();
      await expect.poll(() => session.isConnected).toBe(true);
      await session.start(zipWorkspace(root), "red", "dev");
      await session.waitForState("postrun");
      expect(session.hardware).toMatchObject({ batteryVolts: 10.2, warnings: ["Battery low"] });
      await expect.poll(() => session.plots.get("count")).toEqual([0, 1, 2]);
      await session.restart();
      await expect.poll(() => session.plots.size).toBe(0);
      expect(session.hardware?.batteryVolts).toBe(10.2);
    } finally {
      session.dispose();
    }
  });

  it("saves snapshots and recordings from the camera", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "robocon-cam-"));
    const camera = new CameraFeed(`${core.wsUrl}/camera`);
    try {
      expect(() => camera.snapshot(root)).toThrow(/No camera frame/);
      camera.start();
      await expect.poll(() => camera.last).toBeDefined();
      const snapshot = camera.snapshot(root);
      expect(readFileSync(snapshot).subarray(0, 2).toString("hex")).toBe("ffd8");
      const dir = camera.startRecording(root);
      await expect.poll(() => readdirSync(dir).length).toBeGreaterThanOrEqual(2);
      expect(camera.stopRecording()).toBeGreaterThanOrEqual(2);
    } finally {
      camera.stop();
    }
  });
});

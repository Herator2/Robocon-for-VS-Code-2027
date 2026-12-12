import { describe, expect, it } from "vitest";
import { parseRequest, sidebarModel, type SidebarInput } from "./model";

const base: SidebarInput = {
  configured: true,
  host: "robot.local",
  ssid: "RoboCon2027-A4F2",
  networkMode: "switch",
  connected: true,
  returnTo: "HomeNet",
  state: "ready",
  offline: [],
  zone: "red",
  mode: "dev",
  returnAfterPush: false,
  saveBeforeRun: false,
  log: [],
};

describe("sidebar model", () => {
  it("shows a connected, ready robot with Run as the only way forward", () => {
    const m = sidebarModel({
      ...base,
      hardware: { fields: { "Battery Voltage": "11.8v", "Robocon Board": "Yes (v4)" }, batteryVolts: 11.8, warnings: [] },
    });
    expect(m.robot).toMatchObject({ name: "RoboCon2027-A4F2", detail: "robot.local · Switch mode", status: "Connected", tone: "ok" });
    expect(m.robot.statusDetail).toBe("Wi-Fi borrowed from HomeNet");
    expect(m.robot.chips.map((c) => c.label)).toEqual(["11.8 V", "Services up", "Board v4"]);
    expect(m.robot).toMatchObject({ canDisconnect: true, canReattach: false, reattachPrimary: false });
    expect(m.run).toMatchObject({ step: 1, live: true, runLabel: "Run", canStop: false, showReturnAfterPush: true });
    expect(m.run.runFileLabel).toBeUndefined();
    expect(sidebarModel({ ...base, activeFile: "examples/plotting.py" }).run.runFileLabel).toBe("Run plotting.py");
  });

  it("counts a competition run down from the limit", () => {
    const startedAt = new Date(1_000);
    const m = sidebarModel({ ...base, state: "running", run: { mode: "comp", startedAt } });
    expect(m.run).toMatchObject({ step: 2, startedAt: 1_000, limitMs: 180_000, runLabel: "Run again", canStop: true });
    expect(m.run.caption).toBe("left of 3:00 · Competition");
  });

  it("makes Reattach the primary action once back on the user's Wi-Fi", () => {
    const m = sidebarModel({ ...base, connected: false, returnTo: undefined, state: "running" });
    expect(m.robot).toMatchObject({ status: "Not attached", statusDetail: "Last seen running", canDisconnect: false, canReattach: true, reattachPrimary: true });
    expect(m.robot.banner).toContain("own Wi-Fi");
    expect(m.run).toMatchObject({ live: false, badge: "Last seen running", runLabel: "Run again", startedAt: undefined });
    expect(m.docsNote).toBe("docs.robocon.uk");
    expect(sidebarModel({ ...base, returnTo: "HomeWiFi", docsFromRobot: true }).docsNote).toBe("The robot's copy, while on its Wi-Fi");
  });

  it("warns about offline services and hardware warnings", () => {
    const m = sidebarModel({ ...base, offline: ["camera"], hardware: { fields: {}, batteryVolts: 10.9, warnings: ["LOW BATTERY"] } });
    expect(m.robot.tone).toBe("warn");
    expect(m.robot.chips).toContainEqual({ label: "camera offline", tone: "warn" });
    expect(m.robot.chips).toContainEqual({ label: "LOW BATTERY", tone: "warn" });
  });

  it("says when the network is the user's to manage", () => {
    const m = sidebarModel({ ...base, ssid: "", connected: false, returnTo: undefined, state: undefined });
    expect(m.robot).toMatchObject({ name: "robot.local", status: "Not reachable", tone: "error", reattachPrimary: false });
    expect(m.robot.banner).toBeUndefined();
    expect(m.run.showReturnAfterPush).toBe(false);
  });

  it("lists projects with how they compare", () => {
    const m = sidebarModel({
      ...base,
      projects: [
        { name: "arm.py", sync: "different" },
        { name: "drive.py", sync: "same" },
        { name: "notes.py", sync: "local" },
        { name: "vision.py", sync: "robot" },
      ],
    });
    expect(m.projects.summary).toBe("3 on robot");
    expect(m.projects.files.map((f) => [f.name, f.note, f.mark])).toEqual([
      ["arm.py", "Different", "M"],
      ["drive.py", "Same on both", ""],
      ["notes.py", "Only here", "+"],
      ["vision.py", "Only on robot", "R"],
    ]);
    expect(sidebarModel(base).projects).toMatchObject({ files: [], summary: "", empty: "Connect to the robot to compare projects." });
  });
});

describe("sidebar requests", () => {
  it("lets through only known commands, zones, modes and flags", () => {
    expect(parseRequest({ type: "command", command: "robocon.run" })).toEqual({ type: "command", command: "robocon.run" });
    expect(parseRequest({ type: "command", command: "robocon.runFile" })).toEqual({ type: "command", command: "robocon.runFile" });
    expect(parseRequest({ type: "command", command: "workbench.action.terminal.sendSequence" })).toBeUndefined();
    expect(parseRequest({ type: "zone", zone: "blue" })).toEqual({ type: "zone", zone: "blue" });
    expect(parseRequest({ type: "zone", zone: "purple" })).toBeUndefined();
    expect(parseRequest({ type: "mode", mode: "comp" })).toEqual({ type: "mode", mode: "comp" });
    expect(parseRequest({ type: "returnAfterPush", value: "yes" })).toBeUndefined();
    expect(parseRequest({ type: "saveBeforeRun", value: true })).toEqual({ type: "saveBeforeRun", value: true });
    expect(sidebarModel({ ...base, saveBeforeRun: true }).run.saveBeforeRun).toBe(true);
    expect(parseRequest(null)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { isOurStubPath, looksLikeRobotCode, withoutStubPath, withStubPath } from "./typeHints";

const storage = "robocon-dashboard.robocon-vscode";
const ours = (e: string) => isOurStubPath(e, storage);
const linux = `/home/a/.config/Code/User/globalStorage/${storage}/typings`;
const windows = `C:\\Users\\a\\AppData\\Roaming\\Code\\User\\globalStorage\\${storage}\\typings`;

describe("type hint settings", () => {
  it("recognises our stub folder on any OS, and nothing else", () => {
    expect(ours(linux)).toBe(true);
    expect(ours(`${linux}/`)).toBe(true);
    expect(ours(windows)).toBe(true);
    expect(ours("./typings")).toBe(false);
    expect(ours("/other/extension/typings")).toBe(false);
  });

  it("adds our path once, keeping the user's own entries", () => {
    expect(withStubPath([], linux, ours)).toEqual([linux]);
    expect(withStubPath(["./lib"], linux, ours)).toEqual(["./lib", linux]);
    expect(withStubPath(["./lib", linux], linux, ours)).toBeUndefined();
    // A path from another machine or an older install is replaced.
    expect(withStubPath([windows, "./lib"], linux, ours)).toEqual(["./lib", linux]);
  });

  it("removes only our path", () => {
    expect(withoutStubPath(["./lib", linux], ours)).toEqual(["./lib"]);
    expect(withoutStubPath(["./lib"], ours)).toBeUndefined();
  });

  it("spots code written for the robot", () => {
    expect(looksLikeRobotCode("import time\nfrom robocon.brain import IO")).toBe(true);
    expect(looksLikeRobotCode("import robot\nR = robot.Robot()")).toBe(true);
    expect(looksLikeRobotCode("#::sheep:project_name:Demo\nprint(1)")).toBe(true);
    expect(looksLikeRobotCode("import roboconfig\nimport numpy")).toBe(false);
  });
});

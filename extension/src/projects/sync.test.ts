import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeCore, type FakeCore } from "robocon-fake-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ShepherdClient } from "../shepherd/client";
import { strToU8, zipSync } from "fflate";
import { compareProjects, importProjects, robotProjects, saveProjects, workspaceProjects } from "./sync";

let core: FakeCore;
let client: ShepherdClient;
beforeAll(async () => {
  core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0 });
  client = new ShepherdClient(core.httpUrl);
});
afterAll(() => core.close());

const workspace = () => mkdtempSync(path.join(tmpdir(), "robocon-ws-"));

describe("project storage", () => {
  it("lists only Python projects and imports them without touching main.py", async () => {
    const root = workspace();
    writeFileSync(path.join(root, "main.py"), "mine\n");
    const names = await robotProjects(client);
    expect(names).toEqual(["new_project.py", "nice_robot.py"]);
    await importProjects(client, root, names);
    expect(readFileSync(path.join(root, "nice_robot.py"), "utf8")).toBe("import robocon\n");
    expect(readFileSync(path.join(root, "main.py"), "utf8")).toBe("mine\n");
  });

  it("saves workspace projects to the robot, skipping main.py, blocks.json and subfolders", async () => {
    const root = workspace();
    for (const name of ["main.py", "arm.py", "blocks.json", "notes.txt"]) writeFileSync(path.join(root, name), `${name} é\n`);
    expect(workspaceProjects(root)).toEqual(["arm.py"]);
    await saveProjects(client, root, workspaceProjects(root));
    expect(core.projects.get("arm.py")).toBe("arm.py é\n");
    expect(core.projects.has("main.py")).toBe(false);
  });
});

describe("comparing projects", () => {
  it("marks each project as the same, different, only here or only on the robot", async () => {
    const root = workspace();
    core.projects.set("same.py", "x = 1\n");
    core.projects.set("changed.py", "x = 1\n");
    writeFileSync(path.join(root, "same.py"), "x = 1\n");
    writeFileSync(path.join(root, "changed.py"), "x = 2\n");
    writeFileSync(path.join(root, "local.py"), "x = 3\n");
    writeFileSync(path.join(root, "main.py"), "run()\n");
    const byName = Object.fromEntries((await compareProjects(client, root)).map((p) => [p.name, p.sync]));
    expect(byName).toMatchObject({ "same.py": "same", "changed.py": "different", "local.py": "local", "nice_robot.py": "robot" });
    expect(byName).not.toHaveProperty("main.py");
  });
});

describe("team image and patch uploads", () => {
  it("sends the image and the patch zip to the robot", async () => {
    await client.uploadTeamImage("team.jpg", new Uint8Array([1, 2, 3]), "image/jpeg");
    expect(core.teamImage).toMatchObject({ name: "team.jpg", data: new Uint8Array([1, 2, 3]) });
    const zip = zipSync({ "fix.sh": strToU8("echo hi") });
    await client.uploadPatch(zip);
    expect(core.patches).toEqual([zip]);
    await expect(client.uploadPatch(new Uint8Array([1, 2, 3]))).rejects.toThrow("400");
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { Topic, httpUrl, post, states, upload, wsUrl } from "./robot";

const open: Topic[] = [];
const subscribe = async (topic: string, port?: number) => {
  const t = await new Topic(wsUrl(topic, port)).ready();
  open.push(t);
  return t;
};
afterEach(() => open.splice(0).forEach((t) => t.close()));

/** Reset the robot (from postrun) and wait until it reports `ready`. */
async function resetToReady() {
  const state = await subscribe("user/state");
  expect((await post("/control/reset")).status).toBe(200);
  await state.waitFor(() => states(state).includes("ready"));
  state.close();
}

describe("shepherd v5 contract", () => {
  it("serves the offline docs and rulebook", async () => {
    for (const path of ["/docs/", "/docs/assets/Rulebook.pdf"]) {
      expect((await fetch(new URL(path, process.env.ROBOT_URL))).status).toBe(200);
    }
  });

  it("saves, lists, loads and deletes a project", async () => {
    const name = "contract_test_project.py";
    const body = "#::sheep:project_name:contract\nprint('é')\n";
    expect((await fetch(httpUrl(`/files/save/${name}`), { method: "POST", body })).status).toBe(200);
    const list = (await (await fetch(httpUrl("/files/list"))).json()) as { files: string[] };
    expect(list.files).toContain(name);
    expect(await (await fetch(httpUrl(`/files/load/${name}`))).json()).toEqual({ filename: name, content: body });
    expect((await fetch(httpUrl(`/files/delete/${name}`), { method: "DELETE" })).status).toBe(200);
    expect((await (await fetch(httpUrl("/files/list"))).json() as { files: string[] }).files).not.toContain(name);
  });

  it("walks upload → ready → start → running → postrun → reset → ready, streaming the log", async () => {
    const state = await subscribe("user/state");
    const log = await subscribe("robot/log");

    const res = await upload({ "main.py": "import robocon\nprint('hello from usercode')\n" });
    expect(res.status).toBe(200);
    await state.waitFor(() => states(state).includes("ready"));

    expect((await post("/control/start", { zone: "blue", mode: "dev" })).status).toBe(200);
    await state.waitFor(() => states(state).includes("postrun"));
    expect(states(state).slice(-3)).toEqual(["ready", "running", "postrun"]);
    expect(log.messages.join("")).toContain("hello from usercode");

    // A client connecting after the run gets the log replayed.
    const late = await subscribe("robot/log");
    await late.waitFor((all) => all.join("").includes("hello from usercode"));

    await post("/control/reset");
    await state.waitFor(() => states(state).at(-1) === "ready" && states(state).length > 3);
    await log.waitFor((all) => all.at(-1) === "\x1b[2J");
  });

  it("stops a running program", async () => {
    await upload({ "main.py": "import time\nprint('started', flush=True)\ntime.sleep(60)\n" });
    const state = await subscribe("user/state");
    const log = await subscribe("robot/log");
    await post("/control/start", { zone: "red", mode: "dev" });
    await log.waitFor((all) => all.join("").includes("started"));
    await post("/control/stop");
    await state.waitFor(() => states(state).includes("postrun"));
    await resetToReady();
  });

  it("shows tracebacks with brain paths", async () => {
    await upload({ "main.py": "raise RuntimeError('boom')\n" });
    const log = await subscribe("robot/log");
    await post("/control/start", { zone: "red", mode: "dev" });
    await log.waitFor((all) => all.join("").includes("RuntimeError: boom"));
    expect(log.messages.join("")).toContain('File "/var/shepherd/usercode/current/main.py", line 1');
    await resetToReady();
  });

  it("streams base64 camera frames", async () => {
    const camera = await subscribe("camera");
    await camera.waitFor((all) => all.length >= 2);
    expect(Buffer.from(camera.messages[0]!, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
  });

  it("prints a parseable hardware report at the start of each run", async () => {
    await upload({ "main.py": "print('@@plot speed 1.5')\n" });
    const log = await subscribe("robot/log");
    await post("/control/start", { zone: "red", mode: "dev" });
    await log.waitFor((all) => all.join("").includes("@@plot speed 1.5"));
    expect(log.messages.join("")).toMatch(/-+HARDWARE REPORT-+\nPatch Version: +\S+\nBattery Voltage: +[\d.]+v\n/);
    await resetToReady();
  });

  it("rejects a zip without main.py and a bad start request", async () => {
    expect((await upload({ "other.py": "" })).status).toBe(400);
    expect((await post("/control/start", { zone: "purple", mode: "dev" })).status).toBeGreaterThanOrEqual(400);
  });

  it("sends the service status summary on connect", async () => {
    const status = await subscribe("", 10100);
    await status.waitFor((all) => all.length > 0);
    const summary = JSON.parse(status.messages[0]!) as { statuses: { service: string; status: string }[] };
    expect(summary.statuses.every((s) => s.service && ["online", "offline"].includes(s.status))).toBe(true);
  });
});

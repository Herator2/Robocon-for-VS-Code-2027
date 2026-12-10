import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { startFakeCore, type FakeCore } from "./index";

let core: FakeCore;
const sockets: WebSocket[] = [];

beforeEach(async () => {
  core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0, compTimeoutMs: 300 });
});
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.close());
  await core.close();
});

const post = (path: string, body: unknown = {}) =>
  fetch(`${core.httpUrl}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function subscribe(base: string, topic: string) {
  const messages: string[] = [];
  const ws = new WebSocket(`${base}/${topic}`);
  sockets.push(ws);
  ws.onmessage = (e) => messages.push(typeof e.data === "string" ? e.data : Buffer.from(e.data as ArrayBuffer).toString());
  ws.binaryType = "arraybuffer";
  await new Promise((r) => (ws.onopen = r));
  const closed = new Promise<void>((r) => (ws.onclose = () => r()));
  const until = async (test: () => boolean) => {
    for (let i = 0; i < 500 && !test(); i++) await new Promise((r) => setTimeout(r, 10));
    if (!test()) throw new Error(`timed out; got ${JSON.stringify(messages)}`);
  };
  return { messages, closed, until, text: () => messages.join("") };
}

async function load(code: string) {
  const form = new FormData();
  const zip = zipSync({ "main.py": strToU8(code) });
  form.append("file", new Blob([new Uint8Array(zip)], { type: "application/zip" }), "code.zip");
  return fetch(`${core.httpUrl}/upload/file`, { method: "POST", body: form });
}

describe("fake core faults", () => {
  it("reports low battery in the hardware report", async () => {
    await post("/__fake/battery", { volts: 10.2 });
    await load("print('hi')");
    const log = await subscribe(core.wsUrl, "robot/log");
    await post("/control/start", { zone: "red", mode: "dev" });
    await log.until(() => log.text().includes("hi"));
    expect(log.text()).toContain("Battery: 10.2V");
    expect(log.text()).toContain("Warnings: LOW BATTERY");
  });

  it("publishes a service going offline on both sockets", async () => {
    const status = await subscribe(core.statusUrl, "");
    const topic = await subscribe(core.wsUrl, "shepherd-run/status");
    await status.until(() => status.messages.length === 1);
    await post("/__fake/service", { service: "shepherd-run", status: "offline" });
    await topic.until(() => topic.messages.length === 1);
    expect(JSON.parse(topic.messages[0]!)).toEqual({ service: "shepherd-run", status: "offline" });
    await status.until(() => status.messages.length === 2);
    expect(status.messages[1]).toContain('{"service":"shepherd-run","status":"offline"}');
  });

  it("drops websockets", async () => {
    const log = await subscribe(core.wsUrl, "robot/log");
    await post("/__fake/drop-ws");
    await log.closed;
  });

  it("fails the next HTTP requests with the injected status", async () => {
    await post("/__fake/http-errors", { status: 503, count: 2 });
    expect((await post("/control/reset")).status).toBe(503);
    expect((await post("/control/reset")).status).toBe(503);
    expect((await post("/control/reset")).status).toBe(200);
  });

  it("delays uploads", async () => {
    await post("/__fake/upload-delay", { ms: 200 });
    const started = Date.now();
    await load("pass");
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
  });

  it("starts a comp run from the physical button and stops it at the timeout", async () => {
    await load("import time\ntime.sleep(60)\n");
    const state = await subscribe(core.wsUrl, "user/state");
    await post("/__fake/button");
    await state.until(() => state.messages.length === 2);
    expect(state.messages).toEqual(['{"state":"running"}', '{"state":"post_run"}']);
  });
});

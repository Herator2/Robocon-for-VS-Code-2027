import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { unzipSync } from "fflate";
import { WebSocketServer, type WebSocket } from "ws";
import { MODES, Robot, ZONES, type Mode, type Zone } from "./robot";

export interface FakeCoreOptions {
  /** HTTP port. Real brains use 80; the plan's fake uses 8080. 0 picks a free one. */
  httpPort: number;
  /** Topic WebSocket port (`/user/state`, `/robot/log`, `{service}/status`). */
  wsPort: number;
  /** Service status summary WebSocket port. */
  statusPort: number;
  host: string;
  compTimeoutMs: number;
  python: string;
}

export interface FakeCore {
  httpUrl: string;
  wsUrl: string;
  statusUrl: string;
  robot: Robot;
  /** The robot's project storage (`/files/*`), name → content. */
  projects: Map<string, string>;
  /** What `/upload/team-image` and `/patch/upload` last received. */
  teamImage?: { name: string; data: Uint8Array };
  patches: Uint8Array[];
  close(): Promise<void>;
}

export const DEFAULT_OPTIONS: FakeCoreOptions = {
  httpPort: 8080,
  wsPort: 5001,
  statusPort: 10100,
  host: "127.0.0.1",
  compTimeoutMs: 180_000,
  python: process.platform === "win32" ? "python" : "python3",
};

const SERVICES = ["shepherd-app", "shepherd-run", "shepherd-ws", "shepherd-watch"];
/** A 1x1 JPEG, sent as the fake camera's base64 frames. */
const CAMERA_FRAME = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
);
const CAMERA_FRAME_MS = 100;
const STUB_DIR = path.join(__dirname, "..", "stub");

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const listen = (server: Server, port: number, host: string) =>
  new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve((server.address() as AddressInfo).port));
  });

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse((await readBody(req)).toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new HttpError(400, "invalid JSON body");
}

/** Extract an uploaded zip, requiring `main.py` and refusing paths that escape the code folder. */
function unzipUsercode(zip: Uint8Array): Map<string, Uint8Array> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip);
  } catch (err) {
    throw new HttpError(400, `bad zip: ${(err as Error).message}`);
  }
  const files = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(entries)) {
    if (name.endsWith("/")) continue;
    const clean = path.posix.normalize(name);
    if (clean.startsWith("../") || clean.startsWith("/") || clean === "..") throw new HttpError(400, `bad path in zip: ${name}`);
    files.set(clean, data);
  }
  if (!files.has("main.py")) throw new HttpError(400, "Uploaded ZIP file has no entrypoint");
  return files;
}

export async function startFakeCore(overrides: Partial<FakeCoreOptions> = {}): Promise<FakeCore> {
  const options = { ...DEFAULT_OPTIONS, ...overrides };
  const robot = new Robot({ compTimeoutMs: options.compTimeoutMs, python: options.python, stubDir: STUB_DIR });
  const serviceStatus = new Map(SERVICES.map((name) => [name, "online"]));
  const projects = new Map<string, string>([
    ["new_project.py", "#::sheep:project_name:New project\nimport robocon\n"],
    ["nice_robot.py", "import robocon\n"],
  ]);
  const received: Pick<FakeCore, "teamImage" | "patches"> = { patches: [] };
  const faults = { httpErrors: [] as number[], uploadDelayMs: 0 };

  // Topic websocket (shepherd-ws): the topic is the URL path, every frame is binary.
  const topics = new Map<WebSocket, string>();
  const wsHttp = createServer();
  const wss = new WebSocketServer({ server: wsHttp });
  wss.on("connection", (socket, req) => {
    const topic = (req.url ?? "/").slice(1);
    topics.set(socket, topic);
    socket.on("close", () => topics.delete(socket));
    socket.on("error", () => {});
    if (topic === "robot/log") socket.send(robot.currentLog());
    if (topic === "camera") {
      // Like the real camera service, only stream while someone is listening.
      const timer = setInterval(() => socket.send(CAMERA_FRAME), CAMERA_FRAME_MS);
      socket.on("close", () => clearInterval(timer));
      socket.send(CAMERA_FRAME);
    }
  });
  const publish = (topic: string, payload: Buffer | object) => {
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload));
    for (const [socket, subscribed] of topics) if (subscribed === topic) socket.send(data);
  };

  // Status summary websocket (shepherd-watch): text frames.
  const statusHttp = createServer();
  const statusWss = new WebSocketServer({ server: statusHttp });
  const summary = () =>
    JSON.stringify({ statuses: [...serviceStatus].map(([service, status]) => ({ service, status })) });
  statusWss.on("connection", (socket) => {
    socket.on("error", () => {});
    socket.send(summary());
  });
  const setService = (service: string, status: string) => {
    serviceStatus.set(service, status);
    publish(`${service}/status`, { service, status });
    for (const client of statusWss.clients) client.send(summary());
  };

  robot.on("log", (chunk) => publish("robot/log", chunk));
  robot.on("state", (state) => publish("user/state", { state }));

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const route = `${req.method} ${url.pathname}`;
    const text = (body = "", type = "text/plain", status = 200) => res.writeHead(status, { "content-type": type }).end(body);

    if (url.pathname.startsWith("/__fake/")) return fakeControl(route, req, text);

    const errorStatus = faults.httpErrors.shift();
    if (errorStatus) return text("injected error", "text/plain", errorStatus);

    const file = /^\/files\/(load|save|delete)\/([^/]+)$/.exec(url.pathname);
    if (file) return projectFile(req, file[1]!, decodeURIComponent(file[2]!), text);

    switch (route) {
      case "POST /control/start": {
        const { zone, mode } = await readJson(req);
        if (!ZONES.includes(zone as Zone) || !MODES.includes(mode as Mode)) throw new HttpError(422, "invalid zone or mode");
        robot.start(zone as Zone, mode as Mode);
        return text();
      }
      case "POST /control/stop":
        robot.stop();
        return text();
      case "POST /control/reset":
        robot.reset();
        return text();
      case "POST /upload/file":
        await upload(req);
        return text();
      case "GET /files/list":
        return text(JSON.stringify({ blocks: { requires: [], header: "", footer: "", blocks: [] }, files: [...projects.keys(), "blocks.json"] }), "application/json");
      case "POST /upload/team-image": {
        const file = await uploadedFile(req);
        if (!file.type.startsWith("image/")) throw new HttpError(400, `${file.name} is not an image`);
        received.teamImage = { name: file.name, data: new Uint8Array(await file.arrayBuffer()) };
        return text("", "text/plain", 201);
      }
      case "POST /patch/upload": {
        const file = await uploadedFile(req);
        const data = new Uint8Array(await file.arrayBuffer());
        try {
          unzipSync(data);
        } catch (err) {
          throw new HttpError(400, `bad zip: ${(err as Error).message}`);
        }
        received.patches.push(data);
        return text();
      }
      case "GET /docs/":
        return text("<!doctype html><title>Fake docs</title>", "text/html");
      case "GET /docs/assets/Rulebook.pdf":
        return text("%PDF-1.4\n%%EOF\n", "application/pdf");
    }
    throw new HttpError(404, "not found");
  };

  async function projectFile(req: IncomingMessage, action: string, name: string, text: (body?: string, type?: string, status?: number) => unknown) {
    const method = { load: "GET", save: "POST", delete: "DELETE" }[action];
    if (req.method !== method) throw new HttpError(405, "method not allowed");
    if (action === "save") {
      if (name === "blocks.json") throw new HttpError(400, "Cannot write to 'blocks.json'");
      try {
        projects.set(name, new TextDecoder("utf-8", { fatal: true }).decode(await readBody(req)));
      } catch {
        throw new HttpError(400, "Invalid UTF-8");
      }
      return text();
    }
    if (action === "delete" && name === "blocks.json") throw new HttpError(400, "Cannot write to 'blocks.json'");
    const content = projects.get(name);
    if (content === undefined) throw new HttpError(500, `${name}: No such file or directory`);
    if (action === "delete") projects.delete(name);
    return action === "load" ? text(JSON.stringify({ filename: name, content }), "application/json") : text();
  }

  /** The first file part of a multipart request. */
  async function uploadedFile(req: IncomingMessage): Promise<File> {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    try {
      const form = await new Response(new Uint8Array(await readBody(req)), { headers }).formData();
      for (const value of form.values()) if (typeof value !== "string") return value;
    } catch {
      throw new HttpError(400, "invalid multipart body");
    }
    throw new HttpError(400, "no file in upload");
  }

  async function upload(req: IncomingMessage) {
    if (faults.uploadDelayMs) await new Promise((r) => setTimeout(r, faults.uploadDelayMs));
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    let form: FormData;
    try {
      form = await new Response(new Uint8Array(await readBody(req)), { headers }).formData();
    } catch {
      throw new HttpError(400, "invalid multipart body");
    }
    for (const value of form.values()) {
      if (typeof value === "string") continue;
      const data = new Uint8Array(await value.arrayBuffer());
      if (value.type.includes("zip")) return robot.upload(unzipUsercode(data), true);
      if (value.type.startsWith("text") || value.name.endsWith(".py")) {
        return robot.upload(new Map([[path.basename(value.name), data]]), false);
      }
      throw new HttpError(400, `${value.name} has an invalid content type`);
    }
    // Like the real app, an upload without a file still triggers a reset.
    robot.reset();
  }

  /** Fault injection. Never part of the real API. */
  async function fakeControl(route: string, req: IncomingMessage, text: (body?: string, type?: string, status?: number) => unknown) {
    const body = req.method === "POST" ? await readJson(req) : {};
    switch (route) {
      case "POST /__fake/battery":
        robot.batteryVolts = Number(body.volts);
        return text();
      case "POST /__fake/service":
        setService(String(body.service), String(body.status));
        return text();
      case "POST /__fake/drop-ws":
        for (const socket of [...topics.keys(), ...statusWss.clients]) socket.terminate();
        return text();
      case "POST /__fake/http-errors":
        faults.httpErrors.push(...Array<number>(Number(body.count ?? 1)).fill(Number(body.status ?? 500)));
        return text();
      case "POST /__fake/upload-delay":
        faults.uploadDelayMs = Number(body.ms);
        return text();
      case "POST /__fake/button":
        robot.start("red", "comp");
        return text();
    }
    throw new HttpError(404, "not found");
  }

  const http = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (!res.headersSent) res.writeHead(status, { "content-type": "text/plain" });
      res.end(err instanceof Error ? err.message : "error");
    });
  });

  const servers = [http, wsHttp, statusHttp];
  const closeServers = () => Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  let httpPort: number, wsPort: number, statusPort: number;
  try {
    [httpPort, wsPort, statusPort] = await Promise.all([
      listen(http, options.httpPort, options.host),
      listen(wsHttp, options.wsPort, options.host),
      listen(statusHttp, options.statusPort, options.host),
    ]);
  } catch (err) {
    await closeServers();
    await robot.close();
    throw err;
  }
  await robot.boot();

  const origin = (scheme: string, port: number) => `${scheme}://${options.host}:${port}`;
  return {
    httpUrl: origin("http", httpPort),
    wsUrl: origin("ws", wsPort),
    statusUrl: origin("ws", statusPort),
    robot,
    projects,
    get teamImage() {
      return received.teamImage;
    },
    patches: received.patches,
    async close() {
      await robot.close();
      for (const socket of [...topics.keys(), ...statusWss.clients]) socket.terminate();
      await closeServers();
    },
  };
}

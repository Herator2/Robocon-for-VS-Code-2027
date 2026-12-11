import { zipSync, strToU8 } from "fflate";

const robotUrl = new URL(process.env.ROBOT_URL!);
export const httpUrl = (p: string) => new URL(p, robotUrl);
// A real brain uses 5001 and 10100; the in-process fake picks free ports and passes them on.
export const WS_PORT = Number(process.env.ROBOT_WS_PORT) || 5001;
export const STATUS_PORT = Number(process.env.ROBOT_STATUS_PORT) || 10100;
export const wsUrl = (topic: string, port = WS_PORT) => `ws://${robotUrl.hostname}:${port}/${topic}`;

export type Message = string | Buffer;

/** A websocket collecting every message, with helpers to wait for one. */
export class Topic {
  readonly messages: string[] = [];
  private readonly socket: WebSocket;
  private readonly opened: Promise<void>;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.binaryType = "arraybuffer";
    this.opened = new Promise((resolve, reject) => {
      this.socket.onopen = () => resolve();
      this.socket.onerror = () => reject(new Error(`cannot connect to ${url}`));
    });
    this.socket.onmessage = (ev) => {
      this.messages.push(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString("utf8"));
    };
  }

  ready(): Promise<this> {
    return this.opened.then(() => this);
  }

  /** Resolves with the first message (past or future) satisfying `test`. */
  async waitFor(test: (all: string[]) => boolean, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!test(this.messages)) {
      if (Date.now() > deadline) throw new Error(`timed out; received ${JSON.stringify(this.messages)}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  close(): void {
    this.socket.close();
  }
}

export const states = (topic: Topic) => topic.messages.map((m) => (JSON.parse(m) as { state: string }).state);

export function zipOf(files: Record<string, string>): Blob {
  const data = zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
  return new Blob([new Uint8Array(data)], { type: "application/zip" });
}

export function post(path: string, body?: unknown): Promise<Response> {
  return fetch(httpUrl(path), {
    method: "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function upload(files: Record<string, string>): Promise<Response> {
  const form = new FormData();
  form.append("file", zipOf(files), "code.zip");
  return fetch(httpUrl("/upload/file"), { method: "POST", body: form });
}

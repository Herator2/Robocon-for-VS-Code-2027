export const ZONES = ["red", "yellow", "green", "blue"] as const;
export const MODES = ["dev", "comp"] as const;
export type Zone = (typeof ZONES)[number];
export type Mode = (typeof MODES)[number];
export type RunState = "init" | "ready" | "running" | "post_run" | "patch";

export interface Endpoints {
  http: string;
  /** Topic websocket: `/user/state`, `/robot/log`. */
  ws: string;
  /** Service status summary websocket. */
  status: string;
}

/** The brain's websocket ports. A fake core can be told to use others. */
export const DEFAULT_WS_PORT = 5001;
export const DEFAULT_STATUS_PORT = 10100;

/**
 * Where a brain serves each surface, given `host` or `host:httpPort` (the latter for the fake core on 8080),
 * and the websocket ports when they aren't the brain's.
 */
export function endpointsFor(address: string, ports: { ws?: number; status?: number } = {}): Endpoints {
  const { hostname, host } = new URL(`http://${address}`);
  return {
    http: `http://${host}`,
    ws: `ws://${hostname}:${ports.ws ?? DEFAULT_WS_PORT}`,
    status: `ws://${hostname}:${ports.status ?? DEFAULT_STATUS_PORT}`,
  };
}

const fileForm = (name: string, data: Uint8Array, type: string) => {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(data)], { type }), name);
  return form;
};

/** The Shepherd v5 HTTP API. The only place that knows its paths. */
export class ShepherdClient {
  constructor(readonly baseUrl: string) {}

  /** True if the robot's HTTP server answers. */
  async reachable(timeoutMs = 3000): Promise<boolean> {
    try {
      const res = await fetch(new URL("/docs/", this.baseUrl), { signal: AbortSignal.timeout(timeoutMs) });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Replaces the robot's code with the zip's contents, which resets the robot to `ready`. */
  async upload(zip: Uint8Array): Promise<void> {
    await this.send("/upload/file", fileForm("code.zip", zip, "application/zip"));
  }

  async start(zone: Zone, mode: Mode): Promise<void> {
    await this.send("/control/start", JSON.stringify({ zone, mode }), { "content-type": "application/json" });
  }

  async stop(): Promise<void> {
    await this.send("/control/stop");
  }

  async reset(): Promise<void> {
    await this.send("/control/reset");
  }

  /** The Python projects in the robot's project storage. Never `blocks.json` or Blockly's `.xml`. */
  async listProjects(): Promise<string[]> {
    const { files } = (await (await this.request("/files/list")).json()) as { files: string[] };
    return files.filter((name) => name.endsWith(".py"));
  }

  async loadProject(name: string): Promise<string> {
    const { content } = (await (await this.request(`/files/load/${encodeURIComponent(name)}`)).json()) as { content: string };
    return content;
  }

  async saveProject(name: string, content: string): Promise<void> {
    await this.request(`/files/save/${encodeURIComponent(name)}`, { method: "POST", body: content });
  }

  async uploadTeamImage(name: string, data: Uint8Array, type: string): Promise<void> {
    await this.request("/upload/team-image", { method: "POST", body: fileForm(name, data, type) });
  }

  /** Uploads and starts a patch zip. */
  async uploadPatch(zip: Uint8Array): Promise<void> {
    await this.request("/patch/upload", { method: "POST", body: fileForm("patch.zip", zip, "application/zip") });
  }

  private send(path: string, body?: BodyInit, headers?: Record<string, string>): Promise<unknown> {
    return this.request(path, { method: "POST", body, headers });
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(new URL(path, this.baseUrl), init);
    if (!res.ok) throw new Error(`${path} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res;
  }
}

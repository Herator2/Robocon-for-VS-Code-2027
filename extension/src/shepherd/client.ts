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

/** Where a brain serves each surface, given `host` or `host:httpPort` (the latter for the fake core on 8080). */
export function endpointsFor(address: string): Endpoints {
  const { hostname, host } = new URL(`http://${address}`);
  return { http: `http://${host}`, ws: `ws://${hostname}:5001`, status: `ws://${hostname}:10100` };
}

/** The Shepherd v5 HTTP API. The only place that knows its paths. */
export class ShepherdClient {
  constructor(private readonly http: string) {}

  /** True if the robot's HTTP server answers. */
  async reachable(timeoutMs = 3000): Promise<boolean> {
    try {
      const res = await fetch(new URL("/docs/", this.http), { signal: AbortSignal.timeout(timeoutMs) });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Replaces the robot's code with the zip's contents, which resets the robot to `ready`. */
  async upload(zip: Uint8Array): Promise<void> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(zip)], { type: "application/zip" }), "code.zip");
    await this.send("/upload/file", form);
  }

  start(zone: Zone, mode: Mode): Promise<void> {
    return this.send("/control/start", JSON.stringify({ zone, mode }), { "content-type": "application/json" });
  }

  stop(): Promise<void> {
    return this.send("/control/stop");
  }

  reset(): Promise<void> {
    return this.send("/control/reset");
  }

  private async send(path: string, body?: BodyInit, headers?: Record<string, string>): Promise<void> {
    const res = await fetch(new URL(path, this.http), { method: "POST", body, headers });
    if (!res.ok) throw new Error(`${path} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}

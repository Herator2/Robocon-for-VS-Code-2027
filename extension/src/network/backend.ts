import { execFile } from "node:child_process";
import { nmcli } from "./nmcli";
import { netsh } from "./netsh";
import { networksetup } from "./networksetup";

/** Runs a command and returns its stdout. Injected so the backends can be tested from recorded output. */
export type Run = (command: string, args: string[]) => Promise<string>;

/** Never include `args` in errors: they can carry the Wi-Fi password. */
export const execRun: Run = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${command} failed: ${(stderr || stdout || err.message).trim()}`));
      else resolve(stdout);
    });
  });

export interface JoinOptions {
  /** Wi-Fi interface to use. Defaults to the system's. */
  iface?: string;
  /** Keep internet traffic on the other network (the robot's network has no internet). */
  neverDefault?: boolean;
}

/** One OS's way of moving a Wi-Fi adapter between networks. */
export interface NetworkBackend {
  /** An opaque token for the network the adapter is on now, to pass to `rejoin`. Undefined if on none. */
  current(): Promise<string | undefined>;
  join(ssid: string, password: string, options?: JoinOptions): Promise<void>;
  /** Go back to a network `current` returned. Its credentials are already saved by the OS. */
  rejoin(network: string): Promise<void>;
}

export interface BackendOptions {
  /** macOS often can't report the current SSID, so this is the fallback. */
  homeNetwork?: () => string | undefined;
}

export function createBackend(platform: NodeJS.Platform, run: Run = execRun, options: BackendOptions = {}): NetworkBackend {
  switch (platform) {
    case "linux":
      return nmcli(run);
    case "win32":
      return netsh(run);
    case "darwin":
      return networksetup(run, options.homeNetwork ?? (() => undefined));
    default:
      throw new Error(`Switching Wi-Fi networks is not supported on ${platform}.`);
  }
}

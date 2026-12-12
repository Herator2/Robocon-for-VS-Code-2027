import type { NetworkBackend } from "./backend";

export interface RobotNetworkConfig {
  ssid: string;
  password: string;
  /** `dongle`: stay on the robot's network using a second adapter. `switch`: borrow the only adapter. */
  mode: "dongle" | "switch";
  /** The dongle's interface name. */
  iface?: string;
}

export interface RobotNetworkOptions {
  timeoutMs?: number;
  intervalMs?: number;
}

/** Gets the computer onto the robot's network when needed, and (in switch mode) back off it. */
export class RobotNetwork {
  /** The network to go back to, while the adapter is switched to the robot's. */
  private returnTo?: string;

  constructor(
    private readonly backend: NetworkBackend,
    private readonly reachable: () => Promise<boolean>,
    /** Undefined if this robot has no network set up. */
    private readonly getConfig: () => Promise<RobotNetworkConfig | undefined>,
    private readonly options: RobotNetworkOptions = {},
  ) {}

  /** True while the adapter is on the robot's network and there is somewhere to return to. */
  get switched(): boolean {
    return this.returnTo !== undefined;
  }

  /** The network Disconnect will go back to, while switched. */
  get returnNetwork(): string | undefined {
    return this.returnTo;
  }

  /** The Wi-Fi network the computer's main adapter is on, if the OS will say. */
  currentNetwork(): Promise<string | undefined> {
    return this.backend.current().catch(() => undefined);
  }

  /** Do nothing if the robot already answers. Otherwise join its network and wait until it does. */
  async ensureReachable(): Promise<void> {
    if (await this.reachable()) return;
    const config = await this.getConfig();
    if (!config) throw new Error("Robot is not reachable. Run “Robocon: Add Robot” to set up its Wi-Fi, or check your network.");
    const dongle = config.mode === "dongle";

    const before = dongle ? undefined : await this.backend.current();
    const returnTo = before !== config.ssid ? before : undefined;
    try {
      await this.backend.join(config.ssid, config.password, dongle ? { iface: config.iface, neverDefault: true } : {});
      if (!(await this.waitUntilReachable())) throw new Error(`Joined ${config.ssid} but the robot did not answer.`);
    } catch (err) {
      if (returnTo) await this.backend.rejoin(returnTo).catch(() => {});
      throw err;
    }
    this.returnTo ??= returnTo;
  }

  /** Switch mode: go back to the network the computer was on. Does nothing otherwise. */
  async release(): Promise<void> {
    if (this.returnTo === undefined) return;
    await this.backend.rejoin(this.returnTo);
    this.returnTo = undefined;
  }

  private async waitUntilReachable(): Promise<boolean> {
    const { timeoutMs = 30_000, intervalMs = 1000 } = this.options;
    const deadline = Date.now() + timeoutMs;
    while (!(await this.reachable())) {
      if (Date.now() >= deadline) return false;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return true;
  }
}

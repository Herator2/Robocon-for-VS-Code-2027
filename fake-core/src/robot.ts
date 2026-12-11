import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export type RunState = "init" | "ready" | "running" | "post_run" | "patch";
export const ZONES = ["red", "yellow", "green", "blue"] as const;
export const MODES = ["dev", "comp"] as const;
export type Zone = (typeof ZONES)[number];
export type Mode = (typeof MODES)[number];

export const USERCODE_PATH = "/var/shepherd/usercode/current";
export const LOW_BATTERY_VOLTS = 11;
const CLEAR_SCREEN = "\x1b[2J";

export interface RobotOptions {
  /** Comp-mode run limit. The real brain uses 180 s. */
  compTimeoutMs: number;
  python: string;
  /** Directory holding the stub `robocon` package. */
  stubDir: string;
}

/** What the fake can do to the student's code, beyond what a robot does (see the stub's `_robocon_sim.py`). */
export interface Instrumentation {
  /** Append every actuator call to this file as JSON lines. */
  traceFile?: string;
  /** Write call counts, timings and peak memory here when the code exits. */
  statsFile?: string;
  /** Sensor readings over time. */
  scenarioFile?: string;
  /** Seeds `random` and Python's hash seed. */
  seed?: number;
  /** A virtual clock, so sleeps take no time and a comp run ends in about a second. */
  fast?: boolean;
  /** With `fast`, end the run after this many virtual seconds, printing `[robocon] time limit reached`. */
  timeLimitSeconds?: number;
  /** Write the top functions by cumulative time here. */
  profileFile?: string;
}

interface RobotEvents {
  state: [RunState];
  /** Live log output, including the clear-screen sequence sent on `ready`. */
  log: [Buffer];
}

/**
 * The robot's run lifecycle, mirroring shepherd-run: commands are queued and
 * handled in order, `start` only works from `ready`, a run ends in `post_run`,
 * and only a reset (or upload) returns to `ready`, which clears the log.
 */
export class Robot extends EventEmitter<RobotEvents> {
  state: RunState = "init";
  batteryVolts = 12.1;
  /** Applies to every run from the next start. */
  instrumentation: Instrumentation = {};
  private log: Buffer[] = [];
  private proc?: ChildProcess;
  private timeout?: NodeJS.Timeout;
  private queue: Promise<void> = Promise.resolve();
  // The real path, as Python prints it (macOS's temp folder is behind a symlink).
  private readonly codeDir = realpathSync(mkdtempSync(path.join(tmpdir(), "fake-core-")));
  /** Matches the code folder in output, and the rest of the path after it. */
  private readonly codePath = new RegExp(`${this.codeDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^"\r\n]*)`, "g");

  constructor(private readonly options: RobotOptions) {
    super();
  }

  /** The log a newly connected `/robot/log` client is sent. */
  currentLog(): Buffer {
    return Buffer.concat(this.log);
  }

  boot(): Promise<void> {
    return this.enqueue(() => this.setState("ready"));
  }

  start(zone: Zone, mode: Mode): void {
    void this.enqueue(() => {
      if (this.state === "ready") this.run(zone, mode);
    });
  }

  stop(): void {
    void this.enqueue(async () => {
      if (this.state === "ready") this.setState("post_run");
      else await this.kill();
    });
  }

  reset(): void {
    void this.enqueue(() => this.toReady());
  }

  /** Replace the usercode (or just add files), then reset, as an upload does. */
  upload(files: Map<string, Uint8Array>, replace: boolean): Promise<void> {
    return this.enqueue(async () => {
      await this.kill();
      if (replace) rmSync(this.codeDir, { recursive: true, force: true });
      mkdirSync(this.codeDir, { recursive: true });
      for (const [name, data] of files) {
        const target = path.join(this.codeDir, name);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, data);
      }
      await this.toReady(true);
    });
  }

  async close(): Promise<void> {
    await this.enqueue(() => this.kill());
    rmSync(this.codeDir, { recursive: true, force: true });
  }

  private enqueue(op: () => void | Promise<void>): Promise<void> {
    const result = this.queue.then(op);
    this.queue = result.catch(() => {});
    return result;
  }

  private setState(state: RunState): void {
    this.state = state;
    if (state === "ready") {
      this.log = [];
      this.emit("log", Buffer.from(CLEAR_SCREEN));
    }
    this.emit("state", state);
  }

  private async toReady(force = false): Promise<void> {
    await this.kill();
    if (force || this.state !== "ready") this.setState("ready");
  }

  private write(chunk: Buffer): void {
    this.log.push(chunk);
    this.emit("log", chunk);
  }

  private run(zone: Zone, mode: Mode): void {
    this.setState("running");
    this.write(Buffer.from(this.hardwareReport()));
    const proc = spawn(this.options.python, ["-u", "main.py"], {
      cwd: this.codeDir,
      env: {
        ...process.env,
        PYTHONPATH: this.options.stubDir,
        PYTHONIOENCODING: "utf-8",
        ROBOCON_ZONE: zone,
        ROBOCON_MODE: mode,
        ...this.instrumentationEnv(),
      },
    });
    this.proc = proc;
    // Tracebacks should point at the path a real brain would show, with forward slashes on Windows too.
    const rewrite = (chunk: Buffer) =>
      this.write(Buffer.from(chunk.toString("utf8").replace(this.codePath, (_, rest: string) => USERCODE_PATH + rest.replaceAll("\\", "/"))));
    proc.stdout.on("data", rewrite);
    proc.stderr.on("data", rewrite);
    proc.on("error", (err) => this.write(Buffer.from(`failed to start ${this.options.python}: ${err.message}\n`)));
    proc.on("close", () => {
      if (this.proc !== proc) return;
      this.proc = undefined;
      clearTimeout(this.timeout);
      this.setState("post_run");
    });
    if (mode === "comp") this.timeout = setTimeout(() => void this.enqueue(() => this.kill()), this.options.compTimeoutMs);
  }

  private instrumentationEnv(): Record<string, string> {
    const { traceFile, statsFile, scenarioFile, seed, fast, timeLimitSeconds, profileFile } = this.instrumentation;
    const env: Record<string, string | undefined> = {
      ROBOCON_TRACE: traceFile,
      ROBOCON_STATS: statsFile,
      ROBOCON_SCENARIO: scenarioFile,
      ROBOCON_SEED: seed === undefined ? undefined : String(seed),
      PYTHONHASHSEED: seed === undefined ? undefined : String(seed),
      ROBOCON_FAST: fast ? "1" : undefined,
      ROBOCON_COMP_LIMIT: fast ? String(this.options.compTimeoutMs / 1000) : undefined,
      ROBOCON_TIME_LIMIT: fast && timeLimitSeconds !== undefined ? String(timeLimitSeconds) : undefined,
      ROBOCON_PROFILE: profileFile,
    };
    return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
  }

  /**
   * Kill the usercode and wait until it has exited; its `close` handler moves the state to `post_run`.
   * An instrumented run first gets a moment to write its stats and profile, as `_robocon_sim.py` does on SIGTERM.
   */
  private async kill(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    const closed = new Promise<void>((resolve) => proc.once("close", () => resolve()));
    if (Object.keys(this.instrumentationEnv()).length && process.platform !== "win32") {
      proc.kill("SIGTERM");
      const timer = setTimeout(() => proc.kill("SIGKILL"), 1000);
      await closed;
      clearTimeout(timer);
      return;
    }
    proc.kill("SIGKILL");
    await closed;
  }

  private hardwareReport(): string {
    const low = this.batteryVolts < LOW_BATTERY_VOLTS;
    return [
      "=== HARDWARE REPORT ===",
      `Battery: ${this.batteryVolts.toFixed(1)}V`,
      "Board version: 2.0 (fake)",
      "Motor driver: OK",
      `Warnings: ${low ? "LOW BATTERY" : "none"}`,
      "=======================",
      "",
    ].join("\n");
  }
}

import { EventEmitter } from "node:events";
import { ShepherdClient, type Endpoints, type Mode, type RunState, type Zone } from "../shepherd/client";
import { subscribe } from "../shepherd/topic";
import { CLEAR_SCREEN } from "./logs";
import { LogParser, type HardwareReport } from "./logParse";

/** Samples kept per plotted series. */
export const PLOT_HISTORY = 1000;

/** How long `start` waits for the log to clear after an upload. */
const LOG_CLEAR_WAIT_MS = 2000;

/** The robot's comp-mode run limit. */
export const COMP_LIMIT_MS = 180_000;

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\x1b\[[0-9;?]*[A-Za-z]/g;

export interface SessionOptions {
  /** Called once per run, after it ends, with the run's full log. */
  saveLog?(text: string, startedAt: Date): void;
  /** How long after `post_run` to wait for the last log lines (state and log are separate sockets). */
  settleMs?: number;
  retryMs?: number;
}

interface SessionEvents {
  /** State, connection, health or the current run changed. */
  change: [];
  /** Log text for the terminal. Includes the clear-screen sequence when the log restarts. */
  log: [string];
  /** The hardware report or plotted series changed. */
  telemetry: [];
}

/** What the robot is doing, as seen through its websockets, plus the commands that change it. */
export class RunSession extends EventEmitter<SessionEvents> {
  state: RunState | undefined;
  /** Services the status summary reports as not online. */
  offline: string[] = [];
  /** The run this window started, if any, for the comp countdown. */
  run?: { zone: Zone; mode: Mode; startedAt: Date };
  /** The last HARDWARE REPORT the robot printed. Kept after the log clears. */
  hardware?: HardwareReport;
  /** Values printed as `@@plot <series> <number>` during the current run. */
  readonly plots = new Map<string, number[]>();
  private readonly parser = new LogParser();
  private runStartedAt?: Date;
  /** The robot only announces state changes, not its current state, so this counts the messages seen. */
  private stateMessages = 0;
  /** Clear-screens seen on the log: the robot sends one when it returns to `ready`. */
  private logClears = 0;
  private connected = { state: false, log: false, status: false };
  private logText = "";
  private decoder = new TextDecoder();
  readonly client: ShepherdClient;
  private readonly subscriptions: { close(): void }[] = [];
  private pendingSave?: { startedAt: Date; timer: NodeJS.Timeout };

  constructor(
    private readonly endpoints: Endpoints,
    private readonly options: SessionOptions = {},
  ) {
    super();
    this.client = new ShepherdClient(endpoints.http);
  }

  get isConnected(): boolean {
    return this.connected.state && this.connected.log && this.connected.status;
  }

  connect(): void {
    const { retryMs } = this.options;
    const link = (name: keyof typeof this.connected, url: string, onMessage: (data: Buffer) => void, onOpen = () => {}) =>
      subscribe(
        url,
        {
          onOpen: () => {
            this.connected[name] = true;
            onOpen();
            this.emit("change");
          },
          onMessage,
          onClose: () => {
            this.connected[name] = false;
            this.emit("change");
          },
        },
        retryMs,
      );
    this.subscriptions.push(
      link("state", `${this.endpoints.ws}/user/state`, (data) => this.onState(data)),
      // The robot replays the current run's log on every connect, so start from scratch.
      link("log", `${this.endpoints.ws}/robot/log`, (data) => this.onLog(data), () => this.resetLog()),
      link("status", this.endpoints.status, (data) => this.onStatus(data)),
    );
  }

  dispose(): void {
    this.flushSave();
    for (const s of this.subscriptions) s.close();
    this.subscriptions.length = 0;
  }

  /** The last `count` non-blank lines of the current run's log, without terminal escape codes. */
  recentLog(count: number): string[] {
    return this.logText
      .replace(ANSI_ESCAPE, "")
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .slice(-count);
  }

  reachable(): Promise<boolean> {
    return this.client.reachable();
  }

  /** Upload `zip`, wait for the robot to be ready, and start it. */
  async start(zip: Uint8Array, zone: Zone, mode: Mode): Promise<void> {
    // Right after joining the robot's network the sockets may still be reconnecting.
    await this.waitFor(() => this.isConnected, "connect", 10_000);
    // The upload resets the robot to `ready`, announced after the upload began.
    const seen = this.stateMessages;
    const clears = this.logClears;
    await this.client.upload(zip);
    await this.waitForState("ready", seen);
    // State and log are separate sockets. Starting before the log's clear arrives would let that clear,
    // landing mid-run, cut the new run's log short. If it doesn't come soon, go on anyway.
    await this.waitFor(() => this.logClears > clears, "clear its log", LOG_CLEAR_WAIT_MS).catch(() => {});
    this.run = { zone, mode, startedAt: new Date() };
    await this.client.start(zone, mode);
  }

  stop(): Promise<void> {
    return this.client.stop();
  }

  /** Reset the robot to `ready`, which clears its log. */
  restart(): Promise<void> {
    return this.client.reset();
  }

  /** Resolve once the robot is in `target`, as announced by a state message after the first `after` messages. */
  waitForState(target: RunState, after = 0, timeoutMs = 10_000): Promise<void> {
    return this.waitFor(() => this.state === target && this.stateMessages > after, `reach "${target}" (is "${this.state}")`, timeoutMs);
  }

  private waitFor(reached: () => boolean, what: string, timeoutMs: number): Promise<void> {
    if (reached()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = (err?: Error) => {
        clearTimeout(timer);
        this.off("change", check);
        if (err) reject(err);
        else resolve();
      };
      const check = () => reached() && done();
      const timer = setTimeout(() => done(new Error(`Robot did not ${what}`)), timeoutMs);
      this.on("change", check);
    });
  }

  private onState(data: Buffer): void {
    const { state } = JSON.parse(data.toString("utf8")) as { state: RunState };
    const previous = this.state;
    this.state = state;
    this.stateMessages++;
    if (state === "running" && previous !== "running") {
      this.runStartedAt = this.run?.startedAt ?? new Date();
    } else if (state === "post_run" && previous === "running" && this.runStartedAt) {
      this.scheduleSave(this.runStartedAt);
    }
    if (previous === "running" && state !== "running") this.run = undefined;
    this.emit("change");
  }

  private scheduleSave(startedAt: Date): void {
    this.runStartedAt = undefined;
    this.pendingSave = { startedAt, timer: setTimeout(() => this.flushSave(), this.options.settleMs ?? 200) };
  }

  /** Save the finished run's log now. Also runs before the log is cleared, so a quick reset can't lose it. */
  private flushSave(): void {
    if (!this.pendingSave) return;
    clearTimeout(this.pendingSave.timer);
    const { startedAt } = this.pendingSave;
    this.pendingSave = undefined;
    this.options.saveLog?.(this.logText, startedAt);
  }

  private onLog(data: Buffer): void {
    const text = this.decoder.decode(data, { stream: true });
    const clear = text.lastIndexOf(CLEAR_SCREEN);
    if (clear >= 0) {
      this.logClears++;
      this.flushSave();
    }
    this.logText = (clear < 0 ? this.logText : "") + text.slice(clear < 0 ? 0 : clear + CLEAR_SCREEN.length);
    this.emit("log", text);
    if (clear >= 0) {
      this.plots.clear();
      this.emit("change");
    }
    const { hardware, samples } = this.parser.push(text);
    for (const { series, value } of samples) {
      const values = this.plots.get(series) ?? [];
      this.plots.set(series, values);
      if (values.push(value) > PLOT_HISTORY) values.shift();
    }
    if (hardware) this.hardware = hardware;
    if (clear >= 0 || hardware || samples.length) this.emit("telemetry");
  }

  private resetLog(): void {
    this.flushSave();
    this.logText = "";
    this.decoder = new TextDecoder();
    this.parser.reset();
    this.plots.clear();
    this.emit("log", CLEAR_SCREEN);
    this.emit("telemetry");
  }

  private onStatus(data: Buffer): void {
    const { statuses } = JSON.parse(data.toString("utf8")) as { statuses: { service: string; status: string }[] };
    this.offline = statuses.filter((s) => s.status !== "online").map((s) => s.service);
    this.emit("change");
  }
}

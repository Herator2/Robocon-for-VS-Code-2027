import type { ProjectStatus } from "../../projects/sync";
import type { HardwareReport } from "../../run/logParse";
import { COMP_LIMIT_MS } from "../../run/session";
import { MODES, ZONES, type Mode, type RunState, type Zone } from "../../shepherd/client";

/** Everything the sidebar shows, gathered from the session, the network and the settings. */
export interface SidebarInput {
  /** False until a robot has been added (or one already answers). */
  configured: boolean;
  host: string;
  /** Empty when the user manages the network themselves. */
  ssid: string;
  networkMode: "switch" | "dongle";
  connected: boolean;
  /** Switch mode: the network the adapter will go back to. */
  returnTo?: string;
  /** The robot's Wi-Fi is this computer's only network, so the docs open from the robot. */
  docsFromRobot?: boolean;
  state?: RunState;
  offline: string[];
  hardware?: HardwareReport;
  run?: { mode: Mode; startedAt: Date };
  zone: Zone;
  mode: Mode;
  returnAfterPush: boolean;
  saveBeforeRun: boolean;
  /** The Python file open in the editor, relative to the workspace, when it isn't `main.py`. */
  activeFile?: string;
  log: string[];
  /** Undefined until the robot's projects have been compared with the workspace. */
  projects?: ProjectStatus[];
}

export type Tone = "ok" | "warn" | "error" | "muted" | "info";

/** What the webview renders. Plain JSON, posted to the webview. */
export interface SidebarModel {
  configured: boolean;
  robot: {
    name: string;
    detail: string;
    tone: Tone;
    status: string;
    statusDetail: string;
    chips: { label: string; tone: Tone }[];
    banner?: string;
    canDisconnect: boolean;
    canReattach: boolean;
    reattachPrimary: boolean;
  };
  run: {
    zone: Zone;
    mode: Mode;
    /** Index into Init, Ready, Running, Post-run; -1 for none. */
    step: number;
    /** False when the step is only the last known state. */
    live: boolean;
    /** Header summary when there is no timer to show. */
    badge: string;
    runLabel: string;
    /** "Run plotting.py" when a Python file other than main.py is open. */
    runFileLabel?: string;
    canStop: boolean;
    /** Epoch ms of this window's run, so the webview can tick the timer itself. */
    startedAt?: number;
    /** Set for a competition run: the timer counts down from this. */
    limitMs?: number;
    caption: string;
    showReturnAfterPush: boolean;
    returnAfterPush: boolean;
    saveBeforeRun: boolean;
  };
  log: string[];
  projects: { files: { name: string; note: string; mark: string; tone: Tone }[]; summary: string; empty: string };
  /** Under Docs and Rulebook: where they open from. */
  docsNote: string;
}

const STEPS: RunState[] = ["init", "ready", "running", "postrun"];
const STATE_LABEL: Record<RunState, string> = { init: "Starting", ready: "Ready", running: "Running", postrun: "Finished", patch: "Patching" };
const CAPTION: Record<RunState, string> = {
  init: "The robot is starting up",
  ready: "Press Run to push main.py",
  running: "Started outside VS Code",
  postrun: "Run finished",
  patch: "Applying a patch",
};
const SYNC = {
  same: { note: "Same on both", mark: "", tone: "muted" },
  different: { note: "Different", mark: "M", tone: "warn" },
  local: { note: "Only here", mark: "+", tone: "ok" },
  robot: { note: "Only on robot", mark: "R", tone: "info" },
} as const;

export function sidebarModel(input: SidebarInput): SidebarModel {
  const { connected, ssid, networkMode, state, hardware } = input;
  const away = input.configured && !connected && !!ssid && networkMode === "switch";
  const running = state === "running";

  let tone: Tone = "ok";
  let status = "Connected";
  let statusDetail = input.returnTo ? `Wi-Fi borrowed from ${input.returnTo}` : networkMode === "dongle" && ssid ? "On the Wi-Fi dongle" : "On the robot's network";
  if (!connected) {
    tone = away ? "muted" : "error";
    status = away ? "Not attached" : "Not reachable";
    statusDetail = away
      ? state ? `Last seen ${STATE_LABEL[state].toLowerCase()}` : "Reattach to see the robot"
      : ssid ? "Check the Wi-Fi dongle is plugged in" : "Join the robot's Wi-Fi, or set it up with Add Robot";
  } else if (input.offline.length || hardware?.warnings.length) {
    tone = "warn";
  }

  const chips: SidebarModel["robot"]["chips"] = [];
  if (hardware?.batteryVolts !== undefined) chips.push({ label: `${hardware.batteryVolts.toFixed(1)} V`, tone: connected ? "ok" : "muted" });
  if (connected) chips.push(input.offline.length ? { label: `${input.offline.join(", ")} offline`, tone: "warn" } : { label: "Services up", tone: "ok" });
  // "Yes (v4)" on a Gen 2 brain.
  const board = hardware?.fields["Robocon Board"];
  if (board) chips.push({ label: `Board ${/\((.+)\)/.exec(board)?.[1] ?? board}`, tone: "muted" });
  if (hardware?.warnings.length) chips.push({ label: hardware.warnings.join(", "), tone: "warn" });

  const startedAt = running && input.run ? input.run.startedAt.getTime() : undefined;
  const comp = startedAt !== undefined && input.run?.mode === "comp";
  let caption = state ? CAPTION[state] : connected ? "Waiting for the robot" : "Not attached";
  if (startedAt !== undefined) caption = comp ? `left of ${COMP_LIMIT_MS / 60_000}:00 · Competition` : "Development · no time limit";
  if (!connected && state) caption = "Last known state";

  const projects = input.projects;
  const onRobot = projects?.filter((p) => p.sync !== "local").length ?? 0;

  return {
    configured: input.configured,
    robot: {
      name: ssid || input.host,
      detail: `${input.host} · ${!ssid ? "Your network" : networkMode === "dongle" ? "Dongle mode" : "Switch mode"}`,
      tone,
      status,
      statusDetail,
      chips,
      banner: away ? "You're on your own Wi-Fi. Anything that needs the robot joins its Wi-Fi for a moment, then comes back." : undefined,
      canDisconnect: !!input.returnTo,
      canReattach: !connected,
      reattachPrimary: away,
    },
    run: {
      zone: input.zone,
      mode: input.mode,
      step: state ? STEPS.indexOf(state) : -1,
      live: connected,
      badge: state ? (connected ? STATE_LABEL[state] : `Last seen ${STATE_LABEL[state].toLowerCase()}`) : "",
      runLabel: running ? "Run again" : away ? "Run (joins the robot first)" : "Run",
      runFileLabel: input.activeFile ? `Run ${input.activeFile.split("/").pop()}` : undefined,
      canStop: running,
      startedAt,
      limitMs: comp ? COMP_LIMIT_MS : undefined,
      caption,
      showReturnAfterPush: !!ssid && networkMode === "switch",
      returnAfterPush: input.returnAfterPush,
      saveBeforeRun: input.saveBeforeRun,
    },
    log: input.log,
    projects: {
      files: (projects ?? []).map((p) => ({ name: p.name, ...SYNC[p.sync] })),
      summary: projects ? `${onRobot} on robot` : "",
      empty: projects ? "No Python projects here or on the robot." : "Connect to the robot to compare projects.",
    },
    docsNote: input.docsFromRobot ? "The robot's copy, while on its Wi-Fi" : "docs.robocon.uk",
  };
}

/** Commands the sidebar's buttons may run. */
export const SIDEBAR_COMMANDS = new Set([
  "robocon.addRobot",
  "robocon.run",
  "robocon.runFile",
  "robocon.stop",
  "robocon.restart",
  "robocon.disconnect",
  "robocon.reattach",
  "robocon.showLog",
  "robocon.openDashboard",
  "robocon.importProjects",
  "robocon.saveProjects",
  "robocon.uploadTeamImage",
  "robocon.uploadPatch",
  "robocon.openDocs",
  "robocon.openRulebook",
]);

/** A request from the webview, checked before it reaches the extension. */
export type SidebarRequest =
  | { type: "command"; command: string }
  | { type: "zone"; zone: Zone }
  | { type: "mode"; mode: Mode }
  | { type: "returnAfterPush" | "saveBeforeRun"; value: boolean }
  | { type: "refreshProjects" };

export function parseRequest(message: unknown): SidebarRequest | undefined {
  const m = message as Record<string, unknown> | null;
  if (typeof m !== "object" || m === null) return undefined;
  if (m.type === "command" && typeof m.command === "string" && SIDEBAR_COMMANDS.has(m.command)) return { type: "command", command: m.command };
  if (m.type === "zone" && ZONES.includes(m.zone as Zone)) return { type: "zone", zone: m.zone as Zone };
  if (m.type === "mode" && MODES.includes(m.mode as Mode)) return { type: "mode", mode: m.mode as Mode };
  if ((m.type === "returnAfterPush" || m.type === "saveBeforeRun") && typeof m.value === "boolean") return { type: m.type, value: m.value };
  if (m.type === "refreshProjects") return { type: "refreshProjects" };
  return undefined;
}

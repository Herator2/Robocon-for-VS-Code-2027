import { readFileSync } from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import { createBackend } from "./network/backend";
import { RobotNetwork, type RobotNetworkConfig } from "./network/robotNetwork";
import { CameraFeed } from "./run/camera";
import { saveRunLog } from "./run/logs";
import { existsInWorkspace, importProjects, robotProjects, saveProjects, workspaceProjects } from "./projects/sync";
import { RunSession } from "./run/session";
import { zipWorkspace } from "./run/zip";
import { endpointsFor, MODES, ZONES, type Mode, type Zone } from "./shepherd/client";
import { DashboardPanel } from "./ui/dashboardPanel";
import { registerSheepHeaderSupport } from "./ui/sheepHeaderSupport";
import { LogTerminal } from "./ui/logTerminal";
import { statusText } from "./ui/statusText";
import { registerTracebackLinks } from "./ui/tracebackLinks";

const DEFAULT_HOST = "robot.local";
const config = () => vscode.workspace.getConfiguration("robocon");
const passwordKey = (ssid: string) => `robocon.wifi.${ssid}`;
const workspaceRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

export function activate(context: vscode.ExtensionContext): void {
  const terminal = new LogTerminal();
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "robocon.selectZoneMode";
  const dashboard = new DashboardPanel(workspaceRoot);
  let session: RunSession | undefined;
  let camera: CameraFeed | undefined;

  const refresh = () => {
    if (!session) return;
    statusBar.text = statusText(session);
    const { zone, mode } = selection();
    statusBar.tooltip = `Robot ${config().get("host", DEFAULT_HOST)} · ${zone}/${mode}. Click to change zone and mode.`;
  };
  const selection = () => ({
    zone: context.workspaceState.get<Zone>("zone", "red"),
    mode: context.workspaceState.get<Mode>("mode", "dev"),
  });

  // The comp countdown needs a redraw every second while a run is going.
  const ticker = setInterval(() => session?.state === "running" && refresh(), 1000);

  const connect = () => {
    session?.dispose();
    const endpoints = endpointsFor(config().get("host", DEFAULT_HOST));
    camera = new CameraFeed(`${endpoints.ws}/camera`);
    session = new RunSession(endpoints, {
      saveLog(text, startedAt) {
        const root = workspaceRoot();
        if (root) saveRunLog(root, text, startedAt);
      },
    });
    session.on("change", refresh);
    session.on("log", (text) => terminal.write(text));
    session.connect();
    // Rebind an open dashboard to the new robot.
    if (dashboard.isOpen) dashboard.show(session, camera);
    refresh();
    statusBar.show();
  };

  const networkConfig = async (): Promise<RobotNetworkConfig | undefined> => {
    const ssid = config().get<string>("ssid", "");
    if (!ssid) return undefined;
    return {
      ssid,
      password: (await context.secrets.get(passwordKey(ssid))) ?? "",
      mode: config().get("networkMode", "switch"),
      iface: config().get<string>("dongleInterface", "") || undefined,
    };
  };
  const network = new RobotNetwork(
    createBackend(process.platform, undefined, { homeNetwork: () => config().get<string>("homeNetwork") || undefined }),
    () => requireSession().reachable(),
    networkConfig,
  );

  const requireRoot = () => {
    const root = workspaceRoot();
    if (!root) throw new Error("Open the robot code folder first.");
    return root;
  };
  const requireSession = () => session ?? (connect(), session!);
  const guard = (fn: () => Promise<void>) => async () => {
    try {
      await fn();
    } catch (err) {
      void vscode.window.showErrorMessage(`Robocon: ${(err as Error).message}`);
    }
  };

  /** Reach the robot (joining its Wi-Fi if needed), then run `fn` against its API. */
  const withRobot = async <T>(title: string, fn: (session: RunSession) => Promise<T>): Promise<T> => {
    const active = requireSession();
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Robocon: ${title}` }, async () => {
      await network.ensureReachable();
      return fn(active);
    });
  };
  const confirm = async (message: string, action: string) => (await vscode.window.showWarningMessage(message, { modal: true }, action)) === action;
  const pickNames = async (title: string, names: string[]) => {
    if (!names.length) throw new Error(`${title}: nothing to choose from.`);
    const picked = await vscode.window.showQuickPick(names, { title, canPickMany: true });
    return picked?.length ? picked : undefined;
  };
  const pickFile = async (title: string, filters: Record<string, string[]>) =>
    (await vscode.window.showOpenDialog({ title, canSelectMany: false, filters }))?.[0]?.fsPath;
  const openOnRobot = (urlPath: string) =>
    withRobot("connecting to the robot", async (active) => {
      await vscode.env.openExternal(vscode.Uri.parse(new URL(urlPath, active.client.baseUrl).href));
    });

  /** Ask for the robot's Wi-Fi. Leaving the SSID empty means the extension never touches the network. */
  const setUpWifi = async () => {
    const ssid = await vscode.window.showInputBox({
      title: "Add Robot: Wi-Fi",
      prompt: "Robot network name (RoboConYYYY-XXXX). Leave empty to manage the network yourself.",
      value: config().get("ssid", ""),
    });
    if (ssid === undefined) return;
    await config().update("ssid", ssid, vscode.ConfigurationTarget.Global);
    if (!ssid) return;
    const password = await vscode.window.showInputBox({ title: "Add Robot: Wi-Fi", prompt: `Password for ${ssid}`, password: true });
    if (password === undefined) return;
    await context.secrets.store(passwordKey(ssid), password);
    const mode = await vscode.window.showQuickPick(
      [
        { label: "switch", description: "Use your only Wi-Fi adapter: join the robot, then go back" },
        { label: "dongle", description: "Keep a second Wi-Fi adapter connected to the robot" },
      ],
      { title: "How should this computer reach the robot?" },
    );
    if (!mode) return;
    await config().update("networkMode", mode.label, vscode.ConfigurationTarget.Global);
    if (mode.label !== "dongle") return;
    const iface = await vscode.window.showInputBox({ title: "Add Robot: Wi-Fi", prompt: "Dongle interface name (e.g. wlx00c0ca123456, Wi-Fi 2, en7)" });
    if (iface !== undefined) await config().update("dongleInterface", iface, vscode.ConfigurationTarget.Global);
  };

  context.subscriptions.push(
    statusBar,
    registerTracebackLinks(workspaceRoot),
    registerSheepHeaderSupport(),
    {
      dispose: () => {
        clearInterval(ticker);
        dashboard.dispose();
        session?.dispose();
        terminal.dispose();
      },
    },
    vscode.commands.registerCommand(
      "robocon.addRobot",
      guard(async () => {
        const host = await vscode.window.showInputBox({
          title: "Add Robot",
          prompt: "Robot hostname or IP (host:port for a fake core)",
          value: config().get("host", DEFAULT_HOST),
        });
        if (!host) return;
        await config().update("host", host, vscode.ConfigurationTarget.Global);
        await setUpWifi();
        connect();
        const ok = await session!.reachable();
        void (ok
          ? vscode.window.showInformationMessage(`Robocon: ${host} is reachable.`)
          : vscode.window.showWarningMessage(`Robocon: ${host} is not reachable yet. Check you are on the robot's network.`));
      }),
    ),
    vscode.commands.registerCommand(
      "robocon.selectZoneMode",
      guard(async () => {
        const zone = await vscode.window.showQuickPick([...ZONES], { title: "Zone" });
        if (!zone) return;
        const mode = await vscode.window.showQuickPick([...MODES], { title: "Mode" });
        if (!mode) return;
        await context.workspaceState.update("zone", zone);
        await context.workspaceState.update("mode", mode);
        refresh();
      }),
    ),
    vscode.commands.registerCommand(
      "robocon.run",
      guard(async () => {
        const root = requireRoot();
        const active = requireSession();
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Robocon: connecting to the robot" }, () =>
          network.ensureReachable(),
        );
        const { zone, mode } = selection();
        terminal.show();
        await active.start(zipWorkspace(root), zone, mode);
        // "Push and go": leave the robot's network now. Otherwise wait for Disconnect.
        if (config().get("returnAfterPush", false)) await network.release();
      }),
    ),
    vscode.commands.registerCommand("robocon.stop", guard(() => requireSession().stop())),
    vscode.commands.registerCommand("robocon.restart", guard(() => requireSession().restart())),
    vscode.commands.registerCommand("robocon.disconnect", guard(() => network.release())),
    vscode.commands.registerCommand("robocon.reattach", guard(() => network.ensureReachable())),
    vscode.commands.registerCommand("robocon.openDashboard", () => {
      requireSession();
      dashboard.show(session!, camera!);
    }),
    vscode.commands.registerCommand(
      "robocon.importProjects",
      guard(async () => {
        const root = requireRoot();
        const names = await withRobot("reading the robot's projects", (active) => robotProjects(active.client));
        const picked = await pickNames("Import projects from the robot", names);
        if (!picked) return;
        const clashes = picked.filter((name) => existsInWorkspace(root, name));
        if (clashes.length && !(await confirm(`Overwrite ${clashes.join(", ")} in this folder with the robot's copy?`, "Overwrite"))) return;
        await withRobot("importing", (active) => importProjects(active.client, root, picked));
        void vscode.window.showInformationMessage(`Robocon: imported ${picked.join(", ")}.`);
      }),
    ),
    vscode.commands.registerCommand(
      "robocon.saveProjects",
      guard(async () => {
        const root = requireRoot();
        const picked = await pickNames("Save projects to the robot", workspaceProjects(root));
        if (!picked) return;
        const onRobot = await withRobot("reading the robot's projects", (active) => robotProjects(active.client));
        const clashes = picked.filter((name) => onRobot.includes(name));
        if (clashes.length && !(await confirm(`Overwrite ${clashes.join(", ")} on the robot with the copy in this folder?`, "Overwrite"))) return;
        await withRobot("saving", (active) => saveProjects(active.client, root, picked));
        void vscode.window.showInformationMessage(`Robocon: saved ${picked.join(", ")} to the robot.`);
      }),
    ),
    vscode.commands.registerCommand("robocon.openDocs", guard(() => openOnRobot("/docs/"))),
    vscode.commands.registerCommand("robocon.openRulebook", guard(() => openOnRobot("/docs/assets/Rulebook.pdf"))),
    vscode.commands.registerCommand(
      "robocon.uploadTeamImage",
      guard(async () => {
        const file = await pickFile("Team image (JPEG, 640x480 recommended)", { Images: ["jpg", "jpeg", "png"] });
        if (!file) return;
        const type = path.extname(file).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
        await withRobot("uploading the team image", (active) => active.client.uploadTeamImage(path.basename(file), readFileSync(file), type));
        void vscode.window.showInformationMessage("Robocon: team image uploaded.");
      }),
    ),
    vscode.commands.registerCommand(
      "robocon.uploadPatch",
      guard(async () => {
        const file = await pickFile("Patch zip", { "Patch zip": ["zip"] });
        if (!file) return;
        if (!(await confirm(`Apply ${path.basename(file)} to the robot? A patch runs on the robot and changes its software.`, "Apply patch"))) return;
        await withRobot("uploading the patch", (active) => active.client.uploadPatch(readFileSync(file)));
        void vscode.window.showInformationMessage("Robocon: patch uploaded.");
      }),
    ),
    vscode.commands.registerCommand("robocon.showLog", () => terminal.show()),
  );

  connect();
}

export function deactivate(): void {}

import * as vscode from "vscode";
import { saveRunLog } from "./run/logs";
import { RunSession } from "./run/session";
import { zipWorkspace } from "./run/zip";
import { endpointsFor, MODES, ZONES, type Mode, type Zone } from "./shepherd/client";
import { LogTerminal } from "./ui/logTerminal";
import { statusText } from "./ui/statusText";

const DEFAULT_HOST = "robot.local";
const config = () => vscode.workspace.getConfiguration("robocon");
const workspaceRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

export function activate(context: vscode.ExtensionContext): void {
  const terminal = new LogTerminal();
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "robocon.selectZoneMode";
  let session: RunSession | undefined;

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
    session = new RunSession(endpointsFor(config().get("host", DEFAULT_HOST)), {
      saveLog(text, startedAt) {
        const root = workspaceRoot();
        if (root) saveRunLog(root, text, startedAt);
      },
    });
    session.on("change", refresh);
    session.on("log", (text) => terminal.write(text));
    session.connect();
    refresh();
    statusBar.show();
  };

  const requireSession = () => session ?? (connect(), session!);
  const guard = (fn: () => Promise<void>) => async () => {
    try {
      await fn();
    } catch (err) {
      void vscode.window.showErrorMessage(`Robocon: ${(err as Error).message}`);
    }
  };

  context.subscriptions.push(
    statusBar,
    { dispose: () => (clearInterval(ticker), session?.dispose(), terminal.dispose()) },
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
        const root = workspaceRoot();
        if (!root) throw new Error("Open the robot code folder first.");
        const active = requireSession();
        if (!(await active.reachable())) throw new Error("Robot is not reachable. Run “Robocon: Add Robot” or check your network.");
        const { zone, mode } = selection();
        terminal.show();
        await active.start(zipWorkspace(root), zone, mode);
      }),
    ),
    vscode.commands.registerCommand("robocon.stop", guard(() => requireSession().stop())),
    vscode.commands.registerCommand("robocon.restart", guard(() => requireSession().restart())),
    vscode.commands.registerCommand("robocon.showLog", () => terminal.show()),
  );

  connect();
}

export function deactivate(): void {}

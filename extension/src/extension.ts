import { readFileSync } from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import { refreshShims, setUpForAgents } from "./agent/setup";
import { docsSource, onlineDocsUrl, robotDocsPath, RULEBOOK, type DocsPage } from "./docs/docs";
import { createBackend } from "./network/backend";
import { RobotNetwork, type RobotNetworkConfig } from "./network/robotNetwork";
import { CameraFeed } from "./run/camera";
import { saveRunLog } from "./run/logs";
import { compareProjects, existsInWorkspace, importProjects, robotProjects, saveProjects, workspaceProjects, type ProjectStatus } from "./projects/sync";
import { RunSession } from "./run/session";
import { zipWorkspace } from "./run/zip";
import { endpointsFor, MODES, ZONES, type Mode, type Zone } from "./shepherd/client";
import { DashboardPanel } from "./ui/dashboardPanel";
import { registerRobotLint } from "./ui/robotLintSupport";
import { registerSheepHeaderSupport } from "./ui/sheepHeaderSupport";
import { registerTypeHints } from "./ui/typeHintsSupport";
import { LogTerminal } from "./ui/logTerminal";
import { sidebarModel, type SidebarRequest } from "./ui/sidebar/model";
import { SidebarView } from "./ui/sidebar/sidebarView";
import { statusText } from "./ui/statusText";
import { registerTracebackLinks } from "./ui/tracebackLinks";

const DEFAULT_HOST = "robot.local";
const config = () => vscode.workspace.getConfiguration("robocon");
const passwordKey = (ssid: string) => `robocon.wifi.${ssid}`;
const workspaceRoot = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
/** The bundled command line, run by VS Code's own Node (`ELECTRON_RUN_AS_NODE`). */
const cliLocation = (context: vscode.ExtensionContext) => ({ node: process.execPath, cli: path.join(context.extensionPath, "out", "cli.js") });

export function activate(context: vscode.ExtensionContext): void {
  const terminal = new LogTerminal();
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = `${SidebarView.id}.focus`;
  const dashboard = new DashboardPanel(context.extensionUri, workspaceRoot);
  const sidebar = new SidebarView(context.extensionUri, (request) => void handleSidebar(request));
  let session: RunSession | undefined;
  let camera: CameraFeed | undefined;
  /** The file the last run started from, when it wasn't main.py. Tracebacks name it main.py. */
  let runEntry: string | undefined;
  /** The last Python file focused in the editor, relative to the workspace, unless it is main.py. */
  let activeFile: string | undefined;
  const trackEditor = (editor: vscode.TextEditor | undefined) => {
    // Focusing the dashboard or another webview clears the active editor; keep the last file then.
    if (!editor) return;
    activeFile = runnableFile(editor.document.uri);
    refresh();
  };
  /** `uri` relative to the workspace, if it is a Python file in it other than main.py. */
  const runnableFile = (uri: vscode.Uri) => {
    const root = workspaceRoot();
    if (!root || uri.scheme !== "file" || !uri.fsPath.endsWith(".py")) return undefined;
    const relative = path.relative(root, uri.fsPath);
    return relative.startsWith("..") || path.isAbsolute(relative) || relative === "main.py" ? undefined : relative.split(path.sep).join("/");
  };
  /** The workspace's projects compared with the robot's, from the last time it was reachable. */
  let projects: ProjectStatus[] | undefined;

  const refreshStatusBar = () => {
    if (!session) return;
    statusBar.text = statusText(session);
    const { zone, mode } = selection();
    statusBar.tooltip = `Robot ${config().get("host", DEFAULT_HOST)} · ${zone}/${mode}. Click to open the Robocon sidebar.`;
  };
  const refresh = () => {
    if (!session) return;
    refreshStatusBar();
    const host = config().get("host", DEFAULT_HOST);
    const ssid = config().get<string>("ssid", "");
    const explicitHost = config().inspect<string>("host");
    sidebar.update(
      sidebarModel({
        configured: !!(explicitHost?.globalValue ?? explicitHost?.workspaceValue ?? explicitHost?.workspaceFolderValue) || !!ssid || session.isConnected,
        host,
        ssid,
        networkMode: config().get("networkMode", "switch"),
        connected: session.isConnected,
        returnTo: network.returnNetwork,
        docsFromRobot: network.switched,
        state: session.state,
        offline: session.offline,
        hardware: session.hardware,
        run: session.run,
        ...selection(),
        returnAfterPush: config().get("returnAfterPush", false),
        activeFile,
        log: session.recentLog(6),
        projects,
      }),
    );
  };
  const selection = () => ({
    zone: context.workspaceState.get<Zone>("zone", "red"),
    mode: context.workspaceState.get<Mode>("mode", "dev"),
  });

  // The comp countdown needs a redraw every second while a run is going. The sidebar ticks its own timer.
  const ticker = setInterval(() => session?.state === "running" && refreshStatusBar(), 1000);
  // Log lines can arrive many times a second; the sidebar only shows the last few.
  let logRefresh: NodeJS.Timeout | undefined;
  const refreshSoon = () => {
    logRefresh ??= setTimeout(() => ((logRefresh = undefined), refresh()), 250);
  };

  /** Compare the workspace's projects with the robot's, if the robot answers. */
  const refreshProjects = async (active: RunSession) => {
    const root = workspaceRoot();
    if (!root) return;
    projects = await compareProjects(active.client, root);
    refresh();
  };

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
    projects = undefined;
    const active = session;
    let wasConnected = false;
    session.on("change", () => {
      // Compare projects each time the robot comes back, so the list is never older than the connection.
      if (active.isConnected && !wasConnected) refreshProjects(active).catch(() => {});
      wasConnected = active.isConnected;
      refresh();
    });
    session.on("log", (text) => {
      terminal.write(text);
      refreshSoon();
    });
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
  const guard = <A extends unknown[]>(fn: (...args: A) => Promise<void>) => async (...args: A) => {
    try {
      await fn(...args);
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
  const handleSidebar = guard(async (request: SidebarRequest) => {
    switch (request.type) {
      case "command":
        return void (await vscode.commands.executeCommand(request.command));
      case "zone":
      case "mode":
        await context.workspaceState.update(request.type, request.type === "zone" ? request.zone : request.mode);
        return refresh();
      case "returnAfterPush":
        return config().update("returnAfterPush", request.value, vscode.ConfigurationTarget.Global);
      case "refreshProjects":
        return withRobot("comparing projects", refreshProjects);
    }
  });
  /** Upload the workspace and start it. With `entry`, the robot runs that file instead of main.py. */
  const runOnRobot = async (entry?: string) => {
    const root = requireRoot();
    const active = requireSession();
    const zip = zipWorkspace(root, entry);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Robocon: connecting to the robot" }, () =>
      network.ensureReachable(),
    );
    const { zone, mode } = selection();
    terminal.show();
    runEntry = entry;
    await active.start(zip, zone, mode);
    // "Push and go": leave the robot's network now. Otherwise wait for Disconnect.
    if (config().get("returnAfterPush", false)) await network.release();
  };
  const confirm = async (message: string, action: string) => (await vscode.window.showWarningMessage(message, { modal: true }, action)) === action;
  const pickNames = async (title: string, names: string[]) => {
    if (!names.length) throw new Error(`${title}: nothing to choose from.`);
    const picked = await vscode.window.showQuickPick(names, { title, canPickMany: true });
    return picked?.length ? picked : undefined;
  };
  const pickFile = async (title: string, filters: Record<string, string[]>) =>
    (await vscode.window.showOpenDialog({ title, canSelectMany: false, filters }))?.[0]?.fsPath;
  /** Open a docs page online, or the robot's copy of it when the robot's Wi-Fi is the only network. */
  const openDocsPage = async (page: DocsPage) => {
    const source = docsSource({ switched: network.switched, currentSsid: await network.currentNetwork(), robotSsid: config().get<string>("ssid") || undefined });
    if (source === "online") {
      await vscode.env.openExternal(vscode.Uri.parse(onlineDocsUrl(page)));
      return;
    }
    await withRobot("opening the robot's copy of the docs", async (active) => {
      await vscode.env.openExternal(vscode.Uri.parse(new URL(robotDocsPath(page), active.client.baseUrl).href));
    });
  };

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
    registerTracebackLinks(workspaceRoot, () => runEntry),
    vscode.window.onDidChangeActiveTextEditor(trackEditor),
    registerSheepHeaderSupport(),
    registerRobotLint(workspaceRoot),
    registerTypeHints(context),
    vscode.window.registerWebviewViewProvider(SidebarView.id, sidebar),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("robocon") && refresh()),
    {
      dispose: () => {
        clearInterval(ticker);
        clearTimeout(logRefresh);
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
    vscode.commands.registerCommand("robocon.run", guard(() => runOnRobot())),
    vscode.commands.registerCommand(
      "robocon.runFile",
      // From the editor's run menu VS Code passes the file; from the sidebar or palette it is the last Python file in focus.
      guard(async (uri?: vscode.Uri) => {
        const file = uri ? runnableFile(uri) : activeFile;
        if (uri && !file && path.basename(uri.fsPath) !== "main.py") throw new Error("Run This File only runs Python files in the open folder.");
        if (!uri && !file) throw new Error("Open a Python file other than main.py first.");
        await runOnRobot(file);
      }),
    ),
    vscode.commands.registerCommand("robocon.stop", guard(() => withRobot("stopping", (active) => active.stop()))),
    vscode.commands.registerCommand("robocon.restart", guard(() => withRobot("restarting", (active) => active.restart()))),
    vscode.commands.registerCommand(
      "robocon.disconnect",
      guard(async () => {
        await network.release();
        refresh();
      }),
    ),
    vscode.commands.registerCommand(
      "robocon.reattach",
      guard(async () => {
        await withRobot("joining the robot", async () => {});
        refresh();
      }),
    ),
    vscode.commands.registerCommand("robocon.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${context.extension.id}`),
    ),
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
        await withRobot("importing", async (active) => {
          await importProjects(active.client, root, picked);
          await refreshProjects(active);
        });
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
        await withRobot("saving", async (active) => {
          await saveProjects(active.client, root, picked);
          await refreshProjects(active);
        });
        void vscode.window.showInformationMessage(`Robocon: saved ${picked.join(", ")} to the robot.`);
      }),
    ),
    vscode.commands.registerCommand("robocon.openDocs", guard(() => openDocsPage(""))),
    vscode.commands.registerCommand("robocon.openRulebook", guard(() => openDocsPage(RULEBOOK))),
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
    vscode.commands.registerCommand(
      "robocon.setUpAgents",
      guard(async () => {
        const root = requireRoot();
        const written = setUpForAgents(root, cliLocation(context));
        const open = "Open AGENTS.md";
        const choice = await vscode.window.showInformationMessage(
          `Robocon: coding agents can now run .robocon/bin/robocon in this folder. Wrote ${written.join(", ")}.`,
          open,
        );
        if (choice === open) await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "AGENTS.md")));
      }),
    ),
  );

  // The shim names this copy of the extension, which moves when it updates.
  const root = workspaceRoot();
  if (root) {
    try {
      refreshShims(root, cliLocation(context));
    } catch {
      /* a read-only folder: the old shim stays */
    }
  }

  connect();
  trackEditor(vscode.window.activeTextEditor);
}

export function deactivate(): void {}

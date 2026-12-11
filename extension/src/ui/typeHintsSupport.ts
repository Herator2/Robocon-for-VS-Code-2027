import * as vscode from "vscode";
import { isOurStubPath, looksLikeRobotCode, STUBS_FOLDER, withoutStubPath, withStubPath } from "../editor/typeHints";

type Choice = "ask" | "on" | "off";

const PYTHON_EXTENSIONS = ["ms-python.vscode-pylance", "ms-python.python"];
const ASKED_KEY = "robocon.typeHints.asked";
const NUDGED_KEY = "robocon.typeHints.nudgedPython";

/**
 * Completions, hover docs and type checking for the `robocon` library, through Pylance.
 *
 * The extension ships `.pyi` stubs. They are copied to the extension's global storage (a path that
 * survives updates) and that path is added to the workspace's `python.analysis.extraPaths`, after
 * asking once. Turning it off removes the path again; the user's own entries are never touched.
 */
export function registerTypeHints(context: vscode.ExtensionContext): vscode.Disposable {
  const storageName = context.globalStorageUri.path.split("/").pop() ?? "";
  const isOurs = (entry: string) => isOurStubPath(entry, storageName);
  const stubsUri = vscode.Uri.joinPath(context.globalStorageUri, STUBS_FOLDER);
  const folder = () => vscode.workspace.workspaceFolders?.[0];
  const choice = () => vscode.workspace.getConfiguration("robocon", folder()?.uri).get<Choice>("typeHints", "ask");
  const pythonInstalled = () => PYTHON_EXTENSIONS.some((id) => vscode.extensions.getExtension(id));
  let stubsCopied = false;
  let asking = false;

  const setChoice = (value: Choice) => {
    const target = folder();
    if (!target) return Promise.resolve();
    return vscode.workspace.getConfiguration("robocon", target.uri).update("typeHints", value, vscode.ConfigurationTarget.WorkspaceFolder);
  };

  /** Refresh the stub copy, so it always matches this version of the extension. */
  const copyStubs = async () => {
    if (stubsCopied) return;
    await vscode.workspace.fs.createDirectory(context.globalStorageUri);
    try {
      await vscode.workspace.fs.delete(stubsUri, { recursive: true, useTrash: false });
    } catch {
      // Not there yet.
    }
    await vscode.workspace.fs.copy(vscode.Uri.joinPath(context.extensionUri, STUBS_FOLDER), stubsUri, { overwrite: true });
    stubsCopied = true;
  };

  /** Change the workspace's extraPaths, if the Python extension that owns the setting is installed. */
  const updateExtraPaths = async (target: vscode.WorkspaceFolder, change: (entries: readonly string[]) => string[] | undefined) => {
    if (!pythonInstalled()) return;
    const analysis = vscode.workspace.getConfiguration("python.analysis", target.uri);
    const current = analysis.inspect<string[]>("extraPaths")?.workspaceFolderValue ?? [];
    const next = change(current);
    if (next) await analysis.update("extraPaths", next.length ? next : undefined, vscode.ConfigurationTarget.WorkspaceFolder);
  };

  const nudgePython = async () => {
    if (pythonInstalled() || context.globalState.get(NUDGED_KEY)) return;
    await context.globalState.update(NUDGED_KEY, true);
    const install = "Show Python Extension";
    const picked = await vscode.window.showInformationMessage("Robocon code completion needs Microsoft's Python extension (Pylance).", install);
    if (picked === install) await vscode.commands.executeCommand("extension.open", "ms-python.python");
  };

  const ask = async () => {
    if (asking || context.workspaceState.get(ASKED_KEY)) return;
    asking = true;
    try {
      const on = "Turn On";
      const later = "Not Now";
      const never = "Never";
      const picked = await vscode.window.showInformationMessage(
        "Turn on code completion and checking for the robocon library in this workspace? This adds the extension's robocon type hints to python.analysis.extraPaths in .vscode/settings.json.",
        on,
        later,
        never,
      );
      if (picked === on) await setChoice("on");
      else if (picked === never) await setChoice("off");
      else if (picked === later) await context.workspaceState.update(ASKED_KEY, true);
    } finally {
      asking = false;
    }
  };

  /** True if any Python file in the workspace looks like robot code. */
  const isRobotProject = async () => {
    const files = await vscode.workspace.findFiles("**/*.py", "**/{node_modules,.venv,venv,.git,__pycache__}/**", 100);
    for (const file of files) {
      try {
        if (looksLikeRobotCode(new TextDecoder().decode(await vscode.workspace.fs.readFile(file)))) return true;
      } catch {
        // Unreadable: skip it.
      }
    }
    return false;
  };

  const sync = async () => {
    const target = folder();
    if (!target) return;
    const setting = choice();
    if (setting === "off") return updateExtraPaths(target, (entries) => withoutStubPath(entries, isOurs));
    if (setting === "on") {
      await copyStubs();
      await updateExtraPaths(target, (entries) => withStubPath(entries, stubsUri.fsPath, isOurs));
      return nudgePython();
    }
    if (await isRobotProject()) await ask();
  };

  // One sync at a time: settings writes from two at once could interleave.
  let queue = Promise.resolve();
  const syncSoon = () => {
    queue = queue.then(sync).catch((err: unknown) => {
      void vscode.window.showWarningMessage(`Robocon type hints: ${err instanceof Error ? err.message : String(err)}`);
    });
  };

  syncSoon();
  return vscode.Disposable.from(
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("robocon.typeHints") && syncSoon()),
    vscode.workspace.onDidChangeWorkspaceFolders(syncSoon),
    // The extraPaths setting only exists once the Python extension is installed.
    vscode.extensions.onDidChange(syncSoon),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (doc.languageId === "python" && choice() === "ask" && looksLikeRobotCode(doc.getText())) void ask();
    }),
    vscode.commands.registerCommand("robocon.enableTypeHints", async () => {
      await setChoice("on");
      syncSoon();
    }),
    vscode.commands.registerCommand("robocon.disableTypeHints", async () => {
      await setChoice("off");
      syncSoon();
    }),
  );
}

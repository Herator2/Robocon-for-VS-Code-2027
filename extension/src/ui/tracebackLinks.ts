import * as vscode from "vscode";
import { findTracebackRefs, workspaceFile } from "../run/logParse";

export const LOG_TERMINAL_NAME = "Robocon Log";

interface TracebackLink extends vscode.TerminalLink {
  path: string;
  line: number;
}

/** Make `File "/var/shepherd/usercode/current/x.py", line N` in the log terminal open the workspace's x.py at line N. */
export function registerTracebackLinks(workspaceRoot: () => string | undefined, runEntry: () => string | undefined): vscode.Disposable {
  return vscode.window.registerTerminalLinkProvider({
    provideTerminalLinks(context): TracebackLink[] {
      const root = workspaceRoot();
      if (!root || context.terminal.name !== LOG_TERMINAL_NAME) return [];
      return findTracebackRefs(context.line).flatMap((ref) => {
        const file = workspaceFile(root, ref.file, runEntry());
        return file ? [{ startIndex: ref.startIndex, length: ref.length, tooltip: `Open ${ref.file}:${ref.line}`, path: file, line: ref.line }] : [];
      });
    },
    async handleTerminalLink(terminalLink) {
      const link = terminalLink as TracebackLink;
      try {
        const doc = await vscode.workspace.openTextDocument(link.path);
        const at = new vscode.Position(Math.max(0, link.line - 1), 0);
        await vscode.window.showTextDocument(doc, { selection: new vscode.Range(at, at) });
      } catch {
        void vscode.window.showWarningMessage(`Robocon: ${link.path} is not in this workspace.`);
      }
    },
  });
}

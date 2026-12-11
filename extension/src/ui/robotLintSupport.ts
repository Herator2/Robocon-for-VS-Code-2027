import { readdirSync } from "node:fs";
import * as vscode from "vscode";
import { lintRobotCode, type Fix, type LintProblem, type Severity } from "../editor/robotLint";

const SEVERITY: Record<Severity, vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
};

/** Top-level modules and packages in the workspace, which are uploaded with the code. */
function localModules(root: string): Set<string> {
  try {
    return new Set(readdirSync(root, { withFileTypes: true }).map((e) => (e.isDirectory() ? e.name : e.name.replace(/\.py$/, ""))));
  } catch {
    return new Set();
  }
}

const keyOf = (range: vscode.Range, code: string) => `${range.start.line}:${range.start.character}:${range.end.line}:${range.end.character}:${code}`;
const codeOf = (d: vscode.Diagnostic) => (typeof d.code === "object" ? String(d.code.value) : String(d.code));

/** Problem markers and quick fixes for mistakes in robot code that would only show up on the robot. */
export function registerRobotLint(workspaceRoot: () => string | undefined): vscode.Disposable {
  const diagnostics = vscode.languages.createDiagnosticCollection("robocon-code");
  const fixes = new Map<string, Map<string, Fix>>();

  const check = (doc: vscode.TextDocument) => {
    if (doc.languageId !== "python" || (doc.uri.scheme !== "file" && doc.uri.scheme !== "untitled")) return;
    const root = workspaceRoot();
    const inWorkspace = !!root && doc.uri.scheme === "file" && vscode.workspace.getWorkspaceFolder(doc.uri) !== undefined;
    const lines = Array.from({ length: doc.lineCount }, (_, i) => doc.lineAt(i).text);
    const problems = lintRobotCode(lines, { localModules: inWorkspace ? localModules(root) : undefined });
    const docFixes = new Map<string, Fix>();
    diagnostics.set(
      doc.uri,
      problems.map((p: LintProblem) => {
        const range = new vscode.Range(p.line, p.start, p.line, p.end);
        const d = new vscode.Diagnostic(range, p.message, SEVERITY[p.severity]);
        d.source = "Robocon";
        d.code = { value: p.code, target: vscode.Uri.parse(p.docs) };
        if (p.fix) docFixes.set(keyOf(range, p.code), p.fix);
        return d;
      }),
    );
    fixes.set(doc.uri.toString(), docFixes);
  };

  const toWorkspaceEdit = (doc: vscode.TextDocument, fix: Fix) => {
    const edit = new vscode.WorkspaceEdit();
    const position = (line: number, character: number) => {
      if (line >= doc.lineCount) return doc.lineAt(doc.lineCount - 1).range.end;
      const length = doc.lineAt(line).text.length;
      // Past the end of a line means its line break too.
      return character > length ? (line + 1 < doc.lineCount ? new vscode.Position(line + 1, 0) : doc.lineAt(line).range.end) : new vscode.Position(line, character);
    };
    for (const e of fix.edits) {
      const text = e.line >= doc.lineCount && e.text.endsWith("\n") ? `\n${e.text.slice(0, -1)}` : e.text;
      edit.replace(doc.uri, new vscode.Range(position(e.line, e.start), position(e.line, e.end)), text);
    }
    return edit;
  };

  vscode.workspace.textDocuments.forEach(check);
  return vscode.Disposable.from(
    diagnostics,
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidChangeTextDocument((e) => check(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      diagnostics.delete(doc.uri);
      fixes.delete(doc.uri.toString());
    }),
    vscode.languages.registerCodeActionsProvider(
      "python",
      {
        provideCodeActions(doc, _range, context) {
          const docFixes = fixes.get(doc.uri.toString());
          if (!docFixes) return [];
          const seen = new Set<Fix>();
          return context.diagnostics.flatMap((d) => {
            const fix = d.source === "Robocon" ? docFixes.get(keyOf(d.range, codeOf(d))) : undefined;
            if (!fix || seen.has(fix)) return [];
            seen.add(fix);
            const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
            action.diagnostics = [d];
            action.isPreferred = true;
            action.edit = toWorkspaceEdit(doc, fix);
            return [action];
          });
        },
      },
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
    ),
  );
}

import * as vscode from "vscode";
import { checkHeaders, describeKey, parseHeaderLine } from "../editor/sheepHeader";

/** Hover help and problem markers for `#::sheep:` lines in Python files. */
export function registerSheepHeaderSupport(): vscode.Disposable {
  const diagnostics = vscode.languages.createDiagnosticCollection("robocon-headers");
  const check = (doc: vscode.TextDocument) => {
    if (doc.languageId !== "python") return;
    const lines = Array.from({ length: doc.lineCount }, (_, i) => doc.lineAt(i).text);
    diagnostics.set(
      doc.uri,
      checkHeaders(lines).map(({ line, message }) => new vscode.Diagnostic(doc.lineAt(line).range, message, vscode.DiagnosticSeverity.Warning)),
    );
  };
  vscode.workspace.textDocuments.forEach(check);
  return vscode.Disposable.from(
    diagnostics,
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidChangeTextDocument((e) => check(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => diagnostics.delete(doc.uri)),
    vscode.languages.registerHoverProvider("python", {
      provideHover(doc, position) {
        const header = parseHeaderLine(doc.lineAt(position.line).text);
        const help = header && describeKey(header.key);
        return help ? new vscode.Hover(new vscode.MarkdownString(help)) : undefined;
      },
    }),
  );
}

import * as vscode from "vscode";
import { checkHeaders, describeKey, headerCompletions, parseHeaderLine } from "../editor/sheepHeader";

/** Completions, hover help and problem markers for `#::sheep:` lines in Python files. */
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
    vscode.languages.registerCompletionItemProvider(
      "python",
      {
        provideCompletionItems(doc, position) {
          const before = Array.from({ length: position.line }, (_, i) => doc.lineAt(i).text);
          const typed = doc.lineAt(position.line).text.slice(0, position.character);
          const word = doc.getWordRangeAtPosition(position, /\w+/);
          return headerCompletions(before, typed).map(({ label, detail }) => {
            const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Property);
            item.detail = detail;
            if (word) item.range = word;
            // Keys go on to their value.
            if (/^#::sheep:\w*$/.test(typed)) item.insertText = `${label}:`;
            if (/^#::sheep:\w*$/.test(typed) && label.startsWith("enable_")) item.command = { command: "editor.action.triggerSuggest", title: "Pick a value" };
            return item;
          });
        },
      },
      ":",
    ),
    vscode.languages.registerHoverProvider("python", {
      provideHover(doc, position) {
        const header = parseHeaderLine(doc.lineAt(position.line).text);
        const help = header && describeKey(header.key);
        return help ? new vscode.Hover(new vscode.MarkdownString(help)) : undefined;
      },
    }),
  );
}

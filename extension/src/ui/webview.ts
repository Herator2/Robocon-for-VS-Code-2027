import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

/** Where the webviews' scripts and styles live. */
export const mediaRoot = (extensionUri: vscode.Uri) => vscode.Uri.joinPath(extensionUri, "media");

export const webviewOptions = (extensionUri: vscode.Uri): vscode.WebviewOptions => ({
  enableScripts: true,
  localResourceRoots: [mediaRoot(extensionUri)],
});

/** A page that loads `base.css`, the view's own stylesheet and script from `media/`, and nothing else. */
export function webviewPage(webview: vscode.Webview, extensionUri: vscode.Uri, name: string, body: string): string {
  const nonce = randomBytes(16).toString("base64");
  const asset = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot(extensionUri), file)).toString();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src data:; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${asset("base.css")}">
<link rel="stylesheet" href="${asset(`${name}.css`)}">
</head><body>
${body}
<script nonce="${nonce}" src="${asset(`${name}.js`)}"></script>
</body></html>`;
}

export const icon = (body: string, extra = "") => `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"${extra}>${body}</svg>`;
/** Line icons, 16 px, drawn in the text colour. Shared by the sidebar and the dashboard. */
export const ICONS = {
  chevron: icon('<path d="M4.5 6.5L8 10l3.5-3.5"/>', ' data-chevron=""'),
  robot: icon('<rect x="2.5" y="5" width="11" height="8.5" rx="2"/><path d="M8 5V2.5M5.5 10.5h5"/>'),
  plus: icon('<path d="M8 3v10M3 8h10"/>'),
  disconnect: icon('<path d="M2 6a9 9 0 0 1 12 0M4.5 8.5a5 5 0 0 1 7 0M7 11a1.5 1.5 0 0 1 2 0M2 2l12 12"/>'),
  reattach: icon('<path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1"/>'),
  play: icon('<path class="fill" d="M4.5 2.8v10.4L13 8z"/>'),
  stop: icon('<rect class="fill stop" x="3.5" y="3.5" width="9" height="9" rx="1.5"/>'),
  restart: icon('<path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5V5h2.5"/>'),
  terminal: icon('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M4.5 6.5l2 1.5-2 1.5M8 10h3"/>'),
  pulse: icon('<path d="M1.5 8.5h3l1.5-4 3 7 1.5-3h4"/>'),
  download: icon('<path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10"/>'),
  upload: icon('<path d="M8 10.5v-8M4.5 6L8 2.5 11.5 6M3 13.5h10"/>'),
  image: icon('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><circle cx="5.5" cy="6" r="1.2"/><path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3"/>'),
  patch: icon('<path d="M8 1.5l5.5 3v7L8 14.5l-5.5-3v-7zM2.5 4.5L8 7.5l5.5-3M8 7.5v7"/>', ' data-tone="warn"'),
  book: icon('<path d="M2.5 3h4A1.5 1.5 0 0 1 8 4.5v9A1.5 1.5 0 0 0 6.5 12h-4zM13.5 3h-4A1.5 1.5 0 0 0 8 4.5v9a1.5 1.5 0 0 1 1.5-1.5h4z"/>'),
  rulebook: icon('<path d="M4 1.5h5.5L12.5 4.5v10h-8.5zM9.5 1.5v3h3M6 8h4.5M6 10.5h4.5"/>'),
  external: icon('<path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/>', ' data-trailing=""'),
  refresh: icon('<path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5V5h2.5"/>'),
  camera: icon('<path d="M2 5h2.5L6 3h4l1.5 2H14v8H2z"/><circle cx="8" cy="8.8" r="2.4"/>'),
  record: icon('<circle class="fill rec" cx="8" cy="8" r="4.5"/>'),
  check: icon('<path d="M3 8.5l3 3 7-7"/>'),
  warning: icon('<path d="M8 2l6.5 11.5h-13zM8 6.5v3.5M8 12h.01"/>'),
  file: icon('<path d="M4 1.5h5.5L12.5 4.5v10h-8.5z"/>', ' data-tone="info"'),
};

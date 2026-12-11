import * as vscode from "vscode";
import { ICONS, webviewOptions, webviewPage } from "../webview";
import { parseRequest, type SidebarModel, type SidebarRequest } from "./model";

/** The Robocon view in the secondary side bar: every command, the robot's state and the run controls. */
export class SidebarView implements vscode.WebviewViewProvider {
  static readonly id = "robocon.sidebar";
  private view?: vscode.WebviewView;
  private model?: SidebarModel;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onRequest: (request: SidebarRequest) => void,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = webviewOptions(this.extensionUri);
    view.webview.html = webviewPage(view.webview, this.extensionUri, "sidebar", body);
    // The page sends "ready" each time it loads, including after being hidden and shown again.
    view.webview.onDidReceiveMessage((message: unknown) => {
      if ((message as { type?: unknown })?.type === "ready") return this.post();
      const request = parseRequest(message);
      if (request) this.onRequest(request);
    });
    view.onDidDispose(() => (this.view = undefined));
  }

  update(model: SidebarModel): void {
    this.model = model;
    this.post();
  }

  private post(): void {
    if (this.view && this.model) void this.view.webview.postMessage({ type: "model", model: this.model });
  }
}

const section = (id: string, title: string, body: string, summary = "") =>
  `<details class="section" id="sec-${id}" open><summary>${ICONS.chevron}<span class="title">${title}</span>${summary}</summary><div class="body">${body}</div></details>`;

const action = (command: string, iconSvg: string, label: string, detail: string, trailing = "") =>
  `<button class="action" data-command="${command}">${iconSvg}<span class="text"><span class="label">${label}</span><span class="detail">${detail}</span></span>${trailing}</button>`;

const body = `<main id="app" hidden>
<div class="banner" id="banner" role="status" hidden>${ICONS.disconnect}<span id="banner-text"></span></div>
${section(
  "robot",
  "Robot",
  `<div class="welcome" id="welcome" hidden>
  <div class="welcome-icon">${ICONS.robot}</div>
  <h2>No robot yet</h2>
  <p>Add your BrainBox once and the extension remembers it. You'll need the robot's Wi-Fi name (it looks like RoboCon2027-A4F2) and its password.</p>
  <button class="button primary" data-command="robocon.addRobot">${ICONS.plus}Add Robot</button>
  <p>Got a second Wi-Fi dongle? Pick <strong>dongle</strong> during setup and stay on your own internet the whole time.</p>
</div>
<div class="stack" id="robot-details">
  <button class="robot-card" data-command="robocon.addRobot" title="Change the robot's address or Wi-Fi">
    <span class="robot-icon">${ICONS.robot}<span class="dot" id="robot-dot"></span></span>
    <span class="text"><span class="label strong" id="robot-name"></span><span class="detail" id="robot-detail"></span></span>
    ${ICONS.chevron}
  </button>
  <div class="status-line"><span id="robot-status"></span><span class="detail" id="robot-status-detail"></span></div>
  <div class="chips" id="chips"></div>
  <div class="row">
    <button class="button" id="disconnect" data-command="robocon.disconnect">${ICONS.disconnect}Disconnect</button>
    <button class="button" id="reattach" data-command="robocon.reattach">${ICONS.reattach}Reattach</button>
  </div>
</div>`,
)}
<div id="robot-sections">
${section(
  "run",
  "Run",
  `<div class="field"><span class="field-label" id="zone-label">Zone</span>
  <div class="segmented four" role="group" aria-labelledby="zone-label">${["red", "yellow", "green", "blue"]
    .map((z) => `<button data-zone="${z}" aria-pressed="false"><span class="zone-dot" data-zone-color="${z}"></span>${z[0]!.toUpperCase()}${z.slice(1)}</button>`)
    .join("")}</div></div>
<div class="field"><span class="field-label" id="mode-label">Mode</span>
  <div class="segmented two" role="group" aria-labelledby="mode-label"><button data-mode="dev" aria-pressed="false">Development</button><button data-mode="comp" aria-pressed="false">Competition</button></div></div>
<div class="card run-state">
  <div class="steps" id="steps">${["Init", "Ready", "Running", "Post-run"].map((s, i) => `<span data-step="${i}">${s}</span>`).join("")}</div>
  <div class="timer-row"><span class="timer" id="timer"></span><span class="detail" id="caption"></span></div>
  <div class="progress" id="progress" hidden><div id="progress-bar"></div></div>
</div>
<button class="button primary tall" data-command="robocon.run">${ICONS.play}<span id="run-label">Run</span></button>
<label class="check"><input type="checkbox" id="save-before-run"><span>Save all files before running</span></label>
<button class="button" id="run-file" data-command="robocon.runFile" title="Run the open file on the robot instead of main.py" hidden>${ICONS.play}<span id="run-file-label"></span></button>
<div class="row">
  <button class="button" id="stop" data-command="robocon.stop">${ICONS.stop}Stop</button>
  <button class="button" data-command="robocon.restart">${ICONS.restart}Restart</button>
</div>
<label class="check" id="return-row"><input type="checkbox" id="return-after-push"><span>Go back to your own Wi-Fi as soon as the code is running</span></label>`,
  '<span class="summary" id="run-badge"></span>',
)}
${section(
  "output",
  "Output",
  `<button class="card log" data-command="robocon.showLog" title="Open the full log"><span id="log"></span></button>
${action("robocon.showLog", ICONS.terminal, "Show Log", "Full run log, saved to .robocon/logs")}
${action("robocon.openDashboard", ICONS.pulse, "Open Dashboard", "Hardware, plots and camera")}`,
)}
${section(
  "projects",
  "Projects",
  `<div class="files" id="files"></div>
<p class="detail" id="files-empty"></p>
<p class="detail">main.py isn't stored here; Run always pushes it.</p>
<div class="row">
  <button class="button" data-command="robocon.importProjects">${ICONS.download}Import</button>
  <button class="button" data-command="robocon.saveProjects">${ICONS.upload}Save to Robot</button>
</div>`,
  `<span class="summary" id="projects-summary"></span><button class="icon-button" id="refresh-projects" title="Compare with the robot" aria-label="Compare projects with the robot">${ICONS.refresh}</button>`,
)}
${section(
  "maintenance",
  "Robot maintenance",
  `${action("robocon.uploadTeamImage", ICONS.image, "Upload Team Image", "Your team's picture on the robot")}
${action("robocon.uploadPatch", ICONS.patch, "Upload Patch", "Updates robot software · asks first")}`,
)}
</div>
${section(
  "help",
  "Help",
  `${action("robocon.openDocs", ICONS.book, "Robot Docs", '<span data-link-note=""></span>', ICONS.external)}
${action("robocon.openRulebook", ICONS.rulebook, "Rulebook", 'PDF · <span data-link-note=""></span>', ICONS.external)}`,
)}
</main>
<template id="file-icon">${ICONS.file}</template>`;

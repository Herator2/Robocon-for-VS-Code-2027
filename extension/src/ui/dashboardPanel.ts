import * as vscode from "vscode";
import type { CameraFeed } from "../run/camera";
import type { RunSession } from "../run/session";
import { ICONS, webviewOptions, webviewPage } from "./webview";

type Command = "snapshot" | "record";

/** One webview showing the camera, the hardware report and live `@@plot` series, with snapshot and record buttons. */
export class DashboardPanel {
  private panel?: vscode.WebviewPanel;
  private detach = () => {};
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly workspaceRoot: () => string | undefined,
  ) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  /** Show the panel, fed by `session` and `camera`. Calling it again for a new robot rebinds the panel. */
  show(session: RunSession, camera: CameraFeed): void {
    this.detach();
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel("robocon.dashboard", "Robocon Dashboard", vscode.ViewColumn.Beside, webviewOptions(this.extensionUri));
      this.panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "media", "robot.svg");
      this.panel.webview.html = webviewPage(this.panel.webview, this.extensionUri, "dashboard", body);
      this.panel.onDidDispose(() => {
        this.detach();
        this.panel = undefined;
      });
    } else {
      this.panel.reveal();
    }
    const webview = this.panel.webview;
    const post = (message: object) => void webview.postMessage(message);
    const pushStatus = () =>
      post({ type: "status", connected: session.isConnected, state: session.state, offline: session.offline, recording: camera.isRecording ? camera.recordedFrames : null });
    const pushTelemetry = () => post({ type: "telemetry", hardware: session.hardware, series: Object.fromEntries(session.plots) });
    // Plots can arrive faster than they are worth drawing.
    const onTelemetry = () => {
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        pushTelemetry();
      }, 200);
    };
    const onFrame = (frame: Buffer) =>
      post({ type: "frame", data: frame.toString("base64"), mime: frame[0] === 0x89 ? "png" : "jpeg", recording: camera.isRecording ? camera.recordedFrames : null });
    const onMessage = webview.onDidReceiveMessage((message: { type?: unknown; command?: unknown }) => {
      // The page sends "ready" each time it loads, including after being hidden and shown again.
      if (message?.type === "ready") {
        pushStatus();
        pushTelemetry();
        if (camera.last) onFrame(camera.last);
        return;
      }
      if (message?.command !== "snapshot" && message?.command !== "record") return;
      try {
        this.handle(message.command, camera);
      } catch (err) {
        void vscode.window.showErrorMessage(`Robocon: ${(err as Error).message}`);
      }
      pushStatus();
    });
    session.on("telemetry", onTelemetry);
    session.on("change", pushStatus);
    camera.on("frame", onFrame);
    camera.start();
    pushStatus();
    pushTelemetry();
    this.detach = () => {
      session.off("telemetry", onTelemetry);
      session.off("change", pushStatus);
      camera.off("frame", onFrame);
      onMessage.dispose();
      camera.stop();
      clearTimeout(this.timer);
      this.timer = undefined;
    };
  }

  private handle(command: Command, camera: CameraFeed): void {
    const root = this.workspaceRoot();
    if (!root) throw new Error("Open the robot code folder first.");
    if (command === "snapshot") {
      void vscode.window.showInformationMessage(`Robocon: saved ${camera.snapshot(root)}`);
    } else if (camera.isRecording) {
      void vscode.window.showInformationMessage(`Robocon: recording stopped, ${camera.stopRecording()} frames saved.`);
    } else {
      void vscode.window.showInformationMessage(`Robocon: recording frames to ${camera.startRecording(root)}`);
    }
  }

  dispose(): void {
    this.panel?.dispose();
  }
}

const body = `<main class="dashboard">
<header class="top">
  <h1>Robot dashboard</h1>
  <div class="chips" id="status"></div>
</header>
<div class="grid">
  <section class="card panel camera" aria-labelledby="camera-title">
    <div class="panel-head">
      ${ICONS.camera}<h2 id="camera-title">Camera</h2>
      <span class="live" id="live"><span class="dot"></span><span id="live-text">Waiting</span></span>
      <span class="grow"></span>
      <button class="button" id="snapshot" data-command="snapshot" disabled>${ICONS.camera}Snapshot</button>
      <button class="button" id="record" data-command="record">${ICONS.record}<span id="record-label">Record</span></button>
    </div>
    <div class="frame">
      <img id="camera" alt="Latest camera frame" hidden>
      <p class="empty" id="camera-empty">Waiting for the first frame. The robot only streams while this dashboard is open.</p>
    </div>
  </section>
  <section class="card panel" aria-labelledby="hardware-title">
    <div class="panel-head">${ICONS.pulse}<h2 id="hardware-title">Hardware</h2></div>
    <p class="empty" id="hardware-empty">No hardware report yet. The robot prints one at the start of each run.</p>
    <div id="hardware" hidden>
      <div class="hero"><span class="hero-value" id="battery"></span><span class="detail">Battery</span></div>
      <div class="warning" id="warnings" role="status" hidden>${ICONS.warning}<span id="warnings-text"></span></div>
      <p class="ok-line" id="no-warnings" hidden>${ICONS.check}No warnings</p>
      <table class="fields"><tbody id="fields"></tbody></table>
    </div>
  </section>
  <section class="card panel wide" aria-labelledby="plots-title">
    <div class="panel-head">${ICONS.pulse}<h2 id="plots-title">Plots</h2><span class="detail">Last 1000 samples per series</span></div>
    <p class="empty" id="plots-empty">Nothing plotted yet. Print <code>@@plot &lt;series&gt; &lt;number&gt;</code> on its own line and it appears here.</p>
    <div id="plots" hidden>
      <div class="chart" id="chart">
        <canvas id="plot" role="img" aria-label="Line chart of the plotted series; the table below lists their values"></canvas>
        <div class="tooltip" id="tooltip" hidden></div>
      </div>
      <table class="series">
        <thead><tr><th scope="col">Series</th><th scope="col">Latest</th><th scope="col">Min</th><th scope="col">Max</th><th scope="col">Samples</th></tr></thead>
        <tbody id="series"></tbody>
      </table>
      <p class="detail" id="series-more" hidden></p>
    </div>
  </section>
</div>
</main>`;

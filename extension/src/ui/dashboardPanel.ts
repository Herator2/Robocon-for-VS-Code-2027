import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { CameraFeed } from "../run/camera";
import type { RunSession } from "../run/session";

type Command = { command: "snapshot" | "record" };

/** One webview showing the hardware report, live `@@plot` series and the camera, with snapshot and record buttons. */
export class DashboardPanel {
  private panel?: vscode.WebviewPanel;
  private detach = () => {};
  private timer?: NodeJS.Timeout;

  constructor(private readonly workspaceRoot: () => string | undefined) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  /** Show the panel, fed by `session` and `camera`. Calling it again for a new robot rebinds the panel. */
  show(session: RunSession, camera: CameraFeed): void {
    this.detach();
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel("robocon.dashboard", "Robocon Dashboard", vscode.ViewColumn.Beside, { enableScripts: true });
      this.panel.webview.html = html(randomBytes(16).toString("base64"));
      this.panel.onDidDispose(() => {
        this.detach();
        this.panel = undefined;
      });
    } else {
      this.panel.reveal();
    }
    const webview = this.panel.webview;
    const push = () =>
      void webview.postMessage({
        type: "telemetry",
        hardware: session.hardware,
        series: Object.fromEntries(session.plots),
      });
    // Plots can arrive faster than they are worth drawing.
    const onTelemetry = () => {
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        push();
      }, 200);
    };
    const onFrame = (frame: Buffer) => void webview.postMessage({ type: "frame", data: frame.toString("base64"), mime: frame[0] === 0x89 ? "png" : "jpeg" });
    const onMessage = webview.onDidReceiveMessage((message: Command) => {
      try {
        this.handle(message, camera);
      } catch (err) {
        void vscode.window.showErrorMessage(`Robocon: ${(err as Error).message}`);
      }
    });
    session.on("telemetry", onTelemetry);
    camera.on("frame", onFrame);
    camera.start();
    push();
    this.detach = () => {
      session.off("telemetry", onTelemetry);
      camera.off("frame", onFrame);
      onMessage.dispose();
      camera.stop();
      clearTimeout(this.timer);
      this.timer = undefined;
    };
  }

  private handle({ command }: Command, camera: CameraFeed): void {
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

const html = (nonce: string) => `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 8px; }
  img { max-width: 100%; background: #000; min-height: 60px; }
  canvas { width: 100%; height: 160px; background: var(--vscode-editor-background); }
  table { border-collapse: collapse; } td { padding: 2px 12px 2px 0; }
  .warn { color: var(--vscode-errorForeground); font-weight: bold; }
  .key { color: var(--vscode-descriptionForeground); }
</style></head><body>
<h3>Hardware</h3><div id="hardware">No hardware report yet. It is printed at the start of each run.</div>
<h3>Plots</h3><canvas id="plot" width="600" height="160"></canvas><div id="legend"></div>
<h3>Camera</h3>
<button id="snapshot">Snapshot</button> <button id="record">Record / Stop</button><br>
<img id="camera" alt="Camera (waiting for a frame)">
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const COLORS = ["#4fc1ff", "#f14c4c", "#89d185", "#d7ba7d", "#c586c0", "#ce9178"];
const el = (id) => document.getElementById(id);
el("snapshot").onclick = () => vscode.postMessage({ command: "snapshot" });
el("record").onclick = () => vscode.postMessage({ command: "record" });

function showHardware(report) {
  if (!report) return;
  const rows = Object.entries(report.fields).map(([k, v]) => {
    const text = document.createElement("tr");
    const key = document.createElement("td"); key.className = "key"; key.textContent = k;
    const value = document.createElement("td"); value.textContent = v;
    if (k === "Warnings" && report.warnings.length) value.className = "warn";
    text.append(key, value);
    return text;
  });
  const table = document.createElement("table");
  table.append(...rows);
  el("hardware").replaceChildren(table);
}

function showPlots(series) {
  const canvas = el("plot"), ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const names = Object.keys(series);
  const all = names.flatMap((n) => series[n]);
  const legend = el("legend");
  legend.replaceChildren();
  if (!all.length) return;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (lo === hi) { lo -= 1; hi += 1; }
  const longest = Math.max(...names.map((n) => series[n].length));
  names.forEach((name, i) => {
    const values = series[name];
    ctx.strokeStyle = COLORS[i % COLORS.length];
    ctx.beginPath();
    values.forEach((v, j) => {
      const x = longest > 1 ? (j / (longest - 1)) * canvas.width : 0;
      const y = canvas.height - ((v - lo) / (hi - lo)) * (canvas.height - 8) - 4;
      j ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
    const tag = document.createElement("span");
    tag.style.color = COLORS[i % COLORS.length];
    tag.textContent = name + " = " + values[values.length - 1] + "  ";
    legend.append(tag);
  });
  const range = document.createElement("span");
  range.className = "key";
  range.textContent = "(" + lo + " to " + hi + ")";
  legend.append(range);
}

window.addEventListener("message", ({ data }) => {
  if (data.type === "frame") el("camera").src = "data:image/" + data.mime + ";base64," + data.data;
  if (data.type === "telemetry") { showHardware(data.hardware); showPlots(data.series); }
});
</script></body></html>`;

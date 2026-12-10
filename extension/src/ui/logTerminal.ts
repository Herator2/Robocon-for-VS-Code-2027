import * as vscode from "vscode";
import { CLEAR_SCREEN } from "../run/logs";
import { LOG_TERMINAL_NAME } from "./tracebackLinks";

/** A terminal showing the robot's log. Output is kept so it can be replayed if the terminal is reopened. */
export class LogTerminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private terminal?: vscode.Terminal;
  private history = "";

  write(text: string): void {
    const cleared = text.lastIndexOf(CLEAR_SCREEN);
    if (cleared >= 0) this.history = "";
    const out = text.replaceAll(CLEAR_SCREEN, "\x1b[2J\x1b[H").replace(/\r?\n/g, "\r\n");
    this.history += cleared >= 0 ? out.slice(out.lastIndexOf("\x1b[H") + 3) : out;
    this.writeEmitter.fire(out);
  }

  show(): void {
    if (!this.terminal || this.terminal.exitStatus) {
      this.terminal = vscode.window.createTerminal({
        name: LOG_TERMINAL_NAME,
        pty: {
          onDidWrite: this.writeEmitter.event,
          open: () => this.writeEmitter.fire(this.history),
          close: () => {},
        },
      });
    }
    this.terminal.show(true);
  }

  dispose(): void {
    this.terminal?.dispose();
    this.writeEmitter.dispose();
  }
}

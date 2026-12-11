import path from "node:path";
import { CLEAR_SCREEN } from "./logs";

/** Where the brain keeps the running usercode, as shown in tracebacks. */
export const USERCODE_PATH = "/var/shepherd/usercode/current";

export interface HardwareReport {
  /** Every `Key: value` line of the report. */
  fields: Record<string, string>;
  batteryVolts?: number;
  /** Empty when the robot reports `none`. */
  warnings: string[];
}

export interface PlotSample {
  series: string;
  value: number;
}

export interface TracebackRef {
  startIndex: number;
  length: number;
  /** Path relative to the usercode folder, e.g. `lib/arm.py`. */
  file: string;
  line: number;
}

const REPORT_START = "=== HARDWARE REPORT ===";
const REPORT_END = /^=+$/;
const TRACEBACK = new RegExp(`"${USERCODE_PATH}/([^"]+)", line (\\d+)`, "g");
const PLOT = /^@@plot\s+(\S+)\s+(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*$/;

/** Find `File "/var/shepherd/usercode/current/x.py", line N` references in one line of log. */
export function findTracebackRefs(line: string): TracebackRef[] {
  return [...line.matchAll(TRACEBACK)].map((m) => ({
    startIndex: m.index,
    length: m[0].length,
    file: m[1]!,
    line: Number(m[2]),
  }));
}

export interface Traceback {
  /** The innermost frame in the student's code, relative to the usercode folder. */
  file: string;
  line: number;
  /** The exception, e.g. `ZeroDivisionError: division by zero`. */
  message: string;
}

/** How Python reports code it couldn't compile: no `Traceback` header, just the file, the line and the error. */
const COMPILE_ERROR = /^(SyntaxError|IndentationError|TabError)\b/;

/**
 * The last Python traceback in a run's log whose frames include the student's code, or the last
 * compile error (`SyntaxError` and friends) in it.
 */
export function lastTraceback(log: string): Traceback | undefined {
  const lines = log.replace(/\r/g, "").split("\n");
  for (let start = lines.length - 1; start >= 0; start--) {
    const line = lines[start]!;
    const header = line === "Traceback (most recent call last):";
    const compileError = !header && line.startsWith("  File ") && findTracebackRefs(line).length > 0 && !line.includes(", in ");
    if (!header && !compileError) continue;
    let ref = compileError ? findTracebackRefs(line).at(-1) : undefined;
    let message = "";
    for (const next of lines.slice(start + 1)) {
      if (next.startsWith(" ")) {
        ref = findTracebackRefs(next).at(-1) ?? ref;
      } else if (next.trim()) {
        // The first unindented line ends the traceback: the exception.
        message = next.trim();
        break;
      }
    }
    if (compileError && !COMPILE_ERROR.test(message)) continue;
    if (ref) return { file: ref.file, line: ref.line, message };
    if (header) return undefined;
  }
  return undefined;
}

/**
 * The workspace file for a robot-relative path, or undefined if it would leave the workspace.
 * `entry` is the file the last run started from, when it wasn't `main.py`: the robot ran it as `main.py`.
 */
export function workspaceFile(root: string, file: string, entry?: string): string | undefined {
  const resolved = path.resolve(root, file === "main.py" && entry ? entry : file);
  return resolved.startsWith(path.resolve(root) + path.sep) ? resolved : undefined;
}

/** `@@plot <series> <number>`: one telemetry sample printed by the student's code. */
export function parsePlotLine(line: string): PlotSample | undefined {
  const m = PLOT.exec(line);
  return m ? { series: m[1]!, value: Number(m[2]) } : undefined;
}

function parseReport(lines: string[]): HardwareReport {
  const fields: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  const volts = Number.parseFloat(fields["Battery"] ?? "");
  const warnings = (fields["Warnings"] ?? "").split(",").map((w) => w.trim()).filter((w) => w && w.toLowerCase() !== "none");
  return { fields, batteryVolts: Number.isNaN(volts) ? undefined : volts, warnings };
}

export interface ParsedLog {
  hardware?: HardwareReport;
  samples: PlotSample[];
}

/** Pulls the hardware report and plot samples out of the log as it streams in, however it is chunked. */
export class LogParser {
  private partial = "";
  private report?: string[];

  /** Forget half-read lines, as when the robot clears its log. */
  reset(): void {
    this.partial = "";
    this.report = undefined;
  }

  push(text: string): ParsedLog {
    const out: ParsedLog = { samples: [] };
    const clear = text.lastIndexOf(CLEAR_SCREEN);
    if (clear >= 0) {
      this.reset();
      text = text.slice(clear + CLEAR_SCREEN.length);
    }
    const lines = (this.partial + text).split("\n");
    this.partial = lines.pop()!;
    for (const raw of lines) {
      const line = raw.replace(/\r$/, "");
      if (this.report) {
        if (REPORT_END.test(line)) {
          out.hardware = parseReport(this.report);
          this.report = undefined;
        } else {
          this.report.push(line);
        }
      } else if (line === REPORT_START) {
        this.report = [];
      } else {
        const sample = parsePlotLine(line);
        if (sample) out.samples.push(sample);
      }
    }
    return out;
  }
}

import path from "node:path";
import { CLEAR_SCREEN } from "./logs";

/** Where the brain keeps the running usercode, as shown in tracebacks. */
export const USERCODE_PATH = "/var/shepherd/usercode/current";

export interface HardwareReport {
  /** Every `Key: value` line of the report. */
  fields: Record<string, string>;
  batteryVolts?: number;
  /** The verdict under the report, unless it is "Hardware looks good". */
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

/**
 * The Gen 2 brain prints:
 *   ------HARDWARE REPORT------
 *   Patch Version:     p1-3
 *   Battery Voltage: 11.95v
 *   Robocon Board:   Yes (v4)
 *   Motor Driver:  Cytron Board
 *   ---------------------------
 *   Hardware looks good
 */
const REPORT_START = /^-+\s*HARDWARE REPORT\s*-+$/;
const REPORT_END = /^-+$/;
const ALL_GOOD = /^hardware looks good/i;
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

function parseReport(lines: string[], verdict: string): HardwareReport {
  const fields: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  const volts = Number.parseFloat(fields["Battery Voltage"] ?? "");
  return { fields, batteryVolts: Number.isNaN(volts) ? undefined : volts, warnings: ALL_GOOD.test(verdict) ? [] : [verdict] };
}

export interface ParsedLog {
  hardware?: HardwareReport;
  samples: PlotSample[];
}

/** Pulls the hardware report and plot samples out of the log as it streams in, however it is chunked. */
export class LogParser {
  private partial = "";
  private report?: string[];
  /** The report's lines, once its closing rule is read, until the verdict line under it. */
  private awaitingVerdict?: string[];

  /** Forget half-read lines, as when the robot clears its log. */
  reset(): void {
    this.partial = "";
    this.report = undefined;
    this.awaitingVerdict = undefined;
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
      if (this.awaitingVerdict) {
        if (!line.trim()) continue;
        out.hardware = parseReport(this.awaitingVerdict, line.trim());
        this.awaitingVerdict = undefined;
      } else if (this.report) {
        if (REPORT_END.test(line)) {
          this.awaitingVerdict = this.report;
          this.report = undefined;
        } else {
          this.report.push(line);
        }
      } else if (REPORT_START.test(line)) {
        this.report = [];
      } else {
        const sample = parsePlotLine(line);
        if (sample) out.samples.push(sample);
      }
    }
    return out;
  }
}

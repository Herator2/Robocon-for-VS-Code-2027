const PREFIX = "#::sheep:";

export interface HeaderProblem {
  line: number;
  message: string;
}

/** What the robot does with each header key (scripts/usercode.py reads exactly these). */
export function describeKey(key: string): string | undefined {
  if (key === "project_name") return "Name printed in the log when the project loads.";
  if (key === "enable_12v") return "`true` or `false`: switch the 12V accessory power on or off before the code runs.";
  if (key === "enable_5v") return "`true` or `false`: switch the 5V accessory power on or off before the code runs.";
  if (/^servo[0-3]_pos$/.test(key)) return `A number: the position servo ${key[5]} is set to before the code runs.`;
  return undefined;
}

/** Every key the robot reads, in the order the completion list shows them. */
export const HEADER_KEYS = ["project_name", "enable_12v", "enable_5v", "servo0_pos", "servo1_pos", "servo2_pos", "servo3_pos"];

export interface HeaderCompletion {
  label: string;
  detail: string;
}

/**
 * What to offer while typing a `#::sheep:` line: its keys after `#::sheep:`, then `true`/`false` for
 * the power switches. Nothing outside the header at the top of the file, where the robot would ignore it.
 */
export function headerCompletions(linesBefore: readonly string[], textBeforeCursor: string): HeaderCompletion[] {
  if (!linesBefore.every((l) => parseHeaderLine(l))) return [];
  if (/^#::sheep:\w*$/.test(textBeforeCursor)) return HEADER_KEYS.map((key) => ({ label: key, detail: describeKey(key)! }));
  const value = /^#::sheep:\s*(\w+)\s*:\s*\w*$/.exec(textBeforeCursor);
  if (value && value[1]!.startsWith("enable_")) {
    return [
      { label: "true", detail: `Switch the ${value[1]!.slice(7).toUpperCase()} power on before the code runs` },
      { label: "false", detail: `Switch the ${value[1]!.slice(7).toUpperCase()} power off before the code runs` },
    ];
  }
  return [];
}

/** Split a header line like the robot does: the key and the value are the first two `:`-separated parts. */
export function parseHeaderLine(text: string): { key: string; value?: string } | undefined {
  if (!text.startsWith(PREFIX)) return undefined;
  const [key = "", value] = text.slice(PREFIX.length).split(":");
  return { key: key.trim(), value: value?.trim() };
}

/**
 * Check `#::sheep:` lines. The robot only reads the unbroken run of them at the very top of the file,
 * and ignores any it cannot make sense of, so each of those is a problem worth flagging.
 */
export function checkHeaders(lines: readonly string[]): HeaderProblem[] {
  const problems: HeaderProblem[] = [];
  let inHeader = true;
  lines.forEach((text, line) => {
    const header = parseHeaderLine(text);
    if (!header) {
      inHeader = false;
      return;
    }
    if (!inHeader) return void problems.push({ line, message: "Ignored: #::sheep: lines only count at the very top of the file." });
    const { key, value } = header;
    if (value === undefined) return void problems.push({ line, message: "Ignored: write #::sheep:KEY:VALUE." });
    if (!describeKey(key)) return void problems.push({ line, message: `Unknown header "${key}".` });
    if (key.startsWith("enable_") && !["true", "false"].includes(value.toLowerCase())) {
      problems.push({ line, message: `${key} must be true or false.` });
    } else if (key.startsWith("servo") && !(value !== "" && Number.isFinite(Number(value)))) {
      problems.push({ line, message: `${key} must be a number.` });
    }
  });
  return problems;
}

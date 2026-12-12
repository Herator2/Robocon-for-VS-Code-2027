import { onlineDocsUrl } from "../docs/docs";
import { codeOnly } from "./pythonText";

export type Severity = "error" | "warning" | "info";

/** Replace columns `start` to `end` of `line` with `text`. `text` may hold newlines to add lines. */
export interface TextEdit {
  line: number;
  start: number;
  end: number;
  text: string;
}

export interface Fix {
  title: string;
  edits: TextEdit[];
}

export interface LintProblem {
  line: number;
  start: number;
  end: number;
  severity: Severity;
  /** Stable id for the check, shown in the Problems panel. */
  code: string;
  message: string;
  /** The docs page that explains it. */
  docs: string;
  fix?: Fix;
}

export interface LintOptions {
  /**
   * Top-level modules and packages in the project, which are uploaded with the code.
   * Without it, imports aren't checked against the robot's installed libraries.
   */
  localModules?: ReadonlySet<string>;
}

const DOCS = {
  init: onlineDocsUrl("programming/init-robot/"),
  motors: onlineDocsUrl("programming/motors/"),
  servos: onlineDocsUrl("programming/servos/"),
  gpio: onlineDocsUrl("programming/gpio/"),
  libraries: onlineDocsUrl("programming/libraries/"),
};

/** Libraries installed on the brain (docs.robocon.uk/programming/libraries), by import name. */
export const ROBOT_LIBRARIES: Record<string, string> = {
  robocon: "robocon",
  chardet: "chardet",
  gpiozero: "gpiozero",
  numpy: "numpy",
  picamera2: "picamera2",
  PIL: "Pillow",
  serial: "pyserial",
  scipy: "scipy",
  smbus2: "smbus2",
  spidev: "spidev",
};

// The standard library of Python 3.11 to 3.14, so code is judged the same whichever the brain runs.
const STDLIB = new Set(
  (
    "__future__ abc annotationlib antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii bisect builtins bz2 " +
    "cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib " +
    "contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum " +
    "errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip " +
    "hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging " +
    "lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib nt ntpath nturl2path numbers " +
    "opcode operator optparse os ossaudiodev pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile " +
    "pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets " +
    "select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl " +
    "stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios textwrap " +
    "this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest " +
    "urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo"
  ).split(" "),
);

const BRAIN_CONSTANTS = ["OUTPUT", "INPUT", "INPUT_ANALOG", "INPUT_PULLUP", "PWM_SERVO", "INPUT_ULTRASOUND", "INPUT_QUADRATURE"];
const GAME_NAMES = ["TEAM", "MARKER_TYPE", "TARGET_TYPE", "MARKER"];
const IO_MEMBERS = ["motors", "servos", "gpio", "enable_12v", "enable_5v", "enable_motors", "stop", "set_user_led"];

interface Import {
  line: number;
  /** `import a.b as c` gives module "a.b", alias "c"; `from a import b as c` gives module "a", name "b", alias "c". */
  module: string;
  name?: string;
  alias: string;
  /** Columns of the module's first part, for pointing at it. */
  start: number;
  end: number;
  /** For `import x`: the whole statement is on this line and imports nothing else, so it can be replaced. */
  whole: boolean;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function parseImports(code: readonly string[]): Import[] {
  const imports: Import[] = [];
  code.forEach((text, line) => {
    if (text.includes(";")) return;
    const plain = /^(\s*)import\s+(.+?)\s*$/.exec(text);
    if (plain) {
      const parts = plain[2]!.split(",");
      let col = text.indexOf(plain[2]!);
      for (const part of parts) {
        const m = /^\s*([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(part);
        if (m) {
          const module = m[1]!;
          const start = col + part.indexOf(module);
          imports.push({ line, module, alias: m[2] ?? module.split(".")[0]!, start, end: start + module.split(".")[0]!.length, whole: parts.length === 1 });
        }
        col += part.length + 1;
      }
      return;
    }
    const from = /^(\s*)from\s+(\.*[\w.]*)\s+import\s+\(?\s*(.*?)\s*\)?\s*$/.exec(text);
    if (from) {
      const module = from[2]!;
      const start = text.indexOf(module, from[1]!.length + 4);
      const end = start + (module.split(".")[0]!.length || module.length);
      const names = from[3]!.split(",").map((s) => s.trim()).filter(Boolean);
      if (!names.length) imports.push({ line, module, name: "", alias: "", start, end, whole: false });
      for (const entry of names) {
        const m = /^(\w+|\*)(?:\s+as\s+(\w+))?$/.exec(entry);
        if (m) imports.push({ line, module, name: m[1], alias: m[2] ?? m[1]!, start, end, whole: false });
      }
    }
  });
  return imports;
}

/** Every match of `pattern` (global) in the code, as [line, match]. */
function* matches(code: readonly string[], pattern: RegExp): Generator<[number, RegExpExecArray]> {
  for (let line = 0; line < code.length; line++) {
    pattern.lastIndex = 0;
    for (let m = pattern.exec(code[line]!); m; m = pattern.exec(code[line]!)) yield [line, m];
  }
}

const indentOf = (text: string) => /^\s*/.exec(text)![0];

/** Check Python code for mistakes that only show up when it runs on the robot. */
export function lintRobotCode(lines: readonly string[], options: LintOptions = {}): LintProblem[] {
  const code = codeOnly(lines);
  const imports = parseImports(code);
  const problems: LintProblem[] = [];
  const usesRobocon = imports.some((i) => i.module === "robocon" || i.module.startsWith("robocon."));

  problems.push(...oldRobotModule(lines, code, imports));
  problems.push(...unloadedSubmodules(lines, code, imports));
  if (usesRobocon) {
    problems.push(...secondInstances(code, imports));
    problems.push(...motorAndPinNumbers(code));
    problems.push(...servoModes(code));
  }
  if (options.localModules) problems.push(...notOnRobot(imports, options.localModules));
  return problems.sort((a, b) => a.line - b.line || a.start - b.start);
}

/** `import robot` and `robot.Robot()`, from the library before Gen 2. */
function oldRobotModule(lines: readonly string[], code: readonly string[], imports: Import[]): LintProblem[] {
  const robotImports = imports.filter((i) => i.module === "robot" || i.module.startsWith("robot."));
  if (!robotImports.length) return [];
  const fix = migrationFix(lines, code, imports);
  const problems: LintProblem[] = robotImports.map((i) => ({
    line: i.line,
    start: i.start,
    end: i.end,
    severity: "error",
    code: "robot-module",
    message: "There is no `robot` module any more. Use `from robocon.brain import IO` for motors, servos and GPIO, and `from robocon.vision import Camera` for markers.",
    docs: DOCS.init,
    fix,
  }));
  for (const { line, start, end } of robotCreations(code, imports)) {
    problems.push({
      line,
      start,
      end,
      severity: "error",
      code: "robot-module",
      message: "`Robot()` was replaced by `IO()` (motors, servos, GPIO) and `Camera()` (markers).",
      docs: DOCS.init,
      fix,
    });
  }
  return problems;
}

/** Lines like `R = robot.Robot(...)`, with the variable's name. */
function robotCreations(code: readonly string[], imports: Import[]) {
  const callees = new Set<string>();
  for (const i of imports) {
    if (i.module === "robot" && i.name === undefined) callees.add(`${i.alias}.Robot`);
    if (i.module === "robot" && (i.name === "Robot" || i.name === "*")) callees.add(i.name === "*" ? "Robot" : i.alias);
  }
  const found: { line: number; start: number; end: number; variable: string; args: string }[] = [];
  if (!callees.size) return found;
  const pattern = new RegExp(`^(\\s*)(\\w+)\\s*=\\s*(${[...callees].map(escape).join("|")})\\s*\\((.*)\\)\\s*$`);
  code.forEach((text, line) => {
    const m = pattern.exec(text);
    if (m) {
      const start = text.indexOf(m[3]!, m[1]!.length + m[2]!.length);
      found.push({ line, start, end: start + m[3]!.length, variable: m[2]!, args: m[4]! });
    }
  });
  return found;
}

/** Rewrite code for the old `robot` library to use `robocon`. */
function migrationFix(lines: readonly string[], code: readonly string[], imports: Import[]): Fix {
  const robotAliases = imports.filter((i) => i.module === "robot" && i.name === undefined).map((i) => i.alias);
  const star = imports.some((i) => i.module === "robot" && i.name === "*");
  const creations = robotCreations(code, imports);
  const variables = creations.map((c) => c.variable);
  const all = code.join("\n");
  const has = (pattern: string) => new RegExp(pattern).test(all);
  const either = (names: string[]) => names.map(escape).join("|");

  const brainNames = new Set<string>(["IO"]);
  const needCamera = variables.length > 0 && has(`\\b(${either(variables)})\\.see\\b`);
  let needRobocon = variables.length > 0 && has(`\\b(${either(variables)})\\.(zone|mode)\\b`);
  for (const alias of robotAliases) {
    for (const c of BRAIN_CONSTANTS) if (has(`\\b${escape(alias)}\\.${c}\\b`)) brainNames.add(c);
    if (has(`\\b${escape(alias)}\\.(${GAME_NAMES.join("|")})\\b`)) needRobocon = true;
  }
  // Names brought in by `from robot import X`.
  for (const i of imports.filter((i) => i.module === "robot" && i.name && i.name !== "*")) {
    if (BRAIN_CONSTANTS.includes(i.name!)) brainNames.add(i.name!);
  }

  const newImports = star
    ? ["import robocon", "from robocon.brain import *", "from robocon.vision import *", "from robocon.game import *"]
    : [
        ...(needRobocon ? ["import robocon"] : []),
        `from robocon.brain import ${[...brainNames].join(", ")}`,
        ...(needCamera ? ["from robocon.vision import Camera"] : []),
      ];

  const edits: TextEdit[] = [];
  const replaced = new Set<number>();
  const robotImportLines = [...new Set(imports.filter((i) => i.module === "robot" || i.module.startsWith("robot.")).map((i) => i.line))];
  robotImportLines.forEach((line, n) => {
    const indent = indentOf(lines[line]!);
    // The first import line becomes the new imports; any others go.
    edits.push(n === 0 ? { line, start: 0, end: lines[line]!.length, text: newImports.map((s) => indent + s).join("\n") } : { line, start: 0, end: lines[line]!.length + 1, text: "" });
    replaced.add(line);
  });
  for (const c of creations) {
    const indent = indentOf(lines[c.line]!);
    const voltage = /\bmax_motor_voltage\s*=\s*[^,)]+/.exec(c.args)?.[0];
    const text = [`${indent}I = IO(${voltage ?? ""})`, ...(needCamera ? [`${indent}C = Camera()`] : [])].join("\n");
    edits.push({ line: c.line, start: 0, end: lines[c.line]!.length, text });
    replaced.add(c.line);
  }

  const renames: [RegExp, (m: RegExpExecArray) => string][] = [];
  if (variables.length) {
    const v = either(variables);
    renames.push([new RegExp(`(?<![\\w.])(?:${v})\\.(${IO_MEMBERS.join("|")})\\b`, "g"), (m) => `I.${m[1]}`]);
    renames.push([new RegExp(`(?<![\\w.])(?:${v})\\.see\\b`, "g"), () => "C.capture"]);
    renames.push([new RegExp(`(?<![\\w.])(?:${v})\\.(zone|mode)\\b`, "g"), (m) => `robocon.${m[1]}`]);
  }
  if (robotAliases.length) {
    const a = either(robotAliases);
    renames.push([new RegExp(`(?<![\\w.])(?:${a})\\.(${BRAIN_CONSTANTS.join("|")})\\b`, "g"), (m) => m[1]!]);
    renames.push([new RegExp(`(?<![\\w.])(?:${a})\\.(${GAME_NAMES.join("|")})\\b`, "g"), (m) => `robocon.${m[1]}`]);
  }
  code.forEach((text, line) => {
    if (replaced.has(line)) return;
    for (const [pattern, replace] of renames) {
      pattern.lastIndex = 0;
      for (let m = pattern.exec(text); m; m = pattern.exec(text)) edits.push({ line, start: m.index, end: m.index + m[0].length, text: replace(m) });
    }
  });
  return { title: "Update to the robocon library (IO and Camera)", edits };
}

/** `import robocon` then `robocon.brain.X`, without importing `robocon.brain` itself. */
function unloadedSubmodules(lines: readonly string[], code: readonly string[], imports: Import[]): LintProblem[] {
  const aliases = imports.filter((i) => i.name === undefined && (i.module === "robocon" || i.module.startsWith("robocon."))).map((i) => i);
  if (!aliases.length) return [];
  const loaded = new Set<string>();
  for (const i of imports) {
    const sub = /^robocon\.(\w+)/.exec(i.module)?.[1] ?? (i.module === "robocon" ? i.name : undefined);
    if (sub) loaded.add(sub);
  }
  const first = aliases[0]!;
  const problems: LintProblem[] = [];
  const names = [...new Set(aliases.map((a) => a.alias))].map(escape).join("|");
  for (const [line, m] of matches(code, new RegExp(`(?<![\\w.])(${names})\\.(brain|vision)\\b`, "g"))) {
    const sub = m[2]!;
    if (loaded.has(sub)) continue;
    const start = m.index;
    problems.push({
      line,
      start,
      end: start + m[0].length,
      severity: "warning",
      code: "submodule-import",
      message: `\`import robocon\` doesn't load \`robocon.${sub}\`. Add \`import robocon.${sub}\`: without it this only works because the robot happens to load it first, and the editor can't check it.`,
      docs: DOCS.init,
      fix: {
        title: `Add import robocon.${sub}`,
        edits: [{ line: first.line + 1, start: 0, end: 0, text: `${indentOf(lines[first.line]!)}import robocon.${sub}\n` }],
      },
    });
  }
  return problems;
}

/** A second `IO()` or `Camera()`, which raises RuntimeError. */
function secondInstances(code: readonly string[], imports: Import[]): LintProblem[] {
  const problems: LintProblem[] = [];
  const modules = imports.filter((i) => i.name === undefined && i.module.startsWith("robocon")).map((i) => i.alias);
  for (const [cls, sub] of [
    ["IO", "brain"],
    ["Camera", "vision"],
  ] as const) {
    const names = imports.filter((i) => i.module === `robocon.${sub}` && (i.name === cls || i.name === "*")).map((i) => (i.name === "*" ? cls : i.alias));
    const qualified = [...new Set(modules)].map((m) => `${escape(m)}\\.${sub}\\.${cls}`);
    const callees = [...names.map(escape), ...qualified];
    if (!callees.length) continue;
    const calls = [...matches(code, new RegExp(`(?<![\\w.])(?:${callees.join("|")})\\s*\\(`, "g"))].filter(([line]) => !/^\s*(def|class)\b/.test(code[line]!));
    for (const [line, m] of calls.slice(1)) {
      problems.push({
        line,
        start: m.index,
        end: m.index + m[0].length - 1,
        severity: "warning",
        code: "single-instance",
        message: `\`${cls}()\` can only be created once per run: a second one raises RuntimeError. Create it once at the top and use that everywhere.`,
        docs: DOCS.init,
      });
    }
  }
  return problems;
}

/** Literal motor and pin numbers out of range, and odd motor powers. */
function motorAndPinNumbers(code: readonly string[]): LintProblem[] {
  const problems: LintProblem[] = [];
  for (const [line, m] of matches(code, /\.motors\s*\[\s*(-?\d+)\s*\]/g)) {
    const index = Number(m[1]);
    if (index !== 0 && index !== 1) {
      const start = m.index + m[0].indexOf(m[1]!);
      problems.push({ line, start, end: start + m[1]!.length, severity: "error", code: "motor-index", message: "There are two motors, 0 and 1.", docs: DOCS.motors });
    }
  }
  for (const [line, m] of matches(code, /\.motors\s*\[[^\]]*\]\s*=(?!=)\s*(-?\s*\d+(?:\.\d+)?|-?\s*\.\d+)\s*$/g)) {
    const value = Number(m[1]!.replace(/\s/g, ""));
    const start = m.index + m[0].lastIndexOf(m[1]!);
    const at = { line, start, end: start + m[1]!.length, docs: DOCS.motors };
    if (Math.abs(value) > 100) {
      problems.push({ ...at, severity: "warning", code: "motor-power", message: `Motor power is limited to -100..100 %, so ${value} is the same as ${value > 0 ? 100 : -100}.` });
    } else if (value !== 0 && Math.abs(value) < 1) {
      problems.push({ ...at, severity: "info", code: "motor-power", message: `Motor power is a percentage: ${value} is ${value} %, barely moving. Did you mean ${value * 100}?` });
    }
  }
  for (const [line, m] of matches(code, /\.(gpio|servos)\s*\[\s*(-?\d+)\s*\]/g)) {
    const index = Number(m[2]);
    if (index < 0 || index > 3) {
      const start = m.index + m[0].lastIndexOf(m[2]!);
      problems.push({
        line,
        start,
        end: start + m[2]!.length,
        severity: "error",
        code: "pin-index",
        message: `There are four ${m[1] === "gpio" ? "GPIO pins" : "servo ports"}, numbered 0 to 3.`,
        docs: m[1] === "gpio" ? DOCS.gpio : DOCS.servos,
      });
    }
  }
  return problems;
}

/** Moving a servo whose mode is never set to PWM_SERVO in this file. */
function servoModes(code: readonly string[]): LintProblem[] {
  const all = code.join("\n");
  // A mode set through a variable index (in a loop, say) could cover any servo.
  if (/\.servos\s*\[\s*[^\]\d\s][^\]]*\]\s*\.mode\s*=(?!=)/.test(all)) return [];
  const set = new Set([...all.matchAll(/\.servos\s*\[\s*(\d+)\s*\]\s*\.mode\s*=(?!=)/g)].map((m) => m[1]));
  const problems: LintProblem[] = [];
  const warned = new Set<string>();
  for (const [line, m] of matches(code, /\.servos\s*\[\s*(\d+)\s*\](?:\s*\.pwm)?\s*=(?!=)/g)) {
    const n = m[1]!;
    if (set.has(n) || warned.has(n)) continue;
    warned.add(n);
    problems.push({
      line,
      start: m.index + 1,
      end: m.index + m[0].length - 1,
      severity: "warning",
      code: "servo-mode",
      message: `Servo ${n}'s mode is never set in this file. Set \`.servos[${n}].mode = PWM_SERVO\` before moving it, or this raises IOError.`,
      docs: DOCS.servos,
    });
  }
  return problems;
}

/** Imports of packages the robot doesn't have. */
function notOnRobot(imports: Import[], local: ReadonlySet<string>): LintProblem[] {
  const installed = Object.entries(ROBOT_LIBRARIES)
    .filter(([name]) => name !== "robocon")
    .map(([name, pkg]) => (name === pkg ? name : `${pkg} (${name})`))
    .join(", ");
  const problems: LintProblem[] = [];
  const seen = new Set<string>();
  for (const i of imports) {
    if (i.module.startsWith(".")) continue;
    const top = i.module.split(".")[0]!;
    if (!top || top === "robot" || STDLIB.has(top) || top in ROBOT_LIBRARIES || local.has(top) || seen.has(`${i.line}:${top}`)) continue;
    seen.add(`${i.line}:${top}`);
    problems.push({
      line: i.line,
      start: i.start,
      end: i.end,
      severity: "warning",
      code: "not-on-robot",
      message: `\`${top}\` isn't installed on the robot and isn't in this project, so this import will fail there. The robot has ${installed}.`,
      docs: DOCS.libraries,
    });
  }
  return problems;
}

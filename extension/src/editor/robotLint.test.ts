import { describe, expect, it } from "vitest";
import { lintRobotCode, type LintOptions, type TextEdit } from "./robotLint";

const lint = (text: string, options?: LintOptions) => lintRobotCode(text.split("\n"), options);
const codes = (text: string, options?: LintOptions) => lint(text, options).map((p) => `${p.line}:${p.code}`);

/** Apply edits the way VS Code does: all ranges refer to the original text. */
function apply(text: string, edits: TextEdit[]): string {
  const lines = text.split("\n");
  const offset = (line: number, col: number) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + col;
  return [...edits]
    .sort((a, b) => offset(b.line, b.start) - offset(a.line, a.start))
    .reduce((out, e) => out.slice(0, offset(e.line, e.start)) + e.text + out.slice(offset(e.line, e.end)), text);
}

describe("robot code checks", () => {
  it("accepts the examples from the docs", () => {
    const docs = [
      "from robocon.brain import IO, PWM_SERVO, OUTPUT",
      "from robocon.vision import Camera",
      "import robocon",
      "import time",
      "",
      "I = IO(max_motor_voltage=9)",
      "C = Camera()",
      "I.motors[0] = 60",
      "I.motors[1] = -60",
      "I.servos[0].mode = PWM_SERVO",
      "I.servos[0] = 50",
      "I.gpio[3].mode = OUTPUT",
      "I.gpio[3].digital = True",
      "if robocon.zone == robocon.TEAM.RED:",
      "    for marker in C.capture():",
      "        print(marker.dist)",
    ].join("\n");
    expect(lint(docs, { localModules: new Set() })).toEqual([]);
  });

  it("flags the old robot library and rewrites it", () => {
    const old = [
      "import robot",
      "import time",
      "",
      "R = robot.Robot(max_motor_voltage=9)",
      "R.motors[0] = 50",
      "R.servos[1].mode = robot.PWM_SERVO",
      "for m in R.see():",
      "    if R.zone == robot.TEAM.RED:",
      "        R.stop()",
    ].join("\n");
    const problems = lint(old);
    expect(problems.map((p) => `${p.line}:${p.code}:${p.severity}`)).toEqual(["0:robot-module:error", "3:robot-module:error"]);
    expect(apply(old, problems[0]!.fix!.edits)).toBe(
      [
        "import robocon",
        "from robocon.brain import IO, PWM_SERVO",
        "from robocon.vision import Camera",
        "import time",
        "",
        "I = IO(max_motor_voltage=9)",
        "C = Camera()",
        "I.motors[0] = 50",
        "I.servos[1].mode = PWM_SERVO",
        "for m in C.capture():",
        "    if robocon.zone == robocon.TEAM.RED:",
        "        I.stop()",
      ].join("\n"),
    );
  });

  it("rewrites a star import of the old library", () => {
    const old = "from robot import *\nR = Robot()\nR.motors[0] = 50";
    const fix = lint(old)[0]!.fix!;
    expect(apply(old, fix.edits)).toBe(
      "import robocon\nfrom robocon.brain import *\nfrom robocon.vision import *\nfrom robocon.game import *\nI = IO()\nI.motors[0] = 50",
    );
  });

  it("ignores the old library's names in comments and strings", () => {
    expect(lint('# import robot\nprint("R = robot.Robot()")')).toEqual([]);
  });

  it("asks for import robocon.brain when only robocon is imported", () => {
    const text = "import robocon\nI = robocon.brain.IO()\nC = robocon.vision.Camera()\nprint(robocon.zone)";
    const problems = lint(text);
    expect(problems.map((p) => `${p.line}:${p.code}`)).toEqual(["1:submodule-import", "2:submodule-import"]);
    expect(apply(text, problems[0]!.fix!.edits).split("\n").slice(0, 3)).toEqual(["import robocon", "import robocon.brain", "I = robocon.brain.IO()"]);
    expect(codes("import robocon\nimport robocon.brain\nI = robocon.brain.IO()")).toEqual([]);
    expect(codes("import robocon\nfrom robocon.brain import PWM_SERVO\nI = robocon.brain.IO()")).toEqual([]);
    expect(codes("import robocon\nprint(robocon.game.TEAM.RED)")).toEqual([]);
  });

  it("flags a second IO() or Camera()", () => {
    expect(codes("from robocon.brain import IO\nI = IO()\ndef again():\n    return IO()")).toEqual(["3:single-instance"]);
    expect(codes("import robocon.vision\nC = robocon.vision.Camera()\nD = robocon.vision.Camera()")).toEqual(["2:single-instance"]);
    expect(codes("from robocon.brain import IO\nI = IO()  # not IO() again")).toEqual([]);
  });

  it("checks literal motor and pin numbers", () => {
    const head = "from robocon.brain import IO, PWM_SERVO\nI = IO()\n";
    expect(codes(`${head}I.motors[2] = 50`)).toEqual(["2:motor-index"]);
    expect(lint(`${head}I.motors[0] = 150`).map((p) => p.message)).toEqual(["Motor power is limited to -100..100 %, so 150 is the same as 100."]);
    expect(lint(`${head}I.motors[0] = -0.5`).map((p) => [p.severity, p.message])).toEqual([["info", "Motor power is a percentage: -0.5 is -0.5 %, barely moving. Did you mean -50?"]]);
    expect(codes(`${head}I.motors[i] = 100\nI.motors[0] == 3`)).toEqual([]);
    expect(codes(`${head}I.gpio[4].mode = PWM_SERVO\nI.servos[-1].mode = PWM_SERVO`)).toEqual(["2:pin-index", "3:pin-index"]);
  });

  it("only checks motors and pins in files that use robocon", () => {
    expect(codes("class Car:\n    motors = [0, 0, 0]\ncar = Car()\ncar.motors[2] = 500")).toEqual([]);
  });

  it("asks for PWM_SERVO before a servo moves", () => {
    const head = "from robocon.brain import IO, PWM_SERVO\nI = IO()\n";
    expect(codes(`${head}I.servos[0] = 50\nI.servos[0] = 20\nI.servos[1].pwm = 10`)).toEqual(["2:servo-mode", "4:servo-mode"]);
    expect(codes(`${head}I.servos[0].mode = PWM_SERVO\nI.servos[0] = 50`)).toEqual([]);
    expect(codes(`${head}for n in range(4):\n    I.servos[n].mode = PWM_SERVO\nI.servos[2] = 50`)).toEqual([]);
  });

  it("flags imports the robot can't satisfy", () => {
    const text = "import cv2\nimport numpy as np, os.path\nfrom PIL import Image\nfrom helpers import drive\nfrom . import utils\nimport matplotlib.pyplot as plt";
    expect(codes(text, { localModules: new Set(["helpers"]) })).toEqual(["0:not-on-robot", "5:not-on-robot"]);
    expect(lint(text, { localModules: new Set(["helpers"]) })[1]).toMatchObject({ start: 7, end: 17 });
    expect(codes(text)).toEqual([]);
  });

  it("links each problem to the online docs", () => {
    expect(lint("import robot")[0]!.docs).toBe("https://docs.robocon.uk/programming/init-robot/");
  });
});

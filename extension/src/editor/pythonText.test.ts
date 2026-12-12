import { describe, expect, it } from "vitest";
import { codeOnly } from "./pythonText";

describe("codeOnly", () => {
  it("blanks comments and string contents but keeps columns", () => {
    const [line] = codeOnly(['x = "import robot"  # robot.Robot()']);
    expect(line).toBe('x = "            "                 ');
  });

  it("follows triple-quoted strings across lines", () => {
    expect(codeOnly(['"""Docs', "import robot", 'end"""', "import robocon"])).toEqual(['"""    ', "            ", '   """', "import robocon"]);
  });

  it("handles escaped quotes", () => {
    expect(codeOnly(["s = 'it\\'s' + I.motors[0]"])[0]).toBe("s = '     ' + I.motors[0]");
  });
});

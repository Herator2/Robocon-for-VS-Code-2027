import { describe, expect, it } from "vitest";
import { checkHeaders, headerCompletions, HEADER_KEYS, parseHeaderLine } from "./sheepHeader";

const messages = (text: string) => checkHeaders(text.split("\n")).map((p) => `${p.line}: ${p.message}`);

describe("#::sheep: headers", () => {
  it("accepts every key the robot reads", () => {
    expect(messages("#::sheep:project_name:Demo\n#::sheep:enable_12v:True\n#::sheep:enable_5v:false\n#::sheep:servo3_pos:-0.5\nimport robocon")).toEqual([]);
  });

  it("splits like the robot: key and value are the first two parts", () => {
    expect(parseHeaderLine("#::sheep: project_name : a:b")).toEqual({ key: "project_name", value: "a" });
    expect(parseHeaderLine("import robocon")).toBeUndefined();
  });

  it("flags lines the robot would ignore or misread", () => {
    expect(messages("#::sheep:enable_12v:yes\n#::sheep:servo4_pos:1\n#::sheep:servo0_pos:left\n#::sheep:servo1_pos:\n#::sheep:project_name\n#::sheep:colour:red")).toEqual([
      "0: enable_12v must be true or false.",
      '1: Unknown header "servo4_pos".',
      "2: servo0_pos must be a number.",
      "3: servo1_pos must be a number.",
      "4: Ignored: write #::sheep:KEY:VALUE.",
      '5: Unknown header "colour".',
    ]);
  });

  it("only counts the unbroken run at the top of the file", () => {
    expect(messages("# comment\n#::sheep:project_name:x")).toEqual(["1: Ignored: #::sheep: lines only count at the very top of the file."]);
    expect(messages("#::sheep:project_name:x\nimport robocon\n#::sheep:enable_5v:true")).toEqual(["2: Ignored: #::sheep: lines only count at the very top of the file."]);
  });

  it("completes keys, then true or false for the power switches", () => {
    expect(headerCompletions([], "#::sheep:").map((c) => c.label)).toEqual(HEADER_KEYS);
    expect(headerCompletions(["#::sheep:project_name:Demo"], "#::sheep:ena").length).toBe(HEADER_KEYS.length);
    expect(headerCompletions([], "#::sheep:enable_12v:").map((c) => c.label)).toEqual(["true", "false"]);
    expect(headerCompletions([], "#::sheep:servo0_pos:")).toEqual([]);
  });

  it("completes nothing below the header, where the robot ignores it", () => {
    expect(headerCompletions(["import robocon"], "#::sheep:")).toEqual([]);
  });
});

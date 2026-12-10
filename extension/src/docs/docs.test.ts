import { describe, expect, it } from "vitest";
import { onlineDocsReachable, onlineDocsUrl, robotDocsPath, RULEBOOK } from "./docs";

describe("docs links", () => {
  it("builds the same page online and on the robot", () => {
    expect(onlineDocsUrl()).toBe("https://docs.robocon.uk/");
    expect(onlineDocsUrl("programming/motors/")).toBe("https://docs.robocon.uk/programming/motors/");
    expect(onlineDocsUrl(RULEBOOK)).toBe("https://docs.robocon.uk/assets/Rulebook.pdf");
    expect(robotDocsPath()).toBe("/docs/");
    expect(robotDocsPath(RULEBOOK)).toBe("/docs/assets/Rulebook.pdf");
  });

  it("reports the online docs as unreachable when the request fails or errors", async () => {
    expect(await onlineDocsReachable(async () => new Response(null, { status: 200 }))).toBe(true);
    expect(await onlineDocsReachable(async () => new Response(null, { status: 503 }))).toBe(false);
    expect(
      await onlineDocsReachable(async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe(false);
  });
});

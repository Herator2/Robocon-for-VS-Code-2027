import { describe, expect, it } from "vitest";
import { docsSource, onlineDocsUrl, robotDocsPath, RULEBOOK } from "./docs";

describe("docs links", () => {
  it("builds the same page online and on the robot", () => {
    expect(onlineDocsUrl()).toBe("https://docs.robocon.uk/");
    expect(onlineDocsUrl("programming/motors/")).toBe("https://docs.robocon.uk/programming/motors/");
    expect(onlineDocsUrl(RULEBOOK)).toBe("https://docs.robocon.uk/assets/Rulebook.pdf");
    expect(robotDocsPath()).toBe("/docs/");
    expect(robotDocsPath(RULEBOOK)).toBe("/docs/assets/Rulebook.pdf");
  });

  it("opens online unless the robot's Wi-Fi is the only network", () => {
    expect(docsSource({ switched: false, currentSsid: "HomeWiFi", robotSsid: "RoboCon2027-AB12" })).toBe("online");
    expect(docsSource({ switched: false })).toBe("online");
    // Switch mode has borrowed the only adapter.
    expect(docsSource({ switched: true, currentSsid: "RoboCon2027-AB12" })).toBe("robot");
    // Joined the robot's Wi-Fi by hand, configured or not.
    expect(docsSource({ switched: false, currentSsid: "RoboCon2027-AB12", robotSsid: "RoboCon2027-AB12" })).toBe("robot");
    expect(docsSource({ switched: false, currentSsid: "robocon2026-zz99" })).toBe("robot");
    expect(docsSource({ switched: false, currentSsid: "MyBot", robotSsid: "MyBot" })).toBe("robot");
  });
});

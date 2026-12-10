import { describe, expect, it } from "vitest";

// Runs against any Shepherd v5 URL: the fake core, or a real brain (ROBOT_URL=http://robot.local).
const robotUrl = process.env.ROBOT_URL;

describe.skipIf(!robotUrl)("shepherd v5 contract", () => {
  it("serves the offline docs", async () => {
    const res = await fetch(new URL("/docs/", robotUrl));
    expect(res.status).toBe(200);
  });
});

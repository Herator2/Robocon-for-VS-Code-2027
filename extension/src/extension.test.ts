import { expect, it } from "vitest";
import { deactivate } from "./extension";

it("deactivate is a no-op", () => {
  expect(deactivate()).toBeUndefined();
});

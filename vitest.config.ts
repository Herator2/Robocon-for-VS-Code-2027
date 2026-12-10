import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["{extension,fake-core}/src/**/*.test.ts"] } },
      {
        test: {
          name: "contract",
          include: ["test/contract/**/*.contract.test.ts"],
          globalSetup: ["test/contract/global-setup.ts"],
          testTimeout: 20_000,
        },
      },
    ],
  },
});

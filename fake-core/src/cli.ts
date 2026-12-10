#!/usr/bin/env node
import { startFakeCore } from "./server";

// FAKE_CORE_HOST=0.0.0.0 exposes the fake on the LAN, e.g. for the manual Wi-Fi test.
startFakeCore({ host: process.env.FAKE_CORE_HOST ?? "127.0.0.1" }).then((core) => {
  console.log(`fake core: http ${core.httpUrl}, ws ${core.wsUrl}, status ${core.statusUrl}`);
  const shutdown = () => void core.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
});

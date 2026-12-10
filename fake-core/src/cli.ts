#!/usr/bin/env node
import { startFakeCore } from "./server";

// FAKE_CORE_HOST=0.0.0.0 exposes the fake on the LAN, e.g. for the manual Wi-Fi test.
// FAKE_CORE_HTTP_PORT moves HTTP off 8080; point `robocon.host` at host:port to match. The websocket ports are fixed.
const httpPort = Number(process.env.FAKE_CORE_HTTP_PORT) || undefined;
startFakeCore({ host: process.env.FAKE_CORE_HOST ?? "127.0.0.1", ...(httpPort && { httpPort }) }).then((core) => {
  console.log(`fake core: http ${core.httpUrl}, ws ${core.wsUrl}, status ${core.statusUrl}`);
  const shutdown = () => void core.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
});

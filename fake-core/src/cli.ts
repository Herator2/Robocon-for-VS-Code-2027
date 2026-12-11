#!/usr/bin/env node
import { startFakeCore } from "./server";

// FAKE_CORE_HOST=0.0.0.0 exposes the fake on the LAN, e.g. for the manual Wi-Fi test.
// FAKE_CORE_HTTP_PORT, FAKE_CORE_WS_PORT and FAKE_CORE_STATUS_PORT move it off 8080, 5001 and 10100
// (0 picks a free port), so several fakes can run at once. Point `robocon.host` at host:port to match.
const port = (name: string) => {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : Number(value);
};
const ports = { httpPort: port("FAKE_CORE_HTTP_PORT"), wsPort: port("FAKE_CORE_WS_PORT"), statusPort: port("FAKE_CORE_STATUS_PORT") };
startFakeCore({
  host: process.env.FAKE_CORE_HOST ?? "127.0.0.1",
  ...Object.fromEntries(Object.entries(ports).filter(([, v]) => v !== undefined)),
}).then((core) => {
  console.log(`fake core: http ${core.httpUrl}, ws ${core.wsUrl}, status ${core.statusUrl}`);
  const shutdown = () => void core.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
});

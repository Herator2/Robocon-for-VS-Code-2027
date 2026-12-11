import { startFakeCore } from "robocon-fake-core";

// With ROBOT_URL set the tests run against that brain; otherwise against an in-process fake core.
export default async function setup() {
  if (process.env.ROBOT_URL) return;
  const core = await startFakeCore({ httpPort: 0, wsPort: 0, statusPort: 0 });
  process.env.ROBOT_URL = core.httpUrl;
  process.env.ROBOT_WS_PORT = new URL(core.wsUrl).port;
  process.env.ROBOT_STATUS_PORT = new URL(core.statusUrl).port;
  return () => core.close();
}

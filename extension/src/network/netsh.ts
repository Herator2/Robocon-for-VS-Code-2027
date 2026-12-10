import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { NetworkBackend, Run } from "./backend";

const escapeXml = (s: string) =>
  s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

/** A WPA2-PSK profile. `manual` stops Windows rejoining the robot's network on its own. */
export function profileXml(ssid: string, password: string): string {
  return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>${escapeXml(ssid)}</name>
  <SSIDConfig><SSID><name>${escapeXml(ssid)}</name></SSID></SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM><security>
    <authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption>
    <sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${escapeXml(password)}</keyMaterial></sharedKey>
  </security></MSM>
</WLANProfile>
`;
}

/** Windows. The token for a network is its SSID, which is also its profile name. */
export function netsh(run: Run): NetworkBackend {
  const wlan = (...args: string[]) => run("netsh", ["wlan", ...args]);
  const connect = (name: string, iface?: string) => wlan("connect", `name=${name}`, ...(iface ? [`interface=${iface}`] : []));
  return {
    async current() {
      // "BSSID" lines don't match: the pattern needs SSID at the start of the line.
      const out = await wlan("show", "interfaces");
      return /^\s*SSID\s*:\s*(.+?)\s*$/m.exec(out)?.[1];
    },

    async join(ssid, password, { iface } = {}) {
      // The profile holds the password in plain text, so keep it private and short-lived.
      const dir = await mkdtemp(path.join(tmpdir(), "robocon-wlan-"));
      try {
        const file = path.join(dir, "profile.xml");
        await writeFile(file, profileXml(ssid, password), { mode: 0o600 });
        await wlan("add", "profile", `filename=${file}`, "user=current", ...(iface ? [`interface=${iface}`] : []));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      await connect(ssid, iface);
    },

    async rejoin(network) {
      await connect(network);
    },
  };
}

import type { NetworkBackend, Run } from "./backend";

/** macOS. The token for a network is its SSID. */
export function networksetup(run: Run, homeNetwork: () => string | undefined): NetworkBackend {
  const ns = (...args: string[]) => run("networksetup", args);

  const wifiDevice = async (iface?: string) => {
    if (iface) return iface;
    const out = await ns("-listallhardwareports");
    const device = /Hardware Port: (?:Wi-Fi|AirPort)\s*\nDevice: (\S+)/.exec(out)?.[1];
    if (!device) throw new Error("No Wi-Fi interface found.");
    return device;
  };

  // `networksetup` exits 0 when joining fails and only says so in its output.
  const join = async (ssid: string, device: string, password?: string) => {
    const out = await ns("-setairportnetwork", device, ssid, ...(password === undefined ? [] : [password]));
    if (/failed|could not|error/i.test(out)) throw new Error(`Could not join ${ssid}: ${out.trim()}`);
  };

  return {
    async current() {
      const out = await ns("-getairportnetwork", await wifiDevice());
      const ssid = /^Current Wi-Fi Network: (.+)$/m.exec(out)?.[1]?.trim();
      // Recent macOS hides the SSID (reporting no network at all), so fall back to the saved home network.
      return ssid && !/redacted/i.test(ssid) ? ssid : homeNetwork();
    },

    async join(ssid, password, { iface } = {}) {
      await join(ssid, await wifiDevice(iface), password);
    },

    async rejoin(network) {
      await join(network, await wifiDevice());
    },
  };
}

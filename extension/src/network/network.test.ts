import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createBackend, type Run } from "./backend";
import { nmcli, splitTerse } from "./nmcli";
import { netsh, profileXml } from "./netsh";
import { networksetup } from "./networksetup";
import { RobotNetwork, type RobotNetworkConfig } from "./robotNetwork";

/** A runner that records calls and answers by command line prefix. */
function fakeRun(answers: Record<string, string> = {}) {
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    const line = [command, ...args].join(" ");
    calls.push(line);
    const key = Object.keys(answers).find((k) => line.startsWith(k));
    return key ? answers[key]! : "";
  };
  return { run, calls };
}

describe("nmcli", () => {
  it("splits terse output, honouring escapes", () => {
    expect(splitTerse("Cafe\\: Free:802-11-wireless")).toEqual(["Cafe: Free", "802-11-wireless"]);
  });

  it("reads the active wifi connection name", async () => {
    const { run } = fakeRun({
      "nmcli -t -f NAME,TYPE connection show --active": "lo:loopback\nWired connection 1:802-3-ethernet\nHome\\: 5G:802-11-wireless\n",
    });
    expect(await nmcli(run).current()).toBe("Home: 5G");
  });

  it("reports no wifi connection", async () => {
    expect(await nmcli(fakeRun({ "nmcli -t": "lo:loopback\n" }).run).current()).toBeUndefined();
  });

  const dongleSettings =
    "connection.interface-name wlx1 802-11-wireless.ssid RoboCon2027-ABCD wifi-sec.key-mgmt wpa-psk wifi-sec.psk pw ipv4.never-default yes ipv6.never-default yes";

  it("gives a dongle its own connection, kept off the default route before it connects", async () => {
    // The user's own profile for the SSID, pinned to their main adapter, must be left alone.
    const { run, calls } = fakeRun({ "nmcli -t -f NAME connection show": "Home\nRoboCon2027-ABCD\n" });
    await nmcli(run).join("RoboCon2027-ABCD", "pw", { iface: "wlx1", neverDefault: true });
    expect(calls).toEqual([
      "nmcli -t -f NAME connection show",
      `nmcli connection add type wifi con-name RoboCon2027-ABCD (Robocon dongle) ${dongleSettings}`,
      "nmcli connection up id RoboCon2027-ABCD (Robocon dongle)",
    ]);
  });

  it("updates the dongle connection it made before", async () => {
    const { run, calls } = fakeRun({ "nmcli -t -f NAME connection show": "RoboCon2027-ABCD (Robocon dongle)\n" });
    await nmcli(run).join("RoboCon2027-ABCD", "pw", { iface: "wlx1", neverDefault: true });
    expect(calls.slice(1)).toEqual([
      `nmcli connection modify id RoboCon2027-ABCD (Robocon dongle) ${dongleSettings}`,
      "nmcli connection up id RoboCon2027-ABCD (Robocon dongle)",
    ]);
  });

  it("switch mode joins with wifi connect", async () => {
    const { run, calls } = fakeRun();
    await nmcli(run).join("RoboCon2027-ABCD", "pw");
    expect(calls).toEqual(["nmcli device wifi connect RoboCon2027-ABCD password pw"]);
  });

  it("rejoins by connection name", async () => {
    const { run, calls } = fakeRun();
    await nmcli(run).rejoin("Home");
    expect(calls).toEqual(["nmcli connection up id Home"]);
  });
});

describe("netsh", () => {
  const interfaces = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    State                  : connected
    SSID                   : Home Wifi
    BSSID                  : aa:bb:cc:dd:ee:ff
    Signal                 : 90%
`;

  it("reads the SSID, not the BSSID", async () => {
    expect(await netsh(fakeRun({ "netsh wlan show interfaces": interfaces }).run).current()).toBe("Home Wifi");
  });

  it("adds a profile from a private file, then connects", async () => {
    let profile = "";
    const calls: string[] = [];
    const run: Run = async (command, args) => {
      calls.push([command, ...args].join(" ").replace(/filename=\S+/, "filename=FILE"));
      const file = /^filename=(.*)$/.exec(args.find((a) => a.startsWith("filename=")) ?? "")?.[1];
      if (file) profile = readFileSync(file, "utf8");
      return "";
    };
    await netsh(run).join("Robo<&>", "p&ss", { iface: "Wi-Fi 2" });
    expect(profile).toContain("<name>Robo&lt;&amp;&gt;</name>");
    expect(profile).toContain("<keyMaterial>p&amp;ss</keyMaterial>");
    expect(calls).toEqual([
      "netsh wlan add profile filename=FILE user=current interface=Wi-Fi 2",
      "netsh wlan connect name=Robo<&> interface=Wi-Fi 2",
    ]);
  });

  it("removes the profile file afterwards", async () => {
    let file = "";
    const run: Run = async (_c, args) => {
      file = /^filename=(.*)$/.exec(args.find((a) => a.startsWith("filename=")) ?? "")?.[1] ?? file;
      return "";
    };
    await netsh(run).join("R", "pw");
    expect(file).not.toBe("");
    expect(existsSync(file)).toBe(false);
  });

  it("generates a manual-connect profile", () => {
    expect(profileXml("R", "pw")).toContain("<connectionMode>manual</connectionMode>");
  });
});

describe("networksetup", () => {
  const ports = "Hardware Port: Ethernet\nDevice: en5\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: aa\n";

  it("reads the current network", async () => {
    const { run } = fakeRun({ "networksetup -listallhardwareports": ports, "networksetup -getairportnetwork en0": "Current Wi-Fi Network: Home\n" });
    expect(await networksetup(run, () => "Saved").current()).toBe("Home");
  });

  it("falls back to the home network when the SSID is hidden", async () => {
    const { run } = fakeRun({
      "networksetup -listallhardwareports": ports,
      "networksetup -getairportnetwork": "You are not associated with an AirPort network.\n",
    });
    expect(await networksetup(run, () => "Saved").current()).toBe("Saved");
    expect(await networksetup(run, () => undefined).current()).toBeUndefined();
  });

  it("joins on the Wi-Fi device, or the dongle's", async () => {
    const { run, calls } = fakeRun({ "networksetup -listallhardwareports": ports });
    await networksetup(run, () => undefined).join("R", "pw");
    await networksetup(run, () => undefined).join("R", "pw", { iface: "en7" });
    expect(calls.filter((c) => c.includes("-setairportnetwork"))).toEqual([
      "networksetup -setairportnetwork en0 R pw",
      "networksetup -setairportnetwork en7 R pw",
    ]);
  });

  it("treats a failure message as an error even though the exit code is 0", async () => {
    const { run } = fakeRun({ "networksetup -listallhardwareports": ports, "networksetup -setairportnetwork": "Failed to join network R.\n" });
    await expect(networksetup(run, () => undefined).join("R", "pw")).rejects.toThrow("Could not join R");
  });
});

describe("createBackend", () => {
  it("rejects unsupported platforms", () => {
    expect(() => createBackend("freebsd")).toThrow("not supported");
  });
});

describe("RobotNetwork", () => {
  const config: RobotNetworkConfig = { ssid: "Robo", password: "pw", mode: "switch" };

  function setup(opts: { config?: RobotNetworkConfig | undefined; current?: string; reachableAfterJoin?: boolean; joinFails?: boolean }) {
    const log: string[] = [];
    let onRobot = false;
    const backend = {
      current: async () => opts.current,
      join: async (ssid: string, _pw: string, o?: unknown) => {
        log.push(`join ${ssid} ${JSON.stringify(o)}`);
        if (opts.joinFails) throw new Error("no such network");
        onRobot = true;
      },
      rejoin: async (n: string) => void log.push(`rejoin ${n}`),
    };
    const network = new RobotNetwork(backend, async () => onRobot && opts.reachableAfterJoin !== false, async () => ("config" in opts ? opts.config : config), {
      timeoutMs: 30,
      intervalMs: 5,
    });
    return { network, log };
  }

  it("does nothing if the robot is already reachable", async () => {
    const network = new RobotNetwork({} as never, async () => true, async () => config);
    await network.ensureReachable();
    expect(network.switched).toBe(false);
  });

  it("switches, then returns to the original network on release", async () => {
    const { network, log } = setup({ current: "Home" });
    await network.ensureReachable();
    expect(network.switched).toBe(true);
    await network.release();
    expect(network.switched).toBe(false);
    expect(log).toEqual(["join Robo {}", "rejoin Home"]);
  });

  it("release does nothing when it never switched", async () => {
    const { network, log } = setup({ current: "Home" });
    await network.release();
    expect(log).toEqual([]);
  });

  it("dongle mode joins on the dongle without remembering anything", async () => {
    const { network, log } = setup({ config: { ...config, mode: "dongle", iface: "wlx1" }, current: "Home" });
    await network.ensureReachable();
    await network.release();
    expect(log).toEqual(['join Robo {"iface":"wlx1","neverDefault":true}']);
  });

  it("goes back if the robot never answers", async () => {
    const { network, log } = setup({ current: "Home", reachableAfterJoin: false });
    await expect(network.ensureReachable()).rejects.toThrow("did not answer");
    expect(log).toEqual(["join Robo {}", "rejoin Home"]);
    expect(network.switched).toBe(false);
  });

  it("goes back if joining fails", async () => {
    const { network, log } = setup({ current: "Home", joinFails: true });
    await expect(network.ensureReachable()).rejects.toThrow("no such network");
    expect(log).toEqual(["join Robo {}", "rejoin Home"]);
  });

  it("asks for setup when the robot has no network configured", async () => {
    const { network } = setup({ config: undefined });
    await expect(network.ensureReachable()).rejects.toThrow("Add Robot");
  });
});

import type { NetworkBackend, Run } from "./backend";

/** Split one line of `nmcli -t` output on unescaped colons. */
export function splitTerse(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\" && i + 1 < line.length) field += line[++i];
    else if (line[i] === ":") {
      fields.push(field);
      field = "";
    }
    else field += line[i];
  }
  return [...fields, field];
}

/** The NetworkManager connection dongle mode keeps for a robot's network. */
export const dongleConnectionName = (ssid: string) => `${ssid} (Robocon dongle)`;

/** Linux, through NetworkManager. The token for a network is its connection name. */
export function nmcli(run: Run): NetworkBackend {
  const nm = (...args: string[]) => run("nmcli", args);
  return {
    async current() {
      const out = await nm("-t", "-f", "NAME,TYPE", "connection", "show", "--active");
      for (const line of out.split("\n")) {
        const [name, type] = splitTerse(line);
        if (type === "802-11-wireless") return name;
      }
      return undefined;
    },

    async join(ssid, password, { iface, neverDefault } = {}) {
      if (!neverDefault) {
        await nm("device", "wifi", "connect", ssid, "password", password, ...(iface ? ["ifname", iface] : []));
        return;
      }
      // A connection of our own, so one the user already has for this SSID (often pinned to their main
      // adapter) is never changed, and never-default is set before connecting: the robot's DHCP does push
      // a default route.
      const name = dongleConnectionName(ssid);
      const settings = [
        "connection.interface-name", iface ?? "",
        "802-11-wireless.ssid", ssid,
        "wifi-sec.key-mgmt", "wpa-psk",
        "wifi-sec.psk", password,
        "ipv4.never-default", "yes",
        "ipv6.never-default", "yes",
      ];
      const names = (await nm("-t", "-f", "NAME", "connection", "show")).split("\n").map((l) => splitTerse(l)[0]);
      if (names.includes(name)) await nm("connection", "modify", "id", name, ...settings);
      else await nm("connection", "add", "type", "wifi", "con-name", name, ...settings);
      await nm("connection", "up", "id", name);
    },

    async rejoin(network) {
      await nm("connection", "up", "id", network);
    },
  };
}

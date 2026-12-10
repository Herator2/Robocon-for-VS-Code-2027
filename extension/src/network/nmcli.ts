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
      const ifname = iface ? ["ifname", iface] : [];
      await nm("device", "wifi", "connect", ssid, "password", password, ...ifname);
      if (neverDefault) {
        // `wifi connect` names the new connection after the SSID.
        await nm("connection", "modify", "id", ssid, "ipv4.never-default", "yes");
        await nm("connection", "up", "id", ssid, ...ifname);
      }
    },

    async rejoin(network) {
      await nm("connection", "up", "id", network);
    },
  };
}

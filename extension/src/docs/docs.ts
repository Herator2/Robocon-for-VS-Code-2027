/** The public RoboCon docs. The robot serves a copy of the same site under /docs/. */
export const ONLINE_DOCS = "https://docs.robocon.uk/";

/** A page of the docs site, relative to its root, like "programming/motors/" or "assets/Rulebook.pdf". */
export type DocsPage = string;

export const RULEBOOK: DocsPage = "assets/Rulebook.pdf";

export const onlineDocsUrl = (page: DocsPage = "") => new URL(page, ONLINE_DOCS).href;

/** The same page on the robot's offline copy, as a path on its web server. */
export const robotDocsPath = (page: DocsPage = "") => `/docs/${page}`;

/** Robot networks are named RoboConYYYY-XXXX. */
const ROBOT_SSID = /^RoboCon\d{4}-/i;

/**
 * Where to open the docs from. Always online, unless the robot's Wi-Fi is this computer's only
 * network: switch mode has borrowed the adapter, or the Wi-Fi it is on is a robot's.
 * A dongle keeps the main Wi-Fi, so it doesn't count.
 */
export function docsSource(network: { switched: boolean; currentSsid?: string; robotSsid?: string }): "online" | "robot" {
  if (network.switched) return "robot";
  const current = network.currentSsid;
  if (current && (current === network.robotSsid || ROBOT_SSID.test(current))) return "robot";
  return "online";
}

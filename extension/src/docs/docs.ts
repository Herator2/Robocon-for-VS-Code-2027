/** The public RoboCon docs. The robot serves a copy of the same site under /docs/. */
export const ONLINE_DOCS = "https://docs.robocon.uk/";

/** A page of the docs site, relative to its root, like "programming/motors/" or "assets/Rulebook.pdf". */
export type DocsPage = string;

export const RULEBOOK: DocsPage = "assets/Rulebook.pdf";

export const onlineDocsUrl = (page: DocsPage = "") => new URL(page, ONLINE_DOCS).href;

/** The same page on the robot's offline copy, as a path on its web server. */
export const robotDocsPath = (page: DocsPage = "") => `/docs/${page}`;

/** True if the online docs answer: false offline, or while this computer is on the robot's network. */
export async function onlineDocsReachable(fetchImpl: typeof fetch = fetch, timeoutMs = 2500): Promise<boolean> {
  try {
    const res = await fetchImpl(ONLINE_DOCS, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

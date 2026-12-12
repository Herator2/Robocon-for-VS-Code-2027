/** The folder of `robocon` stubs, in the extension and in its global storage. */
export const STUBS_FOLDER = "typings";

/** True if `entry` (a python.analysis.extraPaths item) is a copy of our stubs in `storageFolder`'s name. */
export function isOurStubPath(entry: string, storageFolderName: string): boolean {
  const parts = entry.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts.at(-1) === STUBS_FOLDER && parts.at(-2) === storageFolderName;
}

/** `entries` with ours replaced by `stubPath`, or undefined if nothing changes. */
export function withStubPath(entries: readonly string[], stubPath: string, isOurs: (entry: string) => boolean): string[] | undefined {
  const next = [...entries.filter((e) => !isOurs(e)), stubPath];
  return sameList(entries, next) ? undefined : next;
}

/** `entries` without ours, or undefined if none were there. */
export function withoutStubPath(entries: readonly string[], isOurs: (entry: string) => boolean): string[] | undefined {
  const next = entries.filter((e) => !isOurs(e));
  return next.length === entries.length ? undefined : next;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** True if this Python source is written for the robot. */
export function looksLikeRobotCode(text: string): boolean {
  return /^[ \t]*(import|from)[ \t]+(robocon|robot)\b/m.test(text) || /^#::sheep:/m.test(text);
}

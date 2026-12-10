import { COMP_LIMIT_MS, type RunSession } from "../run/session";

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Status bar label: run state, the comp countdown, and a health warning. */
export function statusText(session: Pick<RunSession, "state" | "run" | "offline" | "isConnected">, now = Date.now()): string {
  if (!session.isConnected) return "$(debug-disconnect) Robot: disconnected";
  let text = `$(circuit-board) Robot: ${session.state ?? "…"}`;
  const { run } = session;
  if (session.state === "running" && run?.mode === "comp") {
    text += ` ${clock(COMP_LIMIT_MS - (now - run.startedAt.getTime()))}`;
  }
  if (session.offline.length) text += ` $(warning) ${session.offline.join(", ")} offline`;
  return text;
}

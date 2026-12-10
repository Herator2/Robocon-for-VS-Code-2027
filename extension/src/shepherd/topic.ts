import WebSocket from "ws";

export interface TopicHandlers {
  /** Fires on every (re)connect. The robot replays its state/log then, so consumers reset here. */
  onOpen(): void;
  onMessage(data: Buffer): void;
  onClose(): void;
}

/** A websocket subscription that reconnects until closed. */
export function subscribe(url: string, handlers: TopicHandlers, retryMs = 1000): { close(): void } {
  let socket: WebSocket | undefined;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;

  const connect = () => {
    const ws = new WebSocket(url);
    socket = ws;
    ws.on("open", handlers.onOpen);
    ws.on("message", (data) => handlers.onMessage(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)));
    ws.on("error", () => {}); // `close` always follows
    ws.on("close", () => {
      if (closed) return;
      handlers.onClose();
      timer = setTimeout(connect, retryMs);
    });
  };
  connect();

  return {
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.terminate();
    },
  };
}

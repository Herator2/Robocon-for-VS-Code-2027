import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { subscribe } from "../shepherd/topic";

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, "-");
const extension = (image: Buffer) => (image[0] === 0x89 ? "png" : "jpg");

/** The robot's camera topic, which sends each frame as base64 text (optionally a data URI). */
export class CameraFeed extends EventEmitter<{ frame: [Buffer] }> {
  /** The most recent frame, as image bytes. */
  last?: Buffer;
  private subscription?: { close(): void };
  private recording?: { dir: string; count: number };

  constructor(private readonly url: string) {
    super();
  }

  /** Connect. The robot only streams while someone is listening, so call `stop` when done. */
  start(): void {
    this.subscription ??= subscribe(this.url, {
      onOpen: () => {},
      onClose: () => {},
      onMessage: (data) => this.onFrame(data),
    });
  }

  stop(): void {
    this.subscription?.close();
    this.subscription = undefined;
    this.recording = undefined;
  }

  get isRecording(): boolean {
    return this.recording !== undefined;
  }

  /** Frames saved so far by the current recording. */
  get recordedFrames(): number {
    return this.recording?.count ?? 0;
  }

  /** Save the latest frame under `<workspace>/.robocon/snapshots/` and return its path. */
  snapshot(workspace: string): string {
    if (!this.last) throw new Error("No camera frame has arrived yet.");
    const dir = path.join(workspace, ".robocon", "snapshots");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${stamp()}.${extension(this.last)}`);
    writeFileSync(file, this.last);
    return file;
  }

  /** Save every frame from now on as numbered images in a new folder, and return that folder. */
  startRecording(workspace: string): string {
    const dir = path.join(workspace, ".robocon", "recordings", stamp());
    mkdirSync(dir, { recursive: true });
    this.recording = { dir, count: 0 };
    return dir;
  }

  /** Stop recording and return how many frames were saved. */
  stopRecording(): number {
    const count = this.recording?.count ?? 0;
    this.recording = undefined;
    return count;
  }

  private onFrame(data: Buffer): void {
    const image = Buffer.from(data.toString("utf8").replace(/^data:[^,]*,/, ""), "base64");
    if (!image.length) return;
    this.last = image;
    if (this.recording) {
      const n = String(++this.recording.count).padStart(6, "0");
      writeFileSync(path.join(this.recording.dir, `frame-${n}.${extension(image)}`), image);
    }
    this.emit("frame", image);
  }
}

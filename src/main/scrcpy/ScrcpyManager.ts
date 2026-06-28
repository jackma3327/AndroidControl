/**
 * Owns all live scrcpy sessions and forwards their video packets / lifecycle
 * to the renderer. One manager per app; keyed by session id so the renderer
 * can run several mirrors at once (the basis for the group-control grid).
 */

import type { WebContents } from "electron";

import { IpcChannel } from "../../shared/ipc.js";
import type { AdbClient } from "../adb/AdbClient.js";
import type {
  ScrcpyControl,
  ScrcpyMeta,
  ScrcpyStartOptions,
  ScrcpyVideoPacket,
} from "../../shared/types.js";
import { ScrcpySession } from "./ScrcpySession.js";

export class ScrcpyManager {
  private sessions = new Map<string, ScrcpySession>();

  constructor(private readonly adb: AdbClient) {}

  async start(
    sender: WebContents,
    serial: string,
    opts: ScrcpyStartOptions,
  ): Promise<ScrcpyMeta> {
    const session = new ScrcpySession(this.adb, serial, opts);

    session.on("packet", (pkt) => {
      if (sender.isDestroyed()) return;
      const payload: ScrcpyVideoPacket = {
        sessionId: session.id,
        type: pkt.config ? "config" : "frame",
        keyframe: pkt.keyframe,
        ptsMicros: Number(pkt.pts),
        data: pkt.data,
      };
      sender.send(IpcChannel.EvtScrcpyPacket, payload);
    });

    session.on("closed", (reason) => {
      this.sessions.delete(session.id);
      if (!sender.isDestroyed()) {
        sender.send(IpcChannel.EvtScrcpyClosed, { sessionId: session.id, reason });
      }
    });

    const meta = await session.start();
    this.sessions.set(session.id, session);
    return meta;
  }

  control(sessionId: string, msg: ScrcpyControl): void {
    this.sessions.get(sessionId)?.sendControl(msg);
  }

  async stop(sessionId: string): Promise<void> {
    await this.sessions.get(sessionId)?.stop();
  }

  /** Tear down everything (called on app quit / window close). */
  async stopAll(): Promise<void> {
    await Promise.all([...this.sessions.values()].map((s) => s.stop()));
    this.sessions.clear();
  }
}

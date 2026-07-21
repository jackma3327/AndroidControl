import { randomUUID } from "node:crypto";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

import type { WebContents } from "electron";

import { IpcChannel } from "../../shared/ipc.js";
import type { LogcatClosed, LogcatLine, LogcatStartResult } from "../../shared/types.js";
import type { AdbClient } from "../adb/AdbClient.js";

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/;

type Session = {
  child: ChildProcessWithoutNullStreams;
  sender: WebContents;
  intentionalStop: boolean;
};

/** Split arbitrary process chunks into complete lines while retaining the tail. */
export function appendLogcatChunk(
  pending: string,
  chunk: string,
): { lines: string[]; pending: string } {
  const parts = `${pending}${chunk}`.split(/\r?\n/);
  return { lines: parts.slice(0, -1), pending: parts.at(-1) ?? "" };
}

/** Owns package-scoped, live `adb logcat` processes. */
export class LogcatManager {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly adb: AdbClient) {}

  async start(sender: WebContents, serial: string, packageName: string): Promise<LogcatStartResult> {
    if (!PACKAGE_NAME.test(packageName)) throw new Error("应用包名格式不正确。");

    const pidResult = await this.adb.shell(serial, `pidof ${packageName}`, 5_000);
    const pidText = pidResult.stdout.trim().split(/\s+/)[0];
    const pid = Number(pidText);
    if (!Number.isInteger(pid) || pid <= 0) {
      throw new Error(`应用 ${packageName} 尚未运行，请先在手机上打开应用。`);
    }

    const sessionId = randomUUID();
    const child = this.adb.spawn([
      "-s",
      serial,
      "logcat",
      "-v",
      "threadtime",
      "-T",
      "1",
      "--pid",
      String(pid),
    ]);
    const session: Session = { child, sender, intentionalStop: false };
    this.sessions.set(sessionId, session);

    let stdoutTail = "";
    let stderrTail = "";
    const sendLine = (text: string) => {
      if (!text || sender.isDestroyed()) return;
      const line: LogcatLine = { sessionId, text };
      sender.send(IpcChannel.EvtLogcatLine, line);
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const parsed = appendLogcatChunk(stdoutTail, chunk);
      stdoutTail = parsed.pending;
      parsed.lines.forEach(sendLine);
    });
    child.stderr.on("data", (chunk: string) => {
      const parsed = appendLogcatChunk(stderrTail, chunk);
      stderrTail = parsed.pending;
      parsed.lines.forEach((line) => sendLine(`[adb] ${line}`));
    });
    child.once("error", (error) => sendLine(`[adb] ${error.message}`));
    child.once("close", (code, signal) => {
      if (stdoutTail) sendLine(stdoutTail);
      if (stderrTail) sendLine(`[adb] ${stderrTail}`);
      this.sessions.delete(sessionId);
      if (!sender.isDestroyed()) {
        const closed: LogcatClosed = {
          sessionId,
          reason: session.intentionalStop
            ? "已停止"
            : `日志进程已结束${code === null ? "" : `（退出码 ${code}）`}${signal ? `，信号 ${signal}` : ""}`,
        };
        sender.send(IpcChannel.EvtLogcatClosed, closed);
      }
    });
    sender.once("destroyed", () => this.stop(sessionId));

    return { sessionId, serial, packageName, pid };
  }

  stop(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.intentionalStop = true;
    session.child.kill();
  }
}

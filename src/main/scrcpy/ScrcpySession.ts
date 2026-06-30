/**
 * One scrcpy mirroring session for a single device.
 *
 * Flow (reverse tunnel, the scrcpy default):
 *   1. push scrcpy-server.jar to the device
 *   2. listen on an ephemeral localhost TCP port
 *   3. `adb reverse localabstract:scrcpy_<scid> tcp:<port>`
 *   4. spawn the server via app_process; it dials back our port
 *   5. accept video socket (+control socket), read the handshake, then demux
 *
 * The H.264/H.265 packets are emitted as events; decoding happens in the
 * renderer via WebCodecs. Control events are written to the control socket.
 *
 * NOTE: this requires a matching scrcpy-server binary. Provide its host path
 * via SCRCPY_SERVER_JAR and its version via SCRCPY_SERVER_VERSION (must match).
 */

import { randomInt } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer, type Server, type Socket } from "node:net";

import type { AdbClient } from "../adb/AdbClient.js";
import { resolveServerJar as resolveBundledServerJar } from "../bin.js";
import type {
  ScrcpyControl,
  ScrcpyMeta,
  ScrcpyStartOptions,
} from "../../shared/types.js";
import {
  CODEC_META_LENGTH,
  DEVICE_NAME_LENGTH,
  VideoDemuxer,
  encodeControl,
  parseVideoHandshakeHeader,
  type VideoPacket,
} from "./protocol.js";

const REMOTE_JAR = "/data/local/tmp/scrcpy-server.jar";
const SOCKET_HANDSHAKE_TIMEOUT_MS = 15_000;
const MAX_JAVA_SIGNED_INT = 0x7fffffff;

export interface ScrcpySessionEvents {
  packet: (packet: VideoPacket) => void;
  closed: (reason: string) => void;
}

export interface ScrcpySession {
  on<E extends keyof ScrcpySessionEvents>(e: E, cb: ScrcpySessionEvents[E]): this;
}

export class ScrcpySession extends EventEmitter {
  readonly id: string;
  private readonly scid: string;
  private server: Server | null = null;
  private videoSocket: Socket | null = null;
  private controlSocket: Socket | null = null;
  private serverProc: ReturnType<AdbClient["spawn"]> | null = null;
  private closed = false;

  constructor(
    private readonly adb: AdbClient,
    private readonly serial: string,
    private readonly opts: ScrcpyStartOptions = {},
  ) {
    super();
    this.scid = createScrcpyScid();
    this.id = `${serial}#${this.scid}`;
  }

  /** Start mirroring and resolve once the stream handshake completes. */
  async start(): Promise<ScrcpyMeta> {
    const jar = resolveServerJar();
    const version = resolveServerVersion();

    // 1. Push the server jar.
    const pushRes = await this.adb.exec([
      "-s",
      this.serial,
      "push",
      jar,
      REMOTE_JAR,
    ]);
    if (pushRes.code !== 0) {
      throw new Error(`scrcpy: failed to push server jar: ${pushRes.stderr.trim()}`);
    }

    // 2. Listen, 3. reverse, 4. spawn — then await the handshake.
    const port = await this.listen();
    const localAbstract = `localabstract:scrcpy_${this.scid}`;
    const revRes = await this.adb.exec([
      "-s",
      this.serial,
      "reverse",
      localAbstract,
      `tcp:${port}`,
    ]);
    if (revRes.code !== 0) {
      await this.cleanup();
      throw new Error(`scrcpy: reverse tunnel failed: ${revRes.stderr.trim()}`);
    }

    try {
      this.spawnServer(version);
      const meta = await this.awaitHandshake();
      return meta;
    } catch (err) {
      await this.cleanup();
      throw err;
    }
  }

  sendControl(msg: ScrcpyControl): void {
    if (!this.controlSocket || this.controlSocket.destroyed) return;
    this.controlSocket.write(encodeControl(msg));
  }

  async stop(): Promise<void> {
    await this.cleanup("stopped by user");
  }

  // --- internals ---

  private listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer();
      this.server = server;
      server.on("error", reject);
      server.on("connection", (socket) => this.onConnection(socket));
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") resolve(addr.port);
        else reject(new Error("scrcpy: failed to bind local port"));
      });
    });
  }

  private spawnServer(version: string): void {
    const args = [
      "-s",
      this.serial,
      "shell",
      `CLASSPATH=${REMOTE_JAR}`,
      "app_process",
      "/",
      "com.genymobile.scrcpy.Server",
      version,
      `scid=${this.scid}`,
      "log_level=warn",
      "tunnel_forward=false",
      "audio=false",
      "control=true",
      "cleanup=true",
      `video_bit_rate=${this.opts.videoBitRate ?? 8_000_000}`,
      `max_size=${this.opts.maxSize ?? 1280}`,
      ...(this.opts.maxFps ? [`max_fps=${this.opts.maxFps}`] : []),
      ...(this.opts.stayAwake ? ["stay_awake=true"] : []),
      ...(this.opts.lockOrientation !== undefined && this.opts.lockOrientation >= 0
        ? [`lock_video_orientation=${this.opts.lockOrientation}`]
        : []),
    ];
    const proc = this.adb.spawn(args);
    this.serverProc = proc;
    proc.stderr.on("data", (d: Buffer) => {
      // Surface server-side errors but don't spam; warn level only.
      const text = d.toString().trim();
      if (text) process.stderr.write(`[scrcpy-server ${this.serial}] ${text}\n`);
    });
    proc.on("exit", (code) => {
      if (!this.closed) void this.cleanup(`server exited (code ${code})`);
    });
  }

  private pendingSockets: Socket[] = [];
  private handshakeResolve: ((meta: ScrcpyMeta) => void) | null = null;
  private handshakeReject: ((err: Error) => void) | null = null;

  private awaitHandshake(): Promise<ScrcpyMeta> {
    return new Promise((resolve, reject) => {
      this.handshakeResolve = resolve;
      this.handshakeReject = reject;
      setTimeout(() => {
        if (this.handshakeReject) {
          this.handshakeReject(new Error("scrcpy: handshake timed out"));
          this.handshakeReject = null;
        }
      }, SOCKET_HANDSHAKE_TIMEOUT_MS);
    });
  }

  private onConnection(socket: Socket): void {
    socket.setNoDelay(true);
    this.pendingSockets.push(socket);
    // First connection = video, second = control (audio disabled).
    if (this.pendingSockets.length === 1) {
      this.videoSocket = socket;
      void this.readVideoHandshake(socket);
    } else if (this.pendingSockets.length === 2) {
      this.controlSocket = socket;
      socket.on("error", () => void this.cleanup("control socket error"));
    }
  }

  private async readVideoHandshake(socket: Socket): Promise<void> {
    const reader = new ByteReader(socket);
    try {
      const nameBuf = await reader.readExactly(DEVICE_NAME_LENGTH);
      const metaBuf = await reader.readExactly(CODEC_META_LENGTH);
      const header = parseVideoHandshakeHeader(Buffer.concat([nameBuf, metaBuf]));

      const meta: ScrcpyMeta = {
        sessionId: this.id,
        serial: this.serial,
        deviceName: header.deviceName,
        width: header.width,
        height: header.height,
        codec: header.codec,
      };

      // Switch the reader into streaming mode -> demuxer -> packet events.
      const demuxer = new VideoDemuxer();
      reader.stream((chunk) => {
        for (const pkt of demuxer.push(chunk)) this.emit("packet", pkt);
      });
      socket.on("error", () => void this.cleanup("video socket error"));

      if (this.handshakeResolve) {
        this.handshakeResolve(meta);
        this.handshakeResolve = null;
        this.handshakeReject = null;
      }
    } catch (err) {
      if (this.handshakeReject) {
        this.handshakeReject(err instanceof Error ? err : new Error(String(err)));
        this.handshakeReject = null;
      }
    }
  }

  private async cleanup(reason = "closed"): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    this.videoSocket?.destroy();
    this.controlSocket?.destroy();
    this.server?.close();
    if (this.serverProc && !this.serverProc.killed) this.serverProc.kill();

    // Remove the reverse tunnel (best effort).
    try {
      await this.adb.exec([
        "-s",
        this.serial,
        "reverse",
        "--remove",
        `localabstract:scrcpy_${this.scid}`,
      ]);
    } catch {
      // ignore
    }

    this.emit("closed", reason);
  }
}

export function createScrcpyScid(): string {
  return randomInt(1, MAX_JAVA_SIGNED_INT + 1).toString(16);
}

/**
 * Reads a known number of bytes from a socket, then hands the remaining stream
 * to a callback. Used to parse the fixed handshake before demuxing.
 */
class ByteReader {
  private buf: Buffer = Buffer.alloc(0);
  private want: { n: number; resolve: (b: Buffer) => void; reject: (e: Error) => void } | null = null;
  private streamCb: ((chunk: Buffer) => void) | null = null;

  constructor(socket: Socket) {
    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("close", () => this.want?.reject(new Error("socket closed")));
  }

  readExactly(n: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      this.want = { n, resolve, reject };
      this.tryResolve();
    });
  }

  /** Switch to streaming: flush buffered remainder, forward future chunks. */
  stream(cb: (chunk: Buffer) => void): void {
    this.streamCb = cb;
    if (this.buf.length > 0) {
      const rest = this.buf;
      this.buf = Buffer.alloc(0);
      cb(rest);
    }
  }

  private onData(chunk: Buffer): void {
    if (this.streamCb) {
      this.streamCb(chunk);
      return;
    }
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    this.tryResolve();
  }

  private tryResolve(): void {
    if (!this.want || this.buf.length < this.want.n) return;
    const { n, resolve } = this.want;
    this.want = null;
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    resolve(Buffer.from(out));
  }
}

function resolveServerJar(): string {
  // Env override → bundled resources/bin/scrcpy-server → error.
  const jar = resolveBundledServerJar();
  if (!jar) {
    throw new Error(
      "scrcpy server jar not configured. Set SCRCPY_SERVER_JAR to a scrcpy-server " +
        "binary path (and SCRCPY_SERVER_VERSION to its matching version).",
    );
  }
  return jar;
}

function resolveServerVersion(): string {
  return process.env.SCRCPY_SERVER_VERSION?.trim() || "2.4";
}

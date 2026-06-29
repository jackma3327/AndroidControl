/**
 * Thin wrapper around the `adb` binary.
 *
 * We shell out to adb rather than pulling in a JS adb implementation: it's the
 * reference behaviour, supports every command, and lets us bundle a pinned adb
 * binary later (see resolveAdbPath). All calls are non-interactive.
 */

import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";

import type { AdbStatus, DeviceState, DeviceSummary, ShellResult } from "../../shared/types.js";
import { resolveAdbPath } from "../bin.js";

export { resolveAdbPath };

const execFileAsync = promisify(execFile);

/** Max bytes to buffer from a single adb invocation (10 MiB). */
const MAX_BUFFER = 10 * 1024 * 1024;

export class AdbClient {
  constructor(private readonly adbPath: string = resolveAdbPath()) {}

  /** Run `adb <args>` and capture stdout/stderr. Throws on spawn failure. */
  async exec(
    args: string[],
    opts: { timeoutMs?: number } = {},
  ): Promise<ShellResult> {
    try {
      const { stdout, stderr } = await execFileAsync(this.adbPath, args, {
        maxBuffer: MAX_BUFFER,
        timeout: opts.timeoutMs ?? 30_000,
        windowsHide: true,
      });
      return { stdout, stderr, code: 0 };
    } catch (err) {
      const e = err as NodeJS.ErrnoException & {
        stdout?: string;
        stderr?: string;
        code?: number | string;
      };
      if (e.code === "ENOENT") {
        throw new AdbNotFoundError(this.adbPath);
      }
      // Non-zero exit: surface output instead of throwing, callers decide.
      return {
        stdout: e.stdout ?? "",
        stderr: e.stderr ?? e.message,
        code: typeof e.code === "number" ? e.code : 1,
      };
    }
  }

  /** Run a shell command on a specific device. */
  shell(serial: string, command: string, timeoutMs?: number): Promise<ShellResult> {
    return this.exec(["-s", serial, "shell", command], { timeoutMs });
  }

  /**
   * Spawn a long-running adb process (e.g. the scrcpy server). Caller owns the
   * lifecycle. Throws AdbNotFoundError if the binary is missing.
   */
  spawn(args: string[]): ChildProcessWithoutNullStreams {
    return spawn(this.adbPath, args, { windowsHide: true });
  }

  /**
   * Run adb and capture raw stdout *bytes* — for binary output like
   * `exec-out screencap`, where the string-based exec would corrupt the data.
   */
  execBinary(args: string[], timeoutMs = 30_000): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.adbPath, args, { windowsHide: true });
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("adb timed out"));
      }, timeoutMs);
      child.stdout.on("data", (c: Buffer) => chunks.push(c));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new AdbNotFoundError(this.adbPath) : e);
      });
      child.on("close", () => {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks));
      });
    });
  }

  async status(): Promise<AdbStatus> {
    try {
      const res = await this.exec(["version"], { timeoutMs: 5_000 });
      const version = res.stdout.split("\n")[0]?.trim();
      return { available: res.code === 0, path: this.adbPath, version };
    } catch (err) {
      return {
        available: false,
        path: this.adbPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Parse `adb devices -l` into structured summaries. */
  async listDevices(): Promise<DeviceSummary[]> {
    const res = await this.exec(["devices", "-l"], { timeoutMs: 5_000 });
    return parseDevicesOutput(res.stdout);
  }
}

export class AdbNotFoundError extends Error {
  constructor(path: string) {
    super(
      `adb binary not found at "${path}". Install Android platform-tools or set ANDROIDCONTROL_ADB.`,
    );
    this.name = "AdbNotFoundError";
  }
}

const KNOWN_STATES: ReadonlySet<DeviceState> = new Set<DeviceState>([
  "device",
  "offline",
  "unauthorized",
  "recovery",
  "fastboot",
  "bootloader",
]);

/** Parse the multi-line output of `adb devices -l`. Exported for testing. */
export function parseDevicesOutput(stdout: string): DeviceSummary[] {
  const lines = stdout.split(/\r?\n/);
  const devices: DeviceSummary[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("List of devices")) continue;
    if (trimmed.startsWith("*")) continue; // daemon startup noise

    const parts = trimmed.split(/\s+/);
    const serial = parts[0];
    const rawState = parts[1];
    if (!serial || !rawState) continue;

    const state: DeviceState = KNOWN_STATES.has(rawState as DeviceState)
      ? (rawState as DeviceState)
      : "unknown";

    const kv = parseKeyValues(parts.slice(2));
    devices.push({
      serial,
      state,
      connection: serial.includes(":") ? "tcp" : "usb",
      model: kv.model?.replace(/_/g, " "),
      product: kv.product,
      transportId: kv.transport_id,
    });
  }
  return devices;
}

function parseKeyValues(tokens: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of tokens) {
    const idx = t.indexOf(":");
    if (idx > 0) out[t.slice(0, idx)] = t.slice(idx + 1);
  }
  return out;
}

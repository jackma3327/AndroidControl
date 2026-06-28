/**
 * External-binary resolution (M6). Precedence for adb/fastboot/scrcpy-server:
 *   1. explicit env override (dev/CI)
 *   2. binary bundled under the packaged app's resources/bin/<platform>
 *   3. the name on PATH
 *
 * The core (`resolveBinary`) is pure and injectable so the precedence is
 * unit-tested without electron or a real filesystem; the thin wrappers read the
 * env + packaged resources dir. We don't import electron here so the module
 * stays usable (and testable) outside the main process.
 */

import { existsSync } from "node:fs";
import path from "node:path";

export interface BinResolveOptions {
  /** Already-read env override value, if any. */
  override?: string | undefined;
  /** Dir holding bundled binaries (resources/bin); undefined when not packaged. */
  bundledDir?: string | undefined;
  platform?: NodeJS.Platform;
  /** Existence probe; injected in tests. */
  exists?: (p: string) => boolean;
}

/** Resolve an executable name to a concrete path by the precedence above. Pure. */
export function resolveBinary(name: string, opts: BinResolveOptions = {}): string {
  const override = opts.override?.trim();
  if (override) return override;

  if (opts.bundledDir) {
    const platform = opts.platform ?? process.platform;
    const exe = platform === "win32" ? `${name}.exe` : name;
    const candidate = path.join(opts.bundledDir, exe);
    const exists = opts.exists ?? existsSync;
    if (exists(candidate)) return candidate;
  }

  return name;
}

/**
 * The bundled-binaries dir inside a packaged app, or undefined in dev/tests.
 * `process.resourcesPath` is only set when running inside a packaged Electron
 * app, so this naturally returns undefined elsewhere (→ fall back to PATH/env).
 */
export function bundledBinDir(): string | undefined {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  return resources ? path.join(resources, "bin") : undefined;
}

export function resolveAdbPath(): string {
  return resolveBinary("adb", {
    override: process.env["ANDROIDCONTROL_ADB"],
    bundledDir: bundledBinDir(),
  });
}

export function resolveFastbootPath(): string {
  return resolveBinary("fastboot", {
    override: process.env["ANDROIDCONTROL_FASTBOOT"],
    bundledDir: bundledBinDir(),
  });
}

/**
 * The scrcpy-server jar: env override first, then the bundled file. Returns
 * undefined if neither is available (caller raises a configuration error).
 */
export function resolveServerJar(): string | undefined {
  const override = process.env["SCRCPY_SERVER_JAR"]?.trim();
  if (override) return override;
  const dir = bundledBinDir();
  if (dir) {
    const candidate = path.join(dir, "scrcpy-server");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Reads the Portal app's accessibility state over adb. No HTTP, no port
 * forwarding — `content query` against its ContentProvider is enough (real-
 * device verified, see docs/PORTAL_AGENT_INTEGRATION.md §12). Two known
 * authorities exist (Mobilerun's newer app and the original DroidRun Portal);
 * only the former has actually been verified, so we try it first and fall
 * back to the other rather than hard-coding one.
 */

import type { AdbClient } from "../../adb/AdbClient.js";
import type { PortalTree } from "../../../shared/types.js";
import { flattenTree, parsePortalOutput } from "./parse.js";

const KNOWN_AUTHORITIES = ["com.mobilerun.portal", "com.droidrun.portal"];

export class PortalClient {
  private readonly authorityBySerial = new Map<string, string>();

  constructor(private readonly adb: AdbClient) {}

  /** Fetch the current accessibility tree + foreground app info for one device. */
  async getTree(serial: string): Promise<PortalTree> {
    let lastError: unknown;
    for (const authority of this.authoritiesFor(serial)) {
      try {
        const res = await this.adb.shell(serial, `content query --uri content://${authority}/state`);
        if (res.code !== 0) {
          lastError = new Error(res.stderr.trim() || `content query exited ${res.code}`);
          continue;
        }
        if (!res.stdout.trim()) {
          lastError = new Error("empty content query output (Portal not installed or accessibility service off?)");
          continue;
        }
        const raw = parsePortalOutput(res.stdout);
        this.rememberAuthority(serial, authority);
        return {
          nodes: flattenTree(raw.a11y_tree),
          currentApp: raw.phone_state?.currentApp,
          keyboardVisible: raw.phone_state?.keyboardVisible,
          capturedAt: Date.now(),
        };
      } catch (e) {
        lastError = e;
      }
    }
    this.authorityBySerial.delete(serial);
    throw new Error(
      `Portal did not respond on any known authority (${KNOWN_AUTHORITIES.join(", ")}): ` +
        (lastError instanceof Error ? lastError.message : String(lastError)),
    );
  }

  private authoritiesFor(serial: string): string[] {
    const cached = this.authorityBySerial.get(serial);
    return cached ? [cached, ...KNOWN_AUTHORITIES.filter((a) => a !== cached)] : [...KNOWN_AUTHORITIES];
  }

  private rememberAuthority(serial: string, authority: string): void {
    this.authorityBySerial.set(serial, authority);
  }
}

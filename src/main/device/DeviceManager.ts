/**
 * Tracks connected devices by polling `adb devices -l` and emitting a change
 * event whenever the set or any device's state changes.
 *
 * We poll (vs. the adb host `track-devices` socket) to stay dependency-free and
 * robust across adb versions; 1.5s is responsive enough for hot-plug UX while
 * staying cheap. Device info is fetched lazily and cached.
 */

import { EventEmitter } from "node:events";

import type { AdbClient } from "../adb/AdbClient.js";
import { collectDeviceInfo } from "./deviceInfo.js";
import type { DeviceInfo, DeviceSummary } from "../../shared/types.js";

const POLL_INTERVAL_MS = 1_500;
const INFO_CACHE_MS = 10_000;

export interface DeviceManagerEvents {
  changed: (devices: DeviceSummary[]) => void;
}

export class DeviceManager extends EventEmitter {
  private devices: DeviceSummary[] = [];
  private timer: NodeJS.Timeout | null = null;
  private lastSignature = "";
  private infoCache = new Map<string, { at: number; info: DeviceInfo }>();
  private polling = false;

  constructor(private readonly adb: AdbClient) {
    super();
  }

  start(): void {
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  list(): DeviceSummary[] {
    return this.devices;
  }

  /** Fetch device info, served from a short-lived cache. */
  async getInfo(serial: string, force = false): Promise<DeviceInfo> {
    const cached = this.infoCache.get(serial);
    if (!force && cached && Date.now() - cached.at < INFO_CACHE_MS) {
      return cached.info;
    }
    const info = await collectDeviceInfo(this.adb, serial);
    this.infoCache.set(serial, { at: Date.now(), info });
    return info;
  }

  private async poll(): Promise<void> {
    if (this.polling) return; // avoid overlap on slow adb
    this.polling = true;
    try {
      const next = await this.adb.listDevices();
      const signature = next
        .map((d) => `${d.serial}:${d.state}`)
        .sort()
        .join("|");
      if (signature !== this.lastSignature) {
        this.lastSignature = signature;
        this.devices = next;
        // Drop info cache for devices that vanished.
        const live = new Set(next.map((d) => d.serial));
        for (const serial of this.infoCache.keys()) {
          if (!live.has(serial)) this.infoCache.delete(serial);
        }
        this.emit("changed", next);
      }
    } catch {
      // Transient adb error (e.g. daemon restarting); keep last known state.
    } finally {
      this.polling = false;
    }
  }
}

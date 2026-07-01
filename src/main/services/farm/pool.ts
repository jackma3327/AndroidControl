/**
 * Persistence for the farm device pool — a single JSON file listing which
 * devices are registered and their tags. Online/battery/storage state is
 * never stored here; it's read live from DeviceManager on each dispatch so
 * this file can't drift from reality.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import type { FarmDevice, FarmDeviceInput } from "../../../shared/types.js";

export class FarmDeviceStore {
  private readonly file: string;

  constructor(dir: string) {
    this.file = path.join(dir, "devices.json");
  }

  async list(): Promise<FarmDevice[]> {
    try {
      const text = await fs.readFile(this.file, "utf8");
      const raw = JSON.parse(text);
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  /** Register a device, or update tags/note if the serial is already in the pool. */
  async add(input: FarmDeviceInput): Promise<FarmDevice> {
    const serial = input.serial.trim();
    if (!serial) throw new Error("farm device serial is required");
    const list = await this.list();
    const existing = list.find((d) => d.serial === serial);
    const device: FarmDevice = {
      serial,
      tags: dedupeTags(input.tags),
      note: input.note?.trim() || undefined,
      addedAt: existing?.addedAt ?? Date.now(),
    };
    const next = existing ? list.map((d) => (d.serial === serial ? device : d)) : [...list, device];
    await this.write(next);
    return device;
  }

  async remove(serial: string): Promise<void> {
    const list = await this.list();
    await this.write(list.filter((d) => d.serial !== serial));
  }

  private async write(list: FarmDevice[]): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(list, null, 2), "utf8");
  }
}

function dedupeTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
}

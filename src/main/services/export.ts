/** Writes host-side text files (e.g. the "读屏导出" result) — plain fs IO, no adb involved. */

import { promises as fs } from "node:fs";
import path from "node:path";

export async function saveTextFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

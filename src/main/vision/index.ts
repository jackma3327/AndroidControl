/**
 * Vision service: capture the device screen, then run a pure matcher over it.
 * Frames are large, so matching stays in the main process — the renderer only
 * gets the small result (a point / a match region), never the pixels.
 */

import { promises as fs } from "node:fs";

import type { AdbClient } from "../adb/AdbClient.js";
import type { ColorSpec, VisionMatch, VisionPoint } from "../../shared/types.js";
import { findColor, findTemplate } from "./match.js";
import { decodePng } from "./png.js";
import { captureScreen } from "./screencap.js";

/** Find the first on-screen pixel matching a color. */
export async function findColorOnDevice(
  adb: AdbClient,
  serial: string,
  spec: ColorSpec,
): Promise<VisionPoint | null> {
  return findColor(await captureScreen(adb, serial), spec);
}

/** Find a PNG template on screen; returns the best match ≥ threshold or null. */
export async function findImageOnDevice(
  adb: AdbClient,
  serial: string,
  templatePngPath: string,
  threshold = 0.9,
): Promise<VisionMatch | null> {
  const [frame, template] = await Promise.all([
    captureScreen(adb, serial),
    fs.readFile(templatePngPath).then((b) => decodePng(b)),
  ]);
  return findTemplate(frame, template, threshold);
}

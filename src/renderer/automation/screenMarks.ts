/**
 * Set-of-Marks annotation: draw each interactive element's index as a numbered
 * box onto the screenshot sent to the vision model, matching the element list
 * indices. Vision models ground far more reliably on visible numbered boxes
 * than on pixel coordinates guessed from an unmarked image.
 *
 * When Portal provides no clickable nodes, a subtle coordinate guide is drawn
 * instead. This gives vision-only models a pixel ruler for games/canvas UIs
 * where they otherwise invent board row/column coordinates with no grounding.
 *
 * No-op outside a DOM for image drawing, or when the image fails to load —
 * callers fall back to the unannotated screenshot.
 */

import type { PortalNode } from "../../shared/types.js";

/** Beyond this the boxes bury the screen; the element list still has them all. */
const MAX_MARKS = 80;

export async function annotateScreenshot(dataUrl: string, nodes: PortalNode[]): Promise<string> {
  if (typeof document === "undefined") return dataUrl;
  const marked = nodes.filter((n) => n.clickable).slice(0, MAX_MARKS);

  const img = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0);

  if (marked.length === 0) {
    drawCoordinateGuide(ctx, img.width, img.height);
    return canvas.toDataURL("image/jpeg", 0.7);
  }

  // Portal bounds are in the device's native panel resolution; the tree's
  // furthest right/bottom edge approximates it (same assumption as
  // resolveElementTap in shared/portal.ts).
  const nativeWidth = Math.max(1, ...nodes.map((n) => n.bounds.right));
  const nativeHeight = Math.max(1, ...nodes.map((n) => n.bounds.bottom));
  const sx = img.width / nativeWidth;
  const sy = img.height / nativeHeight;

  const fontPx = Math.max(11, Math.round(img.width / 60));
  ctx.font = `bold ${fontPx}px sans-serif`;
  ctx.textBaseline = "top";
  for (const n of marked) {
    const x = n.bounds.left * sx;
    const y = n.bounds.top * sy;
    ctx.strokeStyle = "#ff3b30";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, (n.bounds.right - n.bounds.left) * sx, (n.bounds.bottom - n.bounds.top) * sy);
    const label = String(n.index);
    const pad = 2;
    ctx.fillStyle = "#ff3b30";
    ctx.fillRect(x, y, ctx.measureText(label).width + pad * 2, fontPx + pad * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, x + pad, y + pad);
  }
  return canvas.toDataURL("image/jpeg", 0.7);
}

export function coordinateGuideStep(width: number, height: number): number {
  return Math.max(width, height) <= 1200 ? 50 : 100;
}

function drawCoordinateGuide(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const step = coordinateGuideStep(width, height);
  const fontPx = Math.max(10, Math.round(width / 58));
  ctx.save();
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 5]);
  ctx.strokeStyle = "rgba(0, 122, 255, 0.28)";
  ctx.fillStyle = "rgba(0, 122, 255, 0.92)";
  ctx.font = `bold ${fontPx}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = "top";

  for (let x = step; x < width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.fillText(String(x), x + 2, 2);
  }
  for (let y = step; y < height; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    ctx.fillText(String(y), 2, y + 2);
  }
  ctx.restore();
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("screenshot image failed to load"));
    img.src = dataUrl;
  });
}

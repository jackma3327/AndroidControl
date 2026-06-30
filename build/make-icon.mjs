/**
 * Dependency-free app-icon generator. Renders a 1024x1024 PNG to build/icon.png
 * using only node:zlib — no native image libs needed. electron-builder turns
 * this single PNG into the platform .icns / .ico at package time (and the dev
 * window/dock load it directly). Re-run after tweaking the design:
 *
 *   node build/make-icon.mjs
 *
 * Design: dark rounded "squircle" → blue phone outline → green touch target,
 * echoing the app's accent palette (see src/renderer/styles.css :root).
 */

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const S = 1024;
const CENTER = S / 2;

// --- palette (matches styles.css) ----------------------------------------
const ACCENT = [79, 140, 255]; // #4f8cff
const GREEN = [67, 209, 122]; // brand green
const BG_TOP = [34, 40, 56];
const BG_BOT = [15, 18, 23];
const PHONE_BODY = [13, 15, 20];
const SCREEN = [9, 11, 16];
const SPEAKER = [42, 47, 58];

// --- signed-distance helpers (px space) ----------------------------------
function sdRoundRect(px, py, cx, cy, halfW, halfH, r) {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

/** 1px anti-aliased coverage from a signed distance (negative = inside). */
function coverage(dist) {
  return Math.min(Math.max(0.5 - dist, 0), 1);
}

/** Alpha-blend src (rgb + a in 0..1) over dst (rgba 0..255) in place. */
function blend(buf, i, rgb, a) {
  if (a <= 0) return;
  const da = buf[i + 3] / 255;
  const outA = a + da * (1 - a);
  for (let c = 0; c < 3; c++) {
    const s = rgb[c] * a;
    const d = buf[i + c] * da * (1 - a);
    buf[i + c] = outA > 0 ? Math.round((s + d) / outA) : 0;
  }
  buf[i + 3] = Math.round(outA * 255);
}

function lerp(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// --- render ----------------------------------------------------------------
const rgba = new Uint8Array(S * S * 4); // transparent

for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const px = x + 0.5;
    const py = y + 0.5;

    // Rounded "squircle" background with a vertical gradient + transparent margin.
    const bgDist = sdRoundRect(px, py, CENTER, CENTER, (S - 160) / 2, (S - 160) / 2, 190);
    const bgA = coverage(bgDist);
    if (bgA > 0) blend(rgba, i, lerp(BG_TOP, BG_BOT, y / S), bgA);

    // Phone body (filled) — slight upward bias so the target sits centered.
    const bodyDist = sdRoundRect(px, py, CENTER, CENTER, 156, 246, 52);
    blend(rgba, i, PHONE_BODY, coverage(bodyDist));

    // Accent-blue bezel: a ring = the band between two rounded rects.
    const bezel = Math.max(bodyDist, -(bodyDist + 18));
    blend(rgba, i, ACCENT, coverage(bezel));

    // Inner screen.
    const screenDist = sdRoundRect(px, py, CENTER, CENTER + 18, 120, 188, 30);
    blend(rgba, i, SCREEN, coverage(screenDist));

    // Speaker slit near the top.
    const speakerDist = sdRoundRect(px, py, CENTER, CENTER - 196, 34, 6, 6);
    blend(rgba, i, SPEAKER, coverage(speakerDist));

    // Touch target: green ring + center dot (remote-control motif).
    const ringDist = Math.abs(sdCircle(px, py, CENTER, CENTER + 18, 74)) - 9;
    blend(rgba, i, GREEN, coverage(ringDist));
    const dotDist = sdCircle(px, py, CENTER, CENTER + 18, 30);
    blend(rgba, i, GREEN, coverage(dotDist));
  }
}

// --- encode PNG (truecolor + alpha, single IDAT) ---------------------------
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type: truecolor + alpha
// 10-12 (compression/filter/interlace) default 0

// Filtered scanlines: one leading filter byte (0 = none) per row.
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) {
  const rowStart = y * (S * 4 + 1);
  raw[rowStart] = 0;
  rgba.subarray(y * S * 4, (y + 1) * S * 4).forEach((v, k) => {
    raw[rowStart + 1 + k] = v;
  });
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "icon.png");
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes, ${S}x${S})`);

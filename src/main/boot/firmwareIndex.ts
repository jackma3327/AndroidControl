/**
 * Firmware source index (10.5 step 3): maps a device/fingerprint to where its
 * stock firmware (factory image or OTA) can be fetched + the expected hash.
 * `matchFirmware` is pure: it filters by device, prefers an exact fingerprint
 * match, and ranks official sources (e.g. Google) first so the downloader picks
 * the most trustworthy candidate. Real entries are data; this is the lookup.
 */

export type FirmwareKind = "factory" | "ota";
export type FirmwareOrigin = "google-official" | "xiaomi-official" | "community";

export interface FirmwareSource {
  device: string; // codename, e.g. "oriole"
  /** Exact build fingerprint this source provides, when known. */
  fingerprint?: string;
  buildId?: string;
  kind: FirmwareKind;
  origin: FirmwareOrigin;
  url: string;
  /** SHA-256 of the downloaded archive, for post-download verification. */
  sha256?: string;
}

export interface FirmwareQuery {
  device: string;
  fingerprint?: string;
}

/** Trust ranking — lower is better. */
const ORIGIN_RANK: Record<FirmwareOrigin, number> = {
  "google-official": 0,
  "xiaomi-official": 1,
  community: 2,
};

/**
 * Candidate sources for a query, best first. A source must match the device;
 * if the query has a fingerprint, sources with a *different* fingerprint are
 * excluded (a source without a fingerprint stays as a fallback). Ranking:
 * exact-fingerprint match → official origin → has a checksum.
 */
export function matchFirmware(query: FirmwareQuery, sources: FirmwareSource[]): FirmwareSource[] {
  const device = query.device.toLowerCase();
  return sources
    .filter((s) => s.device.toLowerCase() === device)
    .filter((s) => !query.fingerprint || !s.fingerprint || s.fingerprint === query.fingerprint)
    .sort((a, b) => rank(a, query) - rank(b, query));
}

export function bestFirmware(
  query: FirmwareQuery,
  sources: FirmwareSource[],
): FirmwareSource | undefined {
  return matchFirmware(query, sources)[0];
}

function rank(s: FirmwareSource, query: FirmwareQuery): number {
  const exact = query.fingerprint && s.fingerprint === query.fingerprint ? 0 : 100;
  const checksum = s.sha256 ? 0 : 1;
  return exact + ORIGIN_RANK[s.origin] * 10 + checksum;
}

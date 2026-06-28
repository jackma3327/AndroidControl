/** Small formatting helpers for the UI. */

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatKb(kb?: number): string {
  return kb === undefined ? "—" : formatBytes(kb * 1024);
}

export function percent(used?: number, total?: number): number | undefined {
  if (!used || !total) return undefined;
  return Math.round((used / total) * 100);
}

/**
 * CLI: inspect a payload.bin and print its full/incremental classification
 * plus the partition list. Reads only the header + manifest.
 *
 *   npm run inspect-payload -- /path/to/payload.bin
 */

import { inspectPayloadFile } from "./index.js";

function fmtSize(bytes?: number): string {
  if (bytes === undefined) return "—";
  const units = ["B", "KiB", "MiB", "GiB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) {
    console.error("usage: inspect-payload <payload.bin>");
    process.exit(2);
  }

  const m = await inspectPayloadFile(path);

  console.log(`payload version : ${m.version}`);
  console.log(`block size      : ${m.blockSize}`);
  console.log(`classification  : ${m.type.toUpperCase()}`);
  console.log(`partial update  : ${m.partialUpdate ? "yes" : "no"}`);
  if (m.legacyMonolithic) {
    console.log("layout          : LEGACY MONOLITHIC (per-partition unsupported)");
  }
  console.log(`partitions      : ${m.partitions.length}`);
  console.log("");

  const nameW = Math.max(9, ...m.partitions.map((p) => p.name.length));
  console.log(
    `${"PARTITION".padEnd(nameW)}  ${"SIZE".padStart(10)}  ${"OPS".padStart(4)}  KIND   TYPES`,
  );
  for (const p of m.partitions) {
    console.log(
      `${p.name.padEnd(nameW)}  ${fmtSize(p.sizeBytes).padStart(10)}  ` +
        `${String(p.operationCount).padStart(4)}  ` +
        `${(p.incremental ? "incr" : "full").padEnd(5)}  ${p.opTypes.join(",")}`,
    );
  }
}

main().catch((err: unknown) => {
  console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

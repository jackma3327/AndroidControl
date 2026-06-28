import { describe, expect, it } from "vitest";

import { parsePackageList } from "./apps.js";
import { parseLsOutput } from "./files.js";

describe("parsePackageList", () => {
  it("extracts package names from pm output", () => {
    const out = "package:com.android.chrome\npackage:com.example.app\n";
    expect(parsePackageList(out)).toEqual([
      "com.android.chrome",
      "com.example.app",
    ]);
  });
});

describe("parseLsOutput", () => {
  const out = [
    "total 40",
    "drwxrwx--x 2 root sdcard_rw 4096 2024-05-01 10:00 Download",
    "-rw-rw---- 1 root sdcard_rw 1048576 2024-05-01 10:01 video.mp4",
    "lrwxrwxrwx 1 root root 21 2024-05-01 10:02 sdcard -> /storage/self/primary",
  ].join("\n");

  it("separates dirs and files with sizes", () => {
    const entries = parseLsOutput(out, "/sdcard");
    const dir = entries.find((e) => e.name === "Download")!;
    const file = entries.find((e) => e.name === "video.mp4")!;
    expect(dir.isDir).toBe(true);
    expect(dir.path).toBe("/sdcard/Download");
    expect(file.isDir).toBe(false);
    expect(file.size).toBe(1048576);
  });

  it("strips symlink targets and sorts dirs first", () => {
    const entries = parseLsOutput(out, "/sdcard");
    const link = entries.find((e) => e.name === "sdcard");
    expect(link).toBeDefined();
    expect(entries[0]!.isDir).toBe(true); // dirs sorted first
  });
});

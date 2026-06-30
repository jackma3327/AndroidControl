import { describe, expect, it } from "vitest";

import { parseCpuInfo } from "./cpu.js";

describe("parseCpuInfo", () => {
  it("parses per-core pipe-delimited lines into ascending cores", () => {
    const out = [
      "1|1113000|walt|787000|1670000|787000 1113000 1670000",
      "0|1670000|walt|787000|1670000|787000 1113000 1670000",
    ].join("\n");
    const { cores } = parseCpuInfo(out);
    expect(cores.map((c) => c.core)).toEqual([0, 1]);
    expect(cores[0]).toMatchObject({
      core: 0,
      curKhz: 1670000,
      governor: "walt",
      minKhz: 787000,
      maxKhz: 1670000,
      availableKhz: [787000, 1113000, 1670000],
    });
  });

  it("tolerates missing fields and empty available list", () => {
    const { cores } = parseCpuInfo("2|||||");
    expect(cores).toEqual([
      { core: 2, curKhz: undefined, governor: undefined, minKhz: undefined, maxKhz: undefined, availableKhz: undefined },
    ]);
  });

  it("skips blank lines and non-numeric core indices", () => {
    const out = ["", "garbage", "x|1|gov|1|2|", "3|2400000|sched|300000|2400000|"].join("\n");
    const { cores } = parseCpuInfo(out);
    expect(cores).toHaveLength(1);
    expect(cores[0]?.core).toBe(3);
  });

  it("sorts available frequencies ascending and drops zeros", () => {
    const { cores } = parseCpuInfo("0|1000000|gov|300000|2000000|2000000 0 300000 1000000");
    expect(cores[0]?.availableKhz).toEqual([300000, 1000000, 2000000]);
  });
});

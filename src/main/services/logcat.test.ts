import { describe, expect, it } from "vitest";

import { appendLogcatChunk } from "./logcat.js";

describe("appendLogcatChunk", () => {
  it("emits complete lines and carries a partial line", () => {
    expect(appendLogcatChunk("part", "ial\nnext\r\ntail")).toEqual({
      lines: ["partial", "next"],
      pending: "tail",
    });
  });

  it("retains a chunk without a newline", () => {
    expect(appendLogcatChunk("", "pending")).toEqual({ lines: [], pending: "pending" });
  });
});

import { describe, expect, it } from "vitest";

import { createScrcpyScid } from "./ScrcpySession.js";

describe("createScrcpyScid", () => {
  it("generates a positive signed 32-bit hex string accepted by scrcpy-server", () => {
    for (let i = 0; i < 100; i++) {
      const scid = createScrcpyScid();

      expect(scid).toMatch(/^[1-9a-f][0-9a-f]{0,7}$/);
      expect(parseInt(scid, 16)).toBeLessThanOrEqual(0x7fffffff);
    }
  });
});

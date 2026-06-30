import { describe, expect, it } from "vitest";

import { scriptFileName } from "./termuxScripts.js";

describe("scriptFileName", () => {
  it("keeps letters, numbers, spaces, dash and underscore", () => {
    expect(scriptFileName("Update pkgs_2")).toBe("Update pkgs_2");
    expect(scriptFileName("安装 openssh")).toBe("安装 openssh");
  });

  it("replaces path separators and dots so a name can't traverse", () => {
    // every '.' and '/' becomes '_', so no separator survives
    expect(scriptFileName("../etc/passwd")).toBe("___etc_passwd");
    expect(scriptFileName("a/b")).toBe("a_b");
    expect(scriptFileName("..")).toBe("__");
  });

  it("collapses whitespace and trims", () => {
    expect(scriptFileName("  a   b  ")).toBe("a b");
  });

  it("rejects names that sanitize to an empty string", () => {
    expect(() => scriptFileName("   ")).toThrow();
    expect(() => scriptFileName("")).toThrow();
  });
});

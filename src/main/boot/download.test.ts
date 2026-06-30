import { describe, expect, it } from "vitest";

import { isRedirect, rangeHeader, resolveRedirect } from "./download.js";

describe("rangeHeader", () => {
  it("returns an open-ended range to resume from a partial file", () => {
    expect(rangeHeader(1024)).toBe("bytes=1024-");
  });

  it("returns undefined for a fresh download", () => {
    expect(rangeHeader(0)).toBeUndefined();
  });
});

describe("isRedirect", () => {
  it("recognizes 3xx redirect statuses", () => {
    for (const s of [301, 302, 303, 307, 308]) expect(isRedirect(s)).toBe(true);
  });
  it("rejects non-redirect statuses", () => {
    for (const s of [200, 206, 304, 404, 500]) expect(isRedirect(s)).toBe(false);
  });
});

describe("resolveRedirect", () => {
  it("resolves an absolute Location", () => {
    expect(resolveRedirect("https://a.com/x", "https://cdn.b.com/f.zip")).toBe(
      "https://cdn.b.com/f.zip",
    );
  });
  it("resolves a relative Location against the current URL", () => {
    expect(resolveRedirect("https://a.com/dir/x", "/f.zip")).toBe("https://a.com/f.zip");
  });
});

import { describe, expect, it, vi } from "vitest";

import type { ConfirmRequest } from "./runner.js";
import { PendingConfirms } from "./runner.js";

describe("PendingConfirms", () => {
  it("emits a request and resolves the promise when answered", async () => {
    const pc = new PendingConfirms();
    let req: ConfirmRequest | undefined;
    const promise = pc.request("unlock", (r) => (req = r));

    expect(req).toBeDefined();
    expect(req!.phase).toBe("unlock");
    expect(pc.resolve(req!.id, true)).toBe(true);
    await expect(promise).resolves.toBe(true);
  });

  it("returns false for an unknown or already-answered id", async () => {
    const pc = new PendingConfirms();
    const p = pc.request("flash", (r) => pc.resolve(r.id, false));
    await expect(p).resolves.toBe(false);
    expect(pc.resolve("nope", true)).toBe(false);
  });

  it("gives each request a unique id", () => {
    const pc = new PendingConfirms();
    const ids = new Set<string>();
    pc.request("unlock", (r) => ids.add(r.id));
    pc.request("unlock", (r) => ids.add(r.id));
    expect(ids.size).toBe(2);
  });

  it("declines all outstanding prompts on cancelAll", async () => {
    const pc = new PendingConfirms();
    const emit = vi.fn();
    const p1 = pc.request("unlock", emit);
    const p2 = pc.request("flash", emit);
    pc.cancelAll();
    await expect(p1).resolves.toBe(false);
    await expect(p2).resolves.toBe(false);
  });
});

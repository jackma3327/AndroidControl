import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Macro } from "../../shared/types.js";
import { MacroStore, macroFileName } from "./automation.js";

function sample(name: string): Macro {
  return {
    name,
    version: 1,
    recordedAt: Date.now(),
    width: 1080,
    height: 2400,
    events: [{ t: 0, control: { kind: "backOrScreenOn", action: "down" } }],
  };
}

describe("macroFileName", () => {
  it("strips path separators and dots so a name can't escape the macro dir", () => {
    const safe = macroFileName("../../etc/passwd");
    expect(safe).not.toContain("/");
    expect(safe).not.toContain("..");
    expect(macroFileName("a/b")).toBe("a_b");
  });

  it("keeps letters, digits, spaces, dashes and underscores", () => {
    expect(macroFileName("登录 flow-1_v2")).toBe("登录 flow-1_v2");
  });

  it("rejects names that reduce to nothing", () => {
    expect(() => macroFileName("  ")).toThrow(/invalid macro name/);
    expect(() => macroFileName("")).toThrow(/invalid macro name/);
  });
});

describe("MacroStore", () => {
  let dir: string;
  let store: MacroStore;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "macros-"));
    store = new MacroStore(dir);
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("lists empty before anything is saved", async () => {
    expect(await store.list()).toEqual([]);
  });

  it("saves, loads, and round-trips a macro", async () => {
    const m = sample("login");
    const summary = await store.save(m);
    expect(summary).toMatchObject({ name: "login", eventCount: 1 });
    expect(await store.load("login")).toEqual(m);
  });

  it("lists summaries newest-first and skips corrupt files", async () => {
    await store.save({ ...sample("old"), recordedAt: 1 });
    await store.save({ ...sample("new"), recordedAt: 2 });
    await fs.writeFile(path.join(dir, "broken.json"), "{ not json", "utf8");
    const names = (await store.list()).map((s) => s.name);
    expect(names).toEqual(["new", "old"]);
  });

  it("removes a macro", async () => {
    await store.save(sample("temp"));
    await store.remove("temp");
    expect(await store.list()).toEqual([]);
  });
});

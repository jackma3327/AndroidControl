import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { saveTextFile } from "./export.js";

describe("saveTextFile", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "export-test-"));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("writes the given content to the given path", async () => {
    const file = path.join(dir, "out.md");
    await saveTextFile(file, "- item one\n- item two\n");
    expect(await fs.readFile(file, "utf8")).toBe("- item one\n- item two\n");
  });

  it("creates missing parent directories", async () => {
    const file = path.join(dir, "nested", "deeper", "out.txt");
    await saveTextFile(file, "hello");
    expect(await fs.readFile(file, "utf8")).toBe("hello");
  });
});

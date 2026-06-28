import { describe, expect, it } from "vitest";

import { buildRootProfile } from "./profile.js";

const PIXEL_PROPS = [
  "[ro.product.brand]: [google]",
  "[ro.product.manufacturer]: [Google]",
  "[ro.product.device]: [oriole]",
  "[ro.product.model]: [Pixel 6]",
  "[ro.build.version.release]: [14]",
  "[ro.build.version.sdk]: [34]",
  "[ro.boot.flash.locked]: [1]",
  "[ro.boot.slot_suffix]: [_a]",
].join("\n");

describe("buildRootProfile", () => {
  it("extracts brand/codename/sdk and bootloader lock", () => {
    const p = buildRootProfile("99", PIXEL_PROPS, true);
    expect(p).toMatchObject({
      serial: "99",
      brand: "google",
      device: "oriole",
      sdk: 34,
      bootloaderLocked: true,
      slotSuffix: "_a",
    });
  });

  it("targets init_boot when the partition exists, boot otherwise", () => {
    expect(buildRootProfile("1", PIXEL_PROPS, true).bootPartition).toBe("init_boot");
    expect(buildRootProfile("1", PIXEL_PROPS, false).bootPartition).toBe("boot");
  });

  it("reports bootloaderLocked=false when flash.locked is 0", () => {
    const p = buildRootProfile("1", "[ro.boot.flash.locked]: [0]", false);
    expect(p.bootloaderLocked).toBe(false);
  });

  it("leaves lock/slot undefined when props are absent", () => {
    const p = buildRootProfile("1", "[ro.product.brand]: [generic]", false);
    expect(p.bootloaderLocked).toBeUndefined();
    expect(p.slotSuffix).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";

import { parseDevicesOutput } from "./AdbClient.js";

describe("parseDevicesOutput", () => {
  it("parses usb, tcp, and unauthorized devices", () => {
    const out = [
      "List of devices attached",
      "0123456789ABCDEF       device product:raven model:Pixel_6_Pro device:raven transport_id:1",
      "192.168.1.50:5555      device product:beyond model:Galaxy transport_id:2",
      "FA77G0301234           unauthorized usb:1-1",
      "",
    ].join("\n");

    const devices = parseDevicesOutput(out);
    expect(devices).toHaveLength(3);

    expect(devices[0]).toMatchObject({
      serial: "0123456789ABCDEF",
      state: "device",
      connection: "usb",
      model: "Pixel 6 Pro",
      product: "raven",
      transportId: "1",
    });
    expect(devices[1]).toMatchObject({ connection: "tcp", model: "Galaxy" });
    expect(devices[2]).toMatchObject({
      serial: "FA77G0301234",
      state: "unauthorized",
      connection: "usb",
    });
  });

  it("ignores daemon noise and blank lines", () => {
    const out = [
      "* daemon not running; starting now at tcp:5037",
      "* daemon started successfully",
      "List of devices attached",
      "",
    ].join("\n");
    expect(parseDevicesOutput(out)).toEqual([]);
  });

  it("maps unknown states", () => {
    const out = "List of devices attached\nXYZ weirdstate\n";
    expect(parseDevicesOutput(out)[0]!.state).toBe("unknown");
  });
});

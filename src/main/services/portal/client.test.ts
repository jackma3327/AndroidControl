import { describe, expect, it, vi } from "vitest";

import type { AdbClient } from "../../adb/AdbClient.js";
import { PortalClient } from "./client.js";

function portalOutput(): string {
  return (
    "Row: 0 result=" +
    JSON.stringify({
      status: "success",
      result: JSON.stringify({
        a11y_tree: [],
        phone_state: {
          currentApp: "Launcher",
          packageName: "com.android.launcher",
          activityName: "Launcher",
          keyboardVisible: false,
          isEditable: false,
          focusedElement: { resourceId: "" },
        },
      }),
    })
  );
}

describe("PortalClient", () => {
  it("caches the first responding Portal authority per device", async () => {
    const shell = vi.fn(async (_serial: string, command: string) => {
      if (command.includes("com.mobilerun.portal")) {
        return { stdout: "", stderr: "not found", code: 1 };
      }
      return { stdout: portalOutput(), stderr: "", code: 0 };
    });
    const client = new PortalClient({ shell } as unknown as AdbClient);

    await client.getTree("device-1");
    await client.getTree("device-1");

    expect(shell.mock.calls.map(([, command]) => command)).toEqual([
      "content query --uri content://com.mobilerun.portal/state",
      "content query --uri content://com.droidrun.portal/state",
      "content query --uri content://com.droidrun.portal/state",
    ]);
  });

  it("falls back and refreshes the cache when a cached authority stops responding", async () => {
    let calls = 0;
    const shell = vi.fn(async (_serial: string, command: string) => {
      calls += 1;
      if (calls === 1 && command.includes("com.mobilerun.portal")) {
        return { stdout: portalOutput(), stderr: "", code: 0 };
      }
      if (command.includes("com.mobilerun.portal")) {
        return { stdout: "", stderr: "gone", code: 1 };
      }
      return { stdout: portalOutput(), stderr: "", code: 0 };
    });
    const client = new PortalClient({ shell } as unknown as AdbClient);

    await client.getTree("device-1");
    await client.getTree("device-1");
    await client.getTree("device-1");

    expect(shell.mock.calls.map(([, command]) => command)).toEqual([
      "content query --uri content://com.mobilerun.portal/state",
      "content query --uri content://com.mobilerun.portal/state",
      "content query --uri content://com.droidrun.portal/state",
      "content query --uri content://com.droidrun.portal/state",
    ]);
  });
});

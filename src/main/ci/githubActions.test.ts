import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const workflowPath = resolve(process.cwd(), ".github/workflows/android-agent-apk.yml");

describe("Android Agent APK GitHub Actions workflow", () => {
  it("builds the debug APK from android-agent and uploads the APK artifact", () => {
    const workflow = readFileSync(workflowPath, "utf8");

    expect(workflow).toContain("name: Build Android Agent APK");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("android-agent/**");
    expect(workflow).toContain("actions/setup-java@v5");
    expect(workflow).toContain("java-version: \"17\"");
    expect(workflow).toContain("android-actions/setup-android@v4");
    expect(workflow).toContain("gradle/actions/setup-gradle@v6");
    expect(workflow).toContain("gradle-version: \"8.10.2\"");
    expect(workflow).toContain("working-directory: android-agent");
    expect(workflow).toContain("gradle :app:assembleDebug --no-daemon --stacktrace");
    expect(workflow).toContain("actions/upload-artifact@v7");
    expect(workflow).toContain("name: androidcontrol-agent-debug-apk");
    expect(workflow).toContain("android-agent/app/build/outputs/apk/debug/app-debug.apk");
    expect(workflow).toContain("if-no-files-found: error");
  });
});

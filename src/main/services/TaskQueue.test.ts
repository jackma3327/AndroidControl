import { describe, expect, it } from "vitest";

import type { BatchTask, TransferResult } from "../../shared/types.js";
import { taskLabel } from "./batch.js";
import { TaskQueue, type QueueItem } from "./TaskQueue.js";

function makeTask(id: string): BatchTask {
  return { id, batchId: "b", serial: id, kind: "shell", label: id, status: "pending" };
}

/** A deferred promise for hand-driving thunk resolution in tests. */
function deferred(): { promise: Promise<TransferResult>; resolve: (r: TransferResult) => void } {
  let resolve!: (r: TransferResult) => void;
  const promise = new Promise<TransferResult>((r) => (resolve = r));
  return { promise, resolve };
}

describe("TaskQueue", () => {
  it("never exceeds the concurrency ceiling", async () => {
    const q = new TaskQueue(2);
    let active = 0;
    let peak = 0;
    const items: QueueItem[] = Array.from({ length: 5 }, (_, i) => ({
      task: makeTask(`t${i}`),
      run: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return { ok: true, message: "done" };
      },
    }));

    q.enqueue(items);
    await waitFor(() => q.list().every((t) => t.status === "success"));
    expect(peak).toBe(2);
    expect(q.list().map((t) => t.status)).toEqual(["success", "success", "success", "success", "success"]);
  });

  it("isolates a failing task from its peers", async () => {
    const q = new TaskQueue(3);
    q.enqueue([
      { task: makeTask("ok1"), run: async () => ({ ok: true, message: "ok" }) },
      { task: makeTask("boom"), run: async () => { throw new Error("kaboom"); } },
      { task: makeTask("ok2"), run: async () => ({ ok: false, message: "device busy" }) },
    ]);
    await waitFor(() => q.list().every((t) => t.status !== "pending" && t.status !== "running"));

    const byId = Object.fromEntries(q.list().map((t) => [t.id, t]));
    expect(byId["ok1"]!.status).toBe("success");
    expect(byId["boom"]!.status).toBe("error");
    expect(byId["boom"]!.message).toBe("kaboom");
    expect(byId["ok2"]!.status).toBe("error"); // ok:false maps to error
    expect(byId["ok2"]!.message).toBe("device busy");
  });

  it("cancels only pending tasks and clears finished ones", async () => {
    const q = new TaskQueue(1);
    const gate = deferred();
    q.enqueue([
      { task: makeTask("running"), run: () => gate.promise },
      { task: makeTask("waiting"), run: async () => ({ ok: true, message: "ok" }) },
    ]);

    // First slot is busy on `running`; `waiting` is still pending → cancelable.
    q.cancel("waiting");
    expect(q.list().find((t) => t.id === "waiting")!.status).toBe("canceled");

    gate.resolve({ ok: true, message: "ok" });
    await waitFor(() => q.list().find((t) => t.id === "running")!.status === "success");

    q.clearFinished();
    expect(q.list()).toEqual([]);
  });

  it("emits a changed snapshot on enqueue and completion", async () => {
    const q = new TaskQueue(1);
    const snapshots: BatchTask[][] = [];
    q.on("changed", (tasks: BatchTask[]) => snapshots.push(tasks));
    q.enqueue([{ task: makeTask("only"), run: async () => ({ ok: true, message: "ok" }) }]);
    await waitFor(() => q.list()[0]!.status === "success");
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(snapshots.at(-1)![0]!.status).toBe("success");
  });
});

describe("taskLabel", () => {
  it("summarizes each kind with the basename of paths", () => {
    expect(taskLabel({ kind: "install", serials: [], apkPath: "/tmp/app-release.apk" })).toBe(
      "安装 app-release.apk",
    );
    expect(taskLabel({ kind: "uninstall", serials: [], packageName: "com.foo" })).toBe("卸载 com.foo");
    expect(taskLabel({ kind: "push", serials: [], localPath: "/a/b/photo.jpg", remoteDir: "/sdcard" })).toBe(
      "推送 photo.jpg → /sdcard",
    );
    expect(taskLabel({ kind: "shell", serials: [], command: "input keyevent 3" })).toBe(
      "执行 input keyevent 3",
    );
  });
});

async function waitFor(pred: () => boolean, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 2));
  }
}

/**
 * Batch task scheduler for group control (M3).
 *
 * A generic, IO-agnostic queue: callers enqueue work items (a public {@link
 * BatchTask} record paired with a `run` thunk), and the queue drives them with
 * a fixed concurrency ceiling. It knows nothing about adb — the thunks close
 * over the actual service calls — which keeps the scheduling logic pure and
 * unit-testable (see TaskQueue.test.ts). Per-device failures are isolated: a
 * rejected thunk marks only its own task `error` and never stalls the pump.
 */

import { EventEmitter } from "node:events";

import type { BatchTask, TransferResult } from "../../shared/types.js";

export interface QueueItem {
  task: BatchTask;
  run: () => Promise<TransferResult>;
}

export class TaskQueue extends EventEmitter {
  private items = new Map<string, QueueItem>();
  /** Insertion order for stable listing and FIFO scheduling. */
  private order: string[] = [];
  private running = 0;

  constructor(private readonly concurrency: number = 3) {
    super();
  }

  /** Append work items and start draining; emits "changed" with a snapshot. */
  enqueue(items: QueueItem[]): void {
    for (const item of items) {
      this.items.set(item.task.id, item);
      this.order.push(item.task.id);
    }
    this.emitChanged();
    this.pump();
  }

  list(): BatchTask[] {
    return this.order.map((id) => this.items.get(id)!.task);
  }

  /** Cancel a task that hasn't started yet. Running tasks run to completion. */
  cancel(taskId: string): void {
    const item = this.items.get(taskId);
    if (!item || item.task.status !== "pending") return;
    item.task.status = "canceled";
    item.task.finishedAt = Date.now();
    this.emitChanged();
  }

  /** Drop finished tasks (success/error/canceled) from the list. */
  clearFinished(): void {
    for (const id of [...this.order]) {
      const status = this.items.get(id)!.task.status;
      if (status === "success" || status === "error" || status === "canceled") {
        this.items.delete(id);
        this.order = this.order.filter((x) => x !== id);
      }
    }
    this.emitChanged();
  }

  /** Fill idle slots with pending work, up to the concurrency ceiling. */
  private pump(): void {
    while (this.running < this.concurrency) {
      const next = this.order
        .map((id) => this.items.get(id)!)
        .find((it) => it.task.status === "pending");
      if (!next) break;

      this.running++;
      const { task, run } = next;
      task.status = "running";
      task.startedAt = Date.now();
      this.emitChanged();

      void run()
        .then(
          (res) => {
            task.status = res.ok ? "success" : "error";
            task.message = res.message;
          },
          (err: unknown) => {
            task.status = "error";
            task.message = err instanceof Error ? err.message : String(err);
          },
        )
        .finally(() => {
          task.finishedAt = Date.now();
          this.running--;
          this.emitChanged();
          this.pump();
        });
    }
  }

  private emitChanged(): void {
    this.emit("changed", this.list());
  }
}

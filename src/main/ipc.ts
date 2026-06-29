/** Registers all ipcMain handlers and wires device events to the renderer. */

import { join } from "node:path";

import { app, ipcMain, type BrowserWindow } from "electron";

import { IpcChannel } from "../shared/ipc.js";
import type { AdbClient } from "./adb/AdbClient.js";
import type { DeviceManager } from "./device/DeviceManager.js";
import type { ScrcpyManager } from "./scrcpy/ScrcpyManager.js";
import { listPackages, install, uninstall } from "./services/apps.js";
import { listRemoteDir, pull, push } from "./services/files.js";
import { inspectPayloadFile } from "./services/payload/index.js";
import { buildBatch } from "./services/batch.js";
import { deployTermux } from "./services/termux.js";
import { collectRootProfile } from "./root/profile.js";
import { buildRootPlan } from "./root/plan.js";
import { RootRunner } from "./root/runner.js";
import { inspectBootFile } from "./boot/inspect.js";
import { findColorOnDevice, findImageOnDevice } from "./vision/index.js";
import type { TaskQueue } from "./services/TaskQueue.js";
import type { MacroStore } from "./services/automation.js";
import type {
  BatchTask,
  BatchTaskSpec,
  ColorSpec,
  Macro,
  ScrcpyControl,
  ScrcpyStartOptions,
  TermuxDeploySpec,
} from "../shared/types.js";

export function registerIpc(
  adb: AdbClient,
  manager: DeviceManager,
  scrcpy: ScrcpyManager,
  tasks: TaskQueue,
  macros: MacroStore,
  getWindow: () => BrowserWindow | null,
): void {
  ipcMain.handle(IpcChannel.AdbStatus, () => adb.status());

  ipcMain.handle(IpcChannel.DevicesList, () => manager.list());
  ipcMain.handle(IpcChannel.DeviceInfo, (_e, serial: string) =>
    manager.getInfo(serial),
  );

  ipcMain.handle(IpcChannel.FilesList, (_e, serial: string, path: string) =>
    listRemoteDir(adb, serial, path),
  );
  ipcMain.handle(
    IpcChannel.FilesPull,
    (_e, serial: string, remote: string, localDir: string) =>
      pull(adb, serial, remote, localDir),
  );
  ipcMain.handle(
    IpcChannel.FilesPush,
    (_e, serial: string, localPath: string, remoteDir: string) =>
      push(adb, serial, localPath, remoteDir),
  );

  ipcMain.handle(
    IpcChannel.AppsList,
    (_e, serial: string, includeSystem: boolean) =>
      listPackages(adb, serial, includeSystem),
  );
  ipcMain.handle(IpcChannel.AppsInstall, (_e, serial: string, apkPath: string) =>
    install(adb, serial, apkPath),
  );
  ipcMain.handle(
    IpcChannel.AppsUninstall,
    (_e, serial: string, packageName: string) =>
      uninstall(adb, serial, packageName),
  );

  ipcMain.handle(IpcChannel.ShellExec, (_e, serial: string, command: string) =>
    adb.shell(serial, command),
  );

  ipcMain.handle(IpcChannel.PayloadInspect, (_e, path: string) =>
    inspectPayloadFile(path),
  );

  // scrcpy mirroring. start() is sender-aware so packets route to the caller.
  ipcMain.handle(
    IpcChannel.ScrcpyStart,
    (e, serial: string, opts: ScrcpyStartOptions = {}) =>
      scrcpy.start(e.sender, serial, opts),
  );
  ipcMain.handle(IpcChannel.ScrcpyStop, (_e, sessionId: string) =>
    scrcpy.stop(sessionId),
  );
  ipcMain.handle(
    IpcChannel.ScrcpyControl,
    (_e, sessionId: string, msg: ScrcpyControl) => scrcpy.control(sessionId, msg),
  );

  // Batch task queue (group control).
  ipcMain.handle(IpcChannel.TasksEnqueue, (_e, spec: BatchTaskSpec): BatchTask[] => {
    const items = buildBatch(adb, spec);
    tasks.enqueue(items);
    return items.map((it) => it.task);
  });
  ipcMain.handle(IpcChannel.TasksList, () => tasks.list());
  ipcMain.handle(IpcChannel.TasksCancel, (_e, taskId: string) => tasks.cancel(taskId));
  ipcMain.handle(IpcChannel.TasksClearFinished, () => tasks.clearFinished());

  // Automation: recorded macro storage.
  ipcMain.handle(IpcChannel.AutomationList, () => macros.list());
  ipcMain.handle(IpcChannel.AutomationLoad, (_e, name: string) => macros.load(name));
  ipcMain.handle(IpcChannel.AutomationSave, (_e, macro: Macro) => macros.save(macro));
  ipcMain.handle(IpcChannel.AutomationDelete, (_e, name: string) => macros.remove(name));

  // Termux one-tap deploy. Sender-aware so per-step progress routes to caller.
  ipcMain.handle(IpcChannel.TermuxDeploy, (e, spec: TermuxDeploySpec) =>
    deployTermux(adb, spec, (steps) => e.sender.send(IpcChannel.EvtTermuxProgress, steps)),
  );

  // Root wizard: read-only profiling + plan (executing the plan is gated).
  ipcMain.handle(IpcChannel.RootPlan, async (_e, serial: string) =>
    buildRootPlan(await collectRootProfile(adb, serial)),
  );

  // Boot-image inspection (local file): container kind / boot magic / sha256.
  ipcMain.handle(IpcChannel.BootInspect, (_e, filePath: string) => inspectBootFile(filePath));

  // Vision: find color / find image on the device screen (matching in main).
  ipcMain.handle(IpcChannel.VisionFindColor, (_e, serial: string, spec: ColorSpec) =>
    findColorOnDevice(adb, serial, spec),
  );
  ipcMain.handle(
    IpcChannel.VisionFindImage,
    (_e, serial: string, templatePath: string, threshold?: number) =>
      findImageOnDevice(adb, serial, templatePath, threshold),
  );

  // Root execution: gated state machine with a confirm round-trip. One run at a
  // time; the active runner receives the renderer's confirm responses.
  const userData = app.getPath("userData");
  let rootRunner: RootRunner | null = null;
  ipcMain.handle(IpcChannel.RootExecute, async (e, serial: string) => {
    rootRunner = new RootRunner(adb, userData, join(userData, "cache"), {
      onProgress: (phases) => e.sender.send(IpcChannel.EvtRootProgress, phases),
      onConfirm: (req) => e.sender.send(IpcChannel.EvtRootConfirm, req),
    });
    try {
      return await rootRunner.run(serial);
    } finally {
      rootRunner = null;
    }
  });
  ipcMain.on(IpcChannel.RootConfirmRespond, (_e, id: string, ok: boolean) => {
    rootRunner?.respond(id, ok);
  });

  // Push device list / task changes to the renderer.
  manager.on("changed", (devices) => {
    getWindow()?.webContents.send(IpcChannel.EvtDevicesChanged, devices);
  });
  tasks.on("changed", (snapshot: BatchTask[]) => {
    getWindow()?.webContents.send(IpcChannel.EvtTasksChanged, snapshot);
  });
}

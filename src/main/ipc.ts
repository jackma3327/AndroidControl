/** Registers all ipcMain handlers and wires device events to the renderer. */

import { join } from "node:path";

import { app, dialog, ipcMain, type BrowserWindow } from "electron";

import { IpcChannel } from "../shared/ipc.js";
import type { AdbClient } from "./adb/AdbClient.js";
import type { DeviceManager } from "./device/DeviceManager.js";
import type { ScrcpyManager } from "./scrcpy/ScrcpyManager.js";
import { listPackages, install, uninstall } from "./services/apps.js";
import { listRemoteDir, pull, push } from "./services/files.js";
import { inspectPayloadFile } from "./services/payload/index.js";
import { buildBatch } from "./services/batch.js";
import { checkDependencies } from "./services/deps.js";
import { deployTermux, runTermuxScript } from "./services/termux.js";
import { reboot } from "./services/power.js";
import { collectCpuInfo } from "./device/cpu.js";
import { installModule, listModules, setModuleEnabled, setModuleRemoval } from "./services/modules.js";
import { downloadWithResume } from "./boot/download.js";
import { FlashService, type FlashRebootTarget } from "./services/flash.js";
import { randomUUID } from "node:crypto";
import type { ScriptStore } from "./services/termuxScripts.js";
import { collectRootProfile } from "./root/profile.js";
import { buildRootPlan } from "./root/plan.js";
import { RootRunner } from "./root/runner.js";
import { inspectBootFile } from "./boot/inspect.js";
import { findColorOnDevice, findImageOnDevice } from "./vision/index.js";
import type { TaskQueue } from "./services/TaskQueue.js";
import type { MacroStore } from "./services/automation.js";
import { toAiConfigStatus, type AiConfigStore } from "./services/aiConfig.js";
import { requestDecision, testConnection } from "./services/aiAgent.js";
import type { FarmService } from "./services/farm/index.js";
import type { PortalClient } from "./services/portal/client.js";
import { saveTextFile } from "./services/export.js";
import { LogcatManager } from "./services/logcat.js";
import type {
  AiConfig,
  AiModelConfig,
  AiStepRequest,
  BatchTask,
  BatchTaskSpec,
  ColorSpec,
  FarmDeviceInput,
  FarmJobInput,
  FarmRun,
  FarmTemplateInput,
  Macro,
  RebootTarget,
  RootSolution,
  ScrcpyControl,
  ScrcpyStartOptions,
  TermuxDeploySpec,
  TermuxRunSpec,
} from "../shared/types.js";

export function registerIpc(
  adb: AdbClient,
  manager: DeviceManager,
  scrcpy: ScrcpyManager,
  tasks: TaskQueue,
  macros: MacroStore,
  scripts: ScriptStore,
  aiConfig: AiConfigStore,
  farm: FarmService,
  portal: PortalClient,
  getWindow: () => BrowserWindow | null,
): void {
  const logcat = new LogcatManager(adb);
  ipcMain.handle(IpcChannel.AdbStatus, () => adb.status());
  ipcMain.handle(IpcChannel.DepsCheck, () => checkDependencies());

  ipcMain.handle(IpcChannel.DevicesList, () => manager.list());
  ipcMain.handle(IpcChannel.DeviceInfo, (_e, serial: string) =>
    manager.getInfo(serial),
  );
  ipcMain.handle(IpcChannel.DeviceCpu, (_e, serial: string) => collectCpuInfo(adb, serial));
  ipcMain.handle(IpcChannel.DeviceReboot, (_e, serial: string, target: RebootTarget) =>
    reboot(adb, serial, target),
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

  ipcMain.handle(IpcChannel.DialogOpenApk, async () => {
    const win = getWindow();
    const opts = {
      title: "选择 APK 安装包",
      properties: ["openFile" as const],
      filters: [
        { name: "Android 安装包", extensions: ["apk"] },
        { name: "全部文件", extensions: ["*"] },
      ],
    };
    const res = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle(
    IpcChannel.DialogOpenFile,
    async (_e, opts: { title?: string; extensions?: string[] } = {}) => {
      const win = getWindow();
      const exts = opts.extensions?.length ? opts.extensions : ["*"];
      const dialogOpts = {
        title: opts.title ?? "选择文件",
        properties: ["openFile" as const],
        filters: [
          { name: "文件", extensions: exts },
          { name: "全部文件", extensions: ["*"] },
        ],
      };
      const res = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      return res.canceled ? null : res.filePaths[0] ?? null;
    },
  );

  ipcMain.handle(
    IpcChannel.DialogSaveFile,
    async (_e, opts: { title?: string; defaultName?: string } = {}) => {
      const win = getWindow();
      const dialogOpts = {
        title: opts.title ?? "保存为",
        ...(opts.defaultName ? { defaultPath: opts.defaultName } : {}),
      };
      const res = win
        ? await dialog.showSaveDialog(win, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);
      return res.canceled ? null : res.filePath ?? null;
    },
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

  // Live, package-scoped device logs for the mirror diagnostics panel.
  ipcMain.handle(IpcChannel.LogcatStart, (e, serial: string, packageName: string) =>
    logcat.start(e.sender, serial, packageName),
  );
  ipcMain.handle(IpcChannel.LogcatStop, (_e, sessionId: string) => logcat.stop(sessionId));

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

  // Run a script in an already-installed Termux (no install step).
  ipcMain.handle(IpcChannel.TermuxRun, (e, spec: TermuxRunSpec) =>
    runTermuxScript(adb, spec, (steps) =>
      e.sender.send(IpcChannel.EvtTermuxRunProgress, steps),
    ),
  );

  // Saved Termux scripts (named bash bodies).
  ipcMain.handle(IpcChannel.TermuxScriptsList, () => scripts.list());
  ipcMain.handle(IpcChannel.TermuxScriptLoad, (_e, name: string) => scripts.load(name));
  ipcMain.handle(IpcChannel.TermuxScriptSave, (_e, name: string, content: string) =>
    scripts.save(name, content),
  );
  ipcMain.handle(IpcChannel.TermuxScriptDelete, (_e, name: string) => scripts.remove(name));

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

  // Partition flashing / format / extract (destructive — UI confirms first).
  const flash = new FlashService(adb);
  ipcMain.handle(IpcChannel.FlashFastbootDevices, () => flash.fastbootDevices());
  ipcMain.handle(IpcChannel.FlashFlash, (_e, serial: string, partition: string, imagePath: string) =>
    flash.flash(serial, partition, imagePath),
  );
  ipcMain.handle(IpcChannel.FlashErase, (_e, serial: string, partition: string) =>
    flash.erase(serial, partition),
  );
  ipcMain.handle(IpcChannel.FlashFormat, (_e, serial: string, partition: string) =>
    flash.format(serial, partition),
  );
  ipcMain.handle(IpcChannel.FlashReboot, (_e, serial: string, target: FlashRebootTarget) =>
    flash.fastbootReboot(serial, target),
  );
  ipcMain.handle(IpcChannel.FlashSideload, (_e, serial: string, zipPath: string) =>
    flash.sideload(serial, zipPath),
  );
  ipcMain.handle(IpcChannel.FlashExtract, (_e, serial: string, partition: string, localPath: string) =>
    flash.extractPartition(serial, partition, localPath),
  );

  // Root module management (Magisk / KernelSU / APatch), via `su`.
  ipcMain.handle(IpcChannel.ModulesList, (_e, serial: string) => listModules(adb, serial));
  ipcMain.handle(
    IpcChannel.ModulesSetEnabled,
    (_e, serial: string, id: string, enabled: boolean) =>
      setModuleEnabled(adb, serial, id, enabled),
  );
  ipcMain.handle(
    IpcChannel.ModulesSetRemoval,
    (_e, serial: string, id: string, remove: boolean) =>
      setModuleRemoval(adb, serial, id, remove),
  );
  ipcMain.handle(
    IpcChannel.ModulesInstall,
    (_e, serial: string, solution: RootSolution, localZip: string) =>
      installModule(adb, serial, solution, localZip),
  );

  // Resumable downloader. Start returns an id; progress/done route to the
  // calling renderer; cancel aborts the in-flight request by id.
  const downloads = new Map<string, AbortController>();
  ipcMain.handle(IpcChannel.DownloadStart, (e, url: string, dest: string) => {
    const id = randomUUID();
    const ctrl = new AbortController();
    downloads.set(id, ctrl);
    void downloadWithResume(url, dest, {
      signal: ctrl.signal,
      onProgress: (received, total) =>
        e.sender.send(IpcChannel.EvtDownloadProgress, { id, received, total }),
    })
      .then((size) => e.sender.send(IpcChannel.EvtDownloadDone, { id, ok: true, size, path: dest }))
      .catch((err: unknown) =>
        e.sender.send(IpcChannel.EvtDownloadDone, {
          id,
          ok: false,
          path: dest,
          error: err instanceof Error ? err.message : String(err),
        }),
      )
      .finally(() => downloads.delete(id));
    return id;
  });
  ipcMain.on(IpcChannel.DownloadCancel, (_e, id: string) => downloads.get(id)?.abort());

  // AI agent: connection settings + one decision step (vision LLM call).
  ipcMain.handle(IpcChannel.AiConfigGet, () => aiConfig.get());
  ipcMain.handle(IpcChannel.AiConfigStatus, async () => toAiConfigStatus(await aiConfig.get()));
  ipcMain.handle(IpcChannel.AiConfigSet, (_e, config: AiConfig) => aiConfig.set(config));
  ipcMain.handle(IpcChannel.AiStep, async (_e, req: AiStepRequest) =>
    requestDecision(await aiConfig.get(), req),
  );
  ipcMain.handle(IpcChannel.AiTestConnection, (_e, config: AiModelConfig) => testConnection(config));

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

  // Device farm scheduler (M7): pool, templates, jobs, runs.
  ipcMain.handle(IpcChannel.FarmDevicesList, () => farm.devices.list());
  ipcMain.handle(IpcChannel.FarmDevicesAdd, (_e, input: FarmDeviceInput) => farm.devices.add(input));
  ipcMain.handle(IpcChannel.FarmDevicesRemove, (_e, serial: string) => farm.devices.remove(serial));

  ipcMain.handle(IpcChannel.FarmTemplatesList, () => farm.templates.list());
  ipcMain.handle(IpcChannel.FarmTemplatesSave, (_e, input: FarmTemplateInput) => farm.templates.save(input));
  ipcMain.handle(IpcChannel.FarmTemplatesRemove, (_e, id: string) => farm.templates.remove(id));

  ipcMain.handle(IpcChannel.FarmJobsList, () => farm.jobs.list());
  ipcMain.handle(IpcChannel.FarmJobsSave, (_e, input: FarmJobInput) => farm.jobs.save(input));
  ipcMain.handle(IpcChannel.FarmJobsRemove, (_e, id: string) => farm.jobs.remove(id));
  ipcMain.handle(IpcChannel.FarmJobsRunNow, (_e, id: string) => farm.runJob(id));

  ipcMain.handle(IpcChannel.FarmRunsList, (_e, limit?: number) => farm.runs.list(limit));

  // Portal accessibility tree (M8): read-only, no action channel.
  ipcMain.handle(IpcChannel.PortalTree, (_e, serial: string) => portal.getTree(serial));

  // 读屏导出 (M9): write the collected text to a host-side file.
  ipcMain.handle(IpcChannel.ExportSaveText, (_e, filePath: string, content: string) =>
    saveTextFile(filePath, content),
  );

  // Push device list / task / farm-run changes to the renderer.
  manager.on("changed", (devices) => {
    getWindow()?.webContents.send(IpcChannel.EvtDevicesChanged, devices);
  });
  tasks.on("changed", (snapshot: BatchTask[]) => {
    getWindow()?.webContents.send(IpcChannel.EvtTasksChanged, snapshot);
  });
  farm.on("run-changed", (run: FarmRun) => {
    getWindow()?.webContents.send(IpcChannel.EvtFarmRunChanged, run);
  });
}

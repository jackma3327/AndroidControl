/**
 * IPC contract shared by main (handlers) and preload (invokers).
 *
 * Channels are split into request/response (ipcMain.handle / invoke) and
 * events (main -> renderer via webContents.send).
 */

import type { PayloadManifest } from "../main/services/payload/index.js";
import type { FlashRebootTarget } from "../main/services/flash.js";
import type {
  AdbStatus,
  AiConfig,
  AiConfigStatus,
  AiConnectionTestResult,
  AiDecision,
  AiModelConfig,
  AiStepRequest,
  AppPackage,
  CpuInfo,
  DownloadDone,
  DownloadProgress,
  RebootTarget,
  RootModuleList,
  RootSolution,
  BatchTask,
  DependencyReport,
  BatchTaskSpec,
  DeviceInfo,
  DeviceSummary,
  FarmDevice,
  FarmDeviceInput,
  FarmJob,
  FarmJobInput,
  FarmRun,
  FarmTemplate,
  FarmTemplateInput,
  PortalTree,
  FileEntry,
  BootInspection,
  ColorSpec,
  Macro,
  MacroSummary,
  LogcatClosed,
  LogcatLine,
  LogcatStartResult,
  RootConfirmRequest,
  RootPhaseState,
  RootPlan,
  RootRunResult,
  TermuxDeploySpec,
  TermuxRunSpec,
  TermuxScriptSummary,
  TermuxStep,
  VisionMatch,
  VisionPoint,
  ScrcpyControl,
  ScrcpyMeta,
  ScrcpyStartOptions,
  ScrcpyVideoPacket,
  ShellResult,
  TransferResult,
} from "./types.js";

export const IpcChannel = {
  AdbStatus: "adb:status",
  DepsCheck: "deps:check",
  DevicesList: "devices:list",
  DeviceInfo: "device:info",
  DeviceCpu: "device:cpu",
  DeviceReboot: "device:reboot",
  FilesList: "files:list",
  FilesPull: "files:pull",
  FilesPush: "files:push",
  AppsList: "apps:list",
  AppsInstall: "apps:install",
  AppsUninstall: "apps:uninstall",
  DialogOpenApk: "dialog:open-apk",
  DialogOpenFile: "dialog:open-file",
  DialogSaveFile: "dialog:save-file",
  ExportSaveText: "export:save-text",
  DownloadStart: "download:start",
  DownloadCancel: "download:cancel",
  ShellExec: "shell:exec",
  PayloadInspect: "payload:inspect",
  ScrcpyStart: "scrcpy:start",
  ScrcpyStop: "scrcpy:stop",
  ScrcpyControl: "scrcpy:control",
  LogcatStart: "logcat:start",
  LogcatStop: "logcat:stop",
  TasksEnqueue: "tasks:enqueue",
  TasksList: "tasks:list",
  TasksCancel: "tasks:cancel",
  TasksClearFinished: "tasks:clear-finished",
  AutomationList: "automation:list",
  AutomationLoad: "automation:load",
  AutomationSave: "automation:save",
  AutomationDelete: "automation:delete",
  TermuxDeploy: "termux:deploy",
  TermuxRun: "termux:run",
  TermuxScriptsList: "termux:scripts:list",
  TermuxScriptLoad: "termux:scripts:load",
  TermuxScriptSave: "termux:scripts:save",
  TermuxScriptDelete: "termux:scripts:delete",
  RootPlan: "root:plan",
  BootInspect: "boot:inspect",
  VisionFindColor: "vision:findColor",
  VisionFindImage: "vision:findImage",
  RootExecute: "root:execute",
  RootConfirmRespond: "root:confirm-respond",
  AiConfigGet: "ai:config:get",
  AiConfigStatus: "ai:config:status",
  AiConfigSet: "ai:config:set",
  AiStep: "ai:step",
  AiTestConnection: "ai:test-connection",
  ModulesList: "modules:list",
  ModulesSetEnabled: "modules:set-enabled",
  ModulesSetRemoval: "modules:set-removal",
  ModulesInstall: "modules:install",
  FlashFastbootDevices: "flash:fastboot-devices",
  FlashFlash: "flash:flash",
  FlashErase: "flash:erase",
  FlashFormat: "flash:format",
  FlashReboot: "flash:reboot",
  FlashSideload: "flash:sideload",
  FlashExtract: "flash:extract",
  FarmDevicesList: "farm:devices:list",
  FarmDevicesAdd: "farm:devices:add",
  FarmDevicesRemove: "farm:devices:remove",
  FarmTemplatesList: "farm:templates:list",
  FarmTemplatesSave: "farm:templates:save",
  FarmTemplatesRemove: "farm:templates:remove",
  FarmJobsList: "farm:jobs:list",
  FarmJobsSave: "farm:jobs:save",
  FarmJobsRemove: "farm:jobs:remove",
  FarmJobsRunNow: "farm:jobs:run-now",
  FarmRunsList: "farm:runs:list",
  PortalTree: "portal:tree",
  // Events (main -> renderer)
  EvtDevicesChanged: "evt:devices-changed",
  EvtScrcpyPacket: "evt:scrcpy-packet",
  EvtScrcpyClosed: "evt:scrcpy-closed",
  EvtLogcatLine: "evt:logcat-line",
  EvtLogcatClosed: "evt:logcat-closed",
  EvtTasksChanged: "evt:tasks-changed",
  EvtTermuxProgress: "evt:termux-progress",
  EvtTermuxRunProgress: "evt:termux-run-progress",
  EvtRootProgress: "evt:root-progress",
  EvtRootConfirm: "evt:root-confirm",
  EvtDownloadProgress: "evt:download-progress",
  EvtDownloadDone: "evt:download-done",
  EvtFarmRunChanged: "evt:farm-run-changed",
} as const;

/**
 * The full API surface exposed on `window.api` via the preload contextBridge.
 * Both preload and renderer import this type so the boundary stays honest.
 */
export interface ControlApi {
  adb: {
    status(): Promise<AdbStatus>;
  };
  deps: {
    /** Detect external binaries (adb/fastboot/scrcpy-server) + install guidance. */
    check(): Promise<DependencyReport>;
  };
  devices: {
    list(): Promise<DeviceSummary[]>;
    info(serial: string): Promise<DeviceInfo>;
    /** Read per-core CPU frequency state (sysfs cpufreq). */
    cpu(serial: string): Promise<CpuInfo>;
    /** Reboot the device into the given target (power menu). */
    reboot(serial: string, target: RebootTarget): Promise<ShellResult>;
    /** Subscribe to device list changes; returns an unsubscribe fn. */
    onChanged(cb: (devices: DeviceSummary[]) => void): () => void;
  };
  files: {
    list(serial: string, path: string): Promise<FileEntry[]>;
    pull(serial: string, remote: string, localDir: string): Promise<TransferResult>;
    push(serial: string, localPath: string, remoteDir: string): Promise<TransferResult>;
  };
  apps: {
    list(serial: string, includeSystem: boolean): Promise<AppPackage[]>;
    install(serial: string, apkPath: string): Promise<TransferResult>;
    uninstall(serial: string, packageName: string): Promise<TransferResult>;
  };
  dialog: {
    /** Open a native file picker for an APK; resolves to the path or null if canceled. */
    openApk(): Promise<string | null>;
    /** Generic file picker; `extensions` like ["zip"]. Null if canceled. */
    openFile(opts?: { title?: string; extensions?: string[] }): Promise<string | null>;
    /** Save-as picker; resolves to the chosen path or null if canceled. */
    saveFile(opts?: { title?: string; defaultName?: string }): Promise<string | null>;
  };
  export: {
    /** Write text to a host-side path (e.g. the "读屏导出" result); overwrites if it exists. */
    saveText(filePath: string, content: string): Promise<void>;
  };
  download: {
    /** Begin a resumable download; returns the id used for progress/cancel. */
    start(url: string, dest: string): Promise<string>;
    /** Cancel an in-flight download by id. */
    cancel(id: string): void;
    /** Subscribe to byte progress; returns unsubscribe. */
    onProgress(cb: (p: DownloadProgress) => void): () => void;
    /** Subscribe to completion (success/failure/cancel); returns unsubscribe. */
    onDone(cb: (d: DownloadDone) => void): () => void;
  };
  shell: {
    exec(serial: string, command: string): Promise<ShellResult>;
  };
  payload: {
    inspect(path: string): Promise<PayloadManifest>;
  };
  scrcpy: {
    start(serial: string, opts?: ScrcpyStartOptions): Promise<ScrcpyMeta>;
    stop(sessionId: string): Promise<void>;
    control(sessionId: string, msg: ScrcpyControl): Promise<void>;
    /** Subscribe to decoded video packets; returns an unsubscribe fn. */
    onPacket(cb: (packet: ScrcpyVideoPacket) => void): () => void;
    /** Subscribe to session-closed events; returns an unsubscribe fn. */
    onClosed(cb: (info: { sessionId: string; reason: string }) => void): () => void;
  };
  logcat: {
    /** Start a live log stream restricted to the current process of one package. */
    start(serial: string, packageName: string): Promise<LogcatStartResult>;
    stop(sessionId: string): Promise<void>;
    onLine(cb: (line: LogcatLine) => void): () => void;
    onClosed(cb: (info: LogcatClosed) => void): () => void;
  };
  tasks: {
    /** Fan a batch operation out across devices; returns the created tasks. */
    enqueue(spec: BatchTaskSpec): Promise<BatchTask[]>;
    list(): Promise<BatchTask[]>;
    cancel(taskId: string): Promise<void>;
    /** Drop finished (success/error/canceled) tasks from the list. */
    clearFinished(): Promise<void>;
    /** Subscribe to task list changes; returns an unsubscribe fn. */
    onChanged(cb: (tasks: BatchTask[]) => void): () => void;
  };
  automation: {
    /** Saved macros, metadata only, newest first. */
    list(): Promise<MacroSummary[]>;
    /** Load a full macro (with events) by name. */
    load(name: string): Promise<Macro>;
    /** Persist a recorded macro; returns its stored summary. */
    save(macro: Macro): Promise<MacroSummary>;
    /** Delete a saved macro by name. */
    remove(name: string): Promise<void>;
  };
  termux: {
    /** Install Termux and run a script in it; resolves with the final steps. */
    deploy(spec: TermuxDeploySpec): Promise<TermuxStep[]>;
    /** Subscribe to per-step progress during a deploy; returns unsubscribe. */
    onProgress(cb: (steps: TermuxStep[]) => void): () => void;
    /** Run a script in an already-installed Termux (no install step). */
    run(spec: TermuxRunSpec): Promise<TermuxStep[]>;
    /** Subscribe to per-step progress during a run; returns unsubscribe. */
    onRunProgress(cb: (steps: TermuxStep[]) => void): () => void;
    /** Saved scripts: named, bash-style bodies persisted on disk. */
    scripts: {
      list(): Promise<TermuxScriptSummary[]>;
      load(name: string): Promise<string>;
      save(name: string, content: string): Promise<TermuxScriptSummary>;
      remove(name: string): Promise<void>;
    };
  };
  root: {
    /** Profile the device + match a recipe → read-only plan, recipe, warnings. */
    plan(serial: string): Promise<RootPlan>;
    /** Execute the gated root state machine; resolves with the final result. */
    execute(serial: string): Promise<RootRunResult>;
    /** Answer a destructive-phase confirmation prompt. */
    respondConfirm(id: string, ok: boolean): void;
    /** Subscribe to phase progress during an execution; returns unsubscribe. */
    onProgress(cb: (phases: RootPhaseState[]) => void): () => void;
    /** Subscribe to confirmation prompts; returns unsubscribe. */
    onConfirm(cb: (req: RootConfirmRequest) => void): () => void;
  };
  boot: {
    /** Inspect a local firmware/boot file: kind, boot magic, size, sha256. */
    inspect(filePath: string): Promise<BootInspection>;
  };
  vision: {
    /** Locate the first on-screen pixel matching a color. */
    findColor(serial: string, spec: ColorSpec): Promise<VisionPoint | null>;
    /** Locate a PNG template on screen (best match ≥ threshold, else null). */
    findImage(serial: string, templatePath: string, threshold?: number): Promise<VisionMatch | null>;
  };
  flash: {
    /** Serials currently in fastboot/bootloader mode. */
    fastbootDevices(): Promise<string[]>;
    /** `fastboot flash <partition> <image>`. */
    flash(serial: string, partition: string, imagePath: string): Promise<ShellResult>;
    /** `fastboot erase <partition>`. */
    erase(serial: string, partition: string): Promise<ShellResult>;
    /** `fastboot format <partition>`. */
    format(serial: string, partition: string): Promise<ShellResult>;
    /** Reboot via fastboot to system / bootloader / fastbootd. */
    reboot(serial: string, target: FlashRebootTarget): Promise<ShellResult>;
    /** `adb sideload <zip>` (device in recovery sideload mode). */
    sideload(serial: string, zipPath: string): Promise<ShellResult>;
    /** Root dd-extract a partition to a local file. */
    extract(serial: string, partition: string, localPath: string): Promise<TransferResult>;
  };
  modules: {
    /** Detect the root solution and list installed modules. */
    list(serial: string): Promise<RootModuleList>;
    /** Enable/disable a module via its `disable` marker. */
    setEnabled(serial: string, id: string, enabled: boolean): Promise<void>;
    /** Mark/unmark a module for removal on next reboot. */
    setRemoval(serial: string, id: string, remove: boolean): Promise<void>;
    /** Push and install a module zip via the manager CLI; returns its output. */
    install(serial: string, solution: RootSolution, localZip: string): Promise<string>;
  };
  ai: {
    /** Read the saved AI connection settings (key included; local trust). */
    getConfig(): Promise<AiConfig>;
    /** Read AI connection status without exposing the API key. */
    getStatus(): Promise<AiConfigStatus>;
    /** Persist AI connection settings; returns the stored config. */
    setConfig(config: AiConfig): Promise<AiConfig>;
    /** Ask the model for the next action given the goal, history, and screen. */
    step(req: AiStepRequest): Promise<AiDecision>;
    /** Live-check a (possibly unsaved) single endpoint (either stage); also returns the model list. */
    testConnection(config: AiModelConfig): Promise<AiConnectionTestResult>;
  };
  farm: {
    devices: {
      list(): Promise<FarmDevice[]>;
      /** Register a device, or update its tags/note if already in the pool. */
      add(input: FarmDeviceInput): Promise<FarmDevice>;
      remove(serial: string): Promise<void>;
    };
    templates: {
      list(): Promise<FarmTemplate[]>;
      /** Create (no id) or update (id set); rejected if the body fails the safety guard. */
      save(input: FarmTemplateInput): Promise<FarmTemplate>;
      remove(id: string): Promise<void>;
    };
    jobs: {
      list(): Promise<FarmJob[]>;
      save(input: FarmJobInput): Promise<FarmJob>;
      remove(id: string): Promise<void>;
      /** Dispatch a job immediately regardless of its trigger; resolves with the finished run. */
      runNow(id: string): Promise<FarmRun>;
    };
    runs: {
      /** Most recent runs, newest first. */
      list(limit?: number): Promise<FarmRun[]>;
      /** Subscribe to run start/finish events; returns an unsubscribe fn. */
      onChanged(cb: (run: FarmRun) => void): () => void;
    };
  };
  portal: {
    /** Read the current accessibility tree via the Portal app's ContentProvider. */
    getTree(serial: string): Promise<PortalTree>;
  };
}

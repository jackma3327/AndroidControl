/**
 * IPC contract shared by main (handlers) and preload (invokers).
 *
 * Channels are split into request/response (ipcMain.handle / invoke) and
 * events (main -> renderer via webContents.send).
 */

import type { PayloadManifest } from "../main/services/payload/index.js";
import type {
  AdbStatus,
  AppPackage,
  BatchTask,
  BatchTaskSpec,
  DeviceInfo,
  DeviceSummary,
  FileEntry,
  BootInspection,
  ColorSpec,
  Macro,
  MacroSummary,
  RootConfirmRequest,
  RootPhaseState,
  RootPlan,
  RootRunResult,
  TermuxDeploySpec,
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
  DevicesList: "devices:list",
  DeviceInfo: "device:info",
  FilesList: "files:list",
  FilesPull: "files:pull",
  FilesPush: "files:push",
  AppsList: "apps:list",
  AppsInstall: "apps:install",
  AppsUninstall: "apps:uninstall",
  ShellExec: "shell:exec",
  PayloadInspect: "payload:inspect",
  ScrcpyStart: "scrcpy:start",
  ScrcpyStop: "scrcpy:stop",
  ScrcpyControl: "scrcpy:control",
  TasksEnqueue: "tasks:enqueue",
  TasksList: "tasks:list",
  TasksCancel: "tasks:cancel",
  TasksClearFinished: "tasks:clear-finished",
  AutomationList: "automation:list",
  AutomationLoad: "automation:load",
  AutomationSave: "automation:save",
  AutomationDelete: "automation:delete",
  TermuxDeploy: "termux:deploy",
  RootPlan: "root:plan",
  BootInspect: "boot:inspect",
  VisionFindColor: "vision:findColor",
  VisionFindImage: "vision:findImage",
  RootExecute: "root:execute",
  RootConfirmRespond: "root:confirm-respond",
  // Events (main -> renderer)
  EvtDevicesChanged: "evt:devices-changed",
  EvtScrcpyPacket: "evt:scrcpy-packet",
  EvtScrcpyClosed: "evt:scrcpy-closed",
  EvtTasksChanged: "evt:tasks-changed",
  EvtTermuxProgress: "evt:termux-progress",
  EvtRootProgress: "evt:root-progress",
  EvtRootConfirm: "evt:root-confirm",
} as const;

/**
 * The full API surface exposed on `window.api` via the preload contextBridge.
 * Both preload and renderer import this type so the boundary stays honest.
 */
export interface ControlApi {
  adb: {
    status(): Promise<AdbStatus>;
  };
  devices: {
    list(): Promise<DeviceSummary[]>;
    info(serial: string): Promise<DeviceInfo>;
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
}

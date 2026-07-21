/**
 * Preload: exposes a typed, minimal API on window.api via contextBridge.
 * The renderer never touches ipcRenderer directly — this is the trust boundary.
 */

import { contextBridge, ipcRenderer } from "electron";

import { IpcChannel, type ControlApi } from "../shared/ipc.js";
import type {
  BatchTask,
  DeviceSummary,
  DownloadDone,
  DownloadProgress,
  FarmRun,
  LogcatClosed,
  LogcatLine,
  RootConfirmRequest,
  RootPhaseState,
  ScrcpyVideoPacket,
  TermuxStep,
} from "../shared/types.js";

const api: ControlApi = {
  adb: {
    status: () => ipcRenderer.invoke(IpcChannel.AdbStatus),
  },
  deps: {
    check: () => ipcRenderer.invoke(IpcChannel.DepsCheck),
  },
  devices: {
    list: () => ipcRenderer.invoke(IpcChannel.DevicesList),
    info: (serial) => ipcRenderer.invoke(IpcChannel.DeviceInfo, serial),
    cpu: (serial) => ipcRenderer.invoke(IpcChannel.DeviceCpu, serial),
    reboot: (serial, target) => ipcRenderer.invoke(IpcChannel.DeviceReboot, serial, target),
    onChanged: (cb) => {
      const listener = (_e: unknown, devices: DeviceSummary[]) => cb(devices);
      ipcRenderer.on(IpcChannel.EvtDevicesChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtDevicesChanged, listener);
    },
  },
  files: {
    list: (serial, path) => ipcRenderer.invoke(IpcChannel.FilesList, serial, path),
    pull: (serial, remote, localDir) =>
      ipcRenderer.invoke(IpcChannel.FilesPull, serial, remote, localDir),
    push: (serial, localPath, remoteDir) =>
      ipcRenderer.invoke(IpcChannel.FilesPush, serial, localPath, remoteDir),
  },
  apps: {
    list: (serial, includeSystem) =>
      ipcRenderer.invoke(IpcChannel.AppsList, serial, includeSystem),
    install: (serial, apkPath) =>
      ipcRenderer.invoke(IpcChannel.AppsInstall, serial, apkPath),
    uninstall: (serial, packageName) =>
      ipcRenderer.invoke(IpcChannel.AppsUninstall, serial, packageName),
  },
  dialog: {
    openApk: () => ipcRenderer.invoke(IpcChannel.DialogOpenApk),
    openFile: (opts) => ipcRenderer.invoke(IpcChannel.DialogOpenFile, opts),
    saveFile: (opts) => ipcRenderer.invoke(IpcChannel.DialogSaveFile, opts),
  },
  export: {
    saveText: (filePath, content) => ipcRenderer.invoke(IpcChannel.ExportSaveText, filePath, content),
  },
  download: {
    start: (url, dest) => ipcRenderer.invoke(IpcChannel.DownloadStart, url, dest),
    cancel: (id) => ipcRenderer.send(IpcChannel.DownloadCancel, id),
    onProgress: (cb) => {
      const listener = (_e: unknown, p: DownloadProgress) => cb(p);
      ipcRenderer.on(IpcChannel.EvtDownloadProgress, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtDownloadProgress, listener);
    },
    onDone: (cb) => {
      const listener = (_e: unknown, d: DownloadDone) => cb(d);
      ipcRenderer.on(IpcChannel.EvtDownloadDone, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtDownloadDone, listener);
    },
  },
  shell: {
    exec: (serial, command) => ipcRenderer.invoke(IpcChannel.ShellExec, serial, command),
  },
  payload: {
    inspect: (path) => ipcRenderer.invoke(IpcChannel.PayloadInspect, path),
  },
  scrcpy: {
    start: (serial, opts) => ipcRenderer.invoke(IpcChannel.ScrcpyStart, serial, opts),
    stop: (sessionId) => ipcRenderer.invoke(IpcChannel.ScrcpyStop, sessionId),
    control: (sessionId, msg) =>
      ipcRenderer.invoke(IpcChannel.ScrcpyControl, sessionId, msg),
    onPacket: (cb) => {
      const listener = (_e: unknown, packet: ScrcpyVideoPacket) => cb(packet);
      ipcRenderer.on(IpcChannel.EvtScrcpyPacket, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtScrcpyPacket, listener);
    },
    onClosed: (cb) => {
      const listener = (_e: unknown, info: { sessionId: string; reason: string }) =>
        cb(info);
      ipcRenderer.on(IpcChannel.EvtScrcpyClosed, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtScrcpyClosed, listener);
    },
  },
  logcat: {
    start: (serial, packageName) => ipcRenderer.invoke(IpcChannel.LogcatStart, serial, packageName),
    stop: (sessionId) => ipcRenderer.invoke(IpcChannel.LogcatStop, sessionId),
    onLine: (cb) => {
      const listener = (_e: unknown, line: LogcatLine) => cb(line);
      ipcRenderer.on(IpcChannel.EvtLogcatLine, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtLogcatLine, listener);
    },
    onClosed: (cb) => {
      const listener = (_e: unknown, info: LogcatClosed) => cb(info);
      ipcRenderer.on(IpcChannel.EvtLogcatClosed, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtLogcatClosed, listener);
    },
  },
  tasks: {
    enqueue: (spec) => ipcRenderer.invoke(IpcChannel.TasksEnqueue, spec),
    list: () => ipcRenderer.invoke(IpcChannel.TasksList),
    cancel: (taskId) => ipcRenderer.invoke(IpcChannel.TasksCancel, taskId),
    clearFinished: () => ipcRenderer.invoke(IpcChannel.TasksClearFinished),
    onChanged: (cb) => {
      const listener = (_e: unknown, snapshot: BatchTask[]) => cb(snapshot);
      ipcRenderer.on(IpcChannel.EvtTasksChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtTasksChanged, listener);
    },
  },
  automation: {
    list: () => ipcRenderer.invoke(IpcChannel.AutomationList),
    load: (name) => ipcRenderer.invoke(IpcChannel.AutomationLoad, name),
    save: (macro) => ipcRenderer.invoke(IpcChannel.AutomationSave, macro),
    remove: (name) => ipcRenderer.invoke(IpcChannel.AutomationDelete, name),
  },
  termux: {
    deploy: (spec) => ipcRenderer.invoke(IpcChannel.TermuxDeploy, spec),
    onProgress: (cb) => {
      const listener = (_e: unknown, steps: TermuxStep[]) => cb(steps);
      ipcRenderer.on(IpcChannel.EvtTermuxProgress, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtTermuxProgress, listener);
    },
    run: (spec) => ipcRenderer.invoke(IpcChannel.TermuxRun, spec),
    onRunProgress: (cb) => {
      const listener = (_e: unknown, steps: TermuxStep[]) => cb(steps);
      ipcRenderer.on(IpcChannel.EvtTermuxRunProgress, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtTermuxRunProgress, listener);
    },
    scripts: {
      list: () => ipcRenderer.invoke(IpcChannel.TermuxScriptsList),
      load: (name) => ipcRenderer.invoke(IpcChannel.TermuxScriptLoad, name),
      save: (name, content) => ipcRenderer.invoke(IpcChannel.TermuxScriptSave, name, content),
      remove: (name) => ipcRenderer.invoke(IpcChannel.TermuxScriptDelete, name),
    },
  },
  root: {
    plan: (serial) => ipcRenderer.invoke(IpcChannel.RootPlan, serial),
    execute: (serial) => ipcRenderer.invoke(IpcChannel.RootExecute, serial),
    respondConfirm: (id, ok) => ipcRenderer.send(IpcChannel.RootConfirmRespond, id, ok),
    onProgress: (cb) => {
      const listener = (_e: unknown, phases: RootPhaseState[]) => cb(phases);
      ipcRenderer.on(IpcChannel.EvtRootProgress, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtRootProgress, listener);
    },
    onConfirm: (cb) => {
      const listener = (_e: unknown, req: RootConfirmRequest) => cb(req);
      ipcRenderer.on(IpcChannel.EvtRootConfirm, listener);
      return () => ipcRenderer.removeListener(IpcChannel.EvtRootConfirm, listener);
    },
  },
  boot: {
    inspect: (filePath) => ipcRenderer.invoke(IpcChannel.BootInspect, filePath),
  },
  vision: {
    findColor: (serial, spec) => ipcRenderer.invoke(IpcChannel.VisionFindColor, serial, spec),
    findImage: (serial, templatePath, threshold) =>
      ipcRenderer.invoke(IpcChannel.VisionFindImage, serial, templatePath, threshold),
  },
  flash: {
    fastbootDevices: () => ipcRenderer.invoke(IpcChannel.FlashFastbootDevices),
    flash: (serial, partition, imagePath) =>
      ipcRenderer.invoke(IpcChannel.FlashFlash, serial, partition, imagePath),
    erase: (serial, partition) => ipcRenderer.invoke(IpcChannel.FlashErase, serial, partition),
    format: (serial, partition) => ipcRenderer.invoke(IpcChannel.FlashFormat, serial, partition),
    reboot: (serial, target) => ipcRenderer.invoke(IpcChannel.FlashReboot, serial, target),
    sideload: (serial, zipPath) => ipcRenderer.invoke(IpcChannel.FlashSideload, serial, zipPath),
    extract: (serial, partition, localPath) =>
      ipcRenderer.invoke(IpcChannel.FlashExtract, serial, partition, localPath),
  },
  modules: {
    list: (serial) => ipcRenderer.invoke(IpcChannel.ModulesList, serial),
    setEnabled: (serial, id, enabled) =>
      ipcRenderer.invoke(IpcChannel.ModulesSetEnabled, serial, id, enabled),
    setRemoval: (serial, id, remove) =>
      ipcRenderer.invoke(IpcChannel.ModulesSetRemoval, serial, id, remove),
    install: (serial, solution, localZip) =>
      ipcRenderer.invoke(IpcChannel.ModulesInstall, serial, solution, localZip),
  },
  ai: {
    getConfig: () => ipcRenderer.invoke(IpcChannel.AiConfigGet),
    getStatus: () => ipcRenderer.invoke(IpcChannel.AiConfigStatus),
    setConfig: (config) => ipcRenderer.invoke(IpcChannel.AiConfigSet, config),
    step: (req) => ipcRenderer.invoke(IpcChannel.AiStep, req),
    testConnection: (config) => ipcRenderer.invoke(IpcChannel.AiTestConnection, config),
  },
  farm: {
    devices: {
      list: () => ipcRenderer.invoke(IpcChannel.FarmDevicesList),
      add: (input) => ipcRenderer.invoke(IpcChannel.FarmDevicesAdd, input),
      remove: (serial) => ipcRenderer.invoke(IpcChannel.FarmDevicesRemove, serial),
    },
    templates: {
      list: () => ipcRenderer.invoke(IpcChannel.FarmTemplatesList),
      save: (input) => ipcRenderer.invoke(IpcChannel.FarmTemplatesSave, input),
      remove: (id) => ipcRenderer.invoke(IpcChannel.FarmTemplatesRemove, id),
    },
    jobs: {
      list: () => ipcRenderer.invoke(IpcChannel.FarmJobsList),
      save: (input) => ipcRenderer.invoke(IpcChannel.FarmJobsSave, input),
      remove: (id) => ipcRenderer.invoke(IpcChannel.FarmJobsRemove, id),
      runNow: (id) => ipcRenderer.invoke(IpcChannel.FarmJobsRunNow, id),
    },
    runs: {
      list: (limit) => ipcRenderer.invoke(IpcChannel.FarmRunsList, limit),
      onChanged: (cb) => {
        const listener = (_e: unknown, run: FarmRun) => cb(run);
        ipcRenderer.on(IpcChannel.EvtFarmRunChanged, listener);
        return () => ipcRenderer.removeListener(IpcChannel.EvtFarmRunChanged, listener);
      },
    },
  },
  portal: {
    getTree: (serial) => ipcRenderer.invoke(IpcChannel.PortalTree, serial),
  },
};

contextBridge.exposeInMainWorld("api", api);

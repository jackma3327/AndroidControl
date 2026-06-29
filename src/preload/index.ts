/**
 * Preload: exposes a typed, minimal API on window.api via contextBridge.
 * The renderer never touches ipcRenderer directly — this is the trust boundary.
 */

import { contextBridge, ipcRenderer } from "electron";

import { IpcChannel, type ControlApi } from "../shared/ipc.js";
import type {
  BatchTask,
  DeviceSummary,
  RootConfirmRequest,
  RootPhaseState,
  ScrcpyVideoPacket,
  TermuxStep,
} from "../shared/types.js";

const api: ControlApi = {
  adb: {
    status: () => ipcRenderer.invoke(IpcChannel.AdbStatus),
  },
  devices: {
    list: () => ipcRenderer.invoke(IpcChannel.DevicesList),
    info: (serial) => ipcRenderer.invoke(IpcChannel.DeviceInfo, serial),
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
};

contextBridge.exposeInMainWorld("api", api);

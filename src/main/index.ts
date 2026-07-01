/** Electron main process entry: app lifecycle + window + service wiring. */

import { existsSync } from "node:fs";
import { join } from "node:path";

import { app, BrowserWindow, nativeImage, shell } from "electron";

import { AdbClient } from "./adb/AdbClient.js";
import { DeviceManager } from "./device/DeviceManager.js";
import { ScrcpyManager } from "./scrcpy/ScrcpyManager.js";
import { TaskQueue } from "./services/TaskQueue.js";
import { MacroStore } from "./services/automation.js";
import { ScriptStore } from "./services/termuxScripts.js";
import { AiConfigStore } from "./services/aiConfig.js";
import { FarmService } from "./services/farm/index.js";
import { PortalClient } from "./services/portal/client.js";
import { registerIpc } from "./ipc.js";
import { setupAutoUpdate } from "./updater.js";

let mainWindow: BrowserWindow | null = null;

// In dev the icon lives in the repo (out/main → ../../build); packaged builds
// use the platform icon baked into the app bundle, so this path is dev-only.
const DEV_ICON = join(__dirname, "../../build/icon.png");

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 600,
    show: false,
    title: "AndroidControl",
    ...(existsSync(DEV_ICON) ? { icon: DEV_ICON } : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.on("ready-to-show", () => win.show());

  // Open external links in the system browser, never in-app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  // electron-vite injects the dev server URL in development.
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }

  return win;
}

app.whenReady().then(() => {
  // macOS ignores the BrowserWindow icon; set the dock icon directly in dev.
  if (process.platform === "darwin" && app.dock && existsSync(DEV_ICON)) {
    app.dock.setIcon(nativeImage.createFromPath(DEV_ICON));
  }

  const adb = new AdbClient();
  const manager = new DeviceManager(adb);
  const scrcpy = new ScrcpyManager(adb);
  const tasks = new TaskQueue();
  const macros = new MacroStore(join(app.getPath("userData"), "macros"));
  const scripts = new ScriptStore(join(app.getPath("userData"), "termux-scripts"));
  const aiConfig = new AiConfigStore(app.getPath("userData"));
  const farm = new FarmService(adb, manager, tasks, join(app.getPath("userData"), "farm"));
  const portal = new PortalClient(adb);

  mainWindow = createWindow();
  registerIpc(adb, manager, scrcpy, tasks, macros, scripts, aiConfig, farm, portal, () => mainWindow);
  manager.start();
  farm.start();

  // Check for updates in the background (no-op in dev / when no feed is set).
  void setupAutoUpdate((m) => console.log("[updater]", m));

  app.on("before-quit", () => void scrcpy.stopAll());
  app.on("before-quit", () => farm.stop());

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });

  app.on("before-quit", () => manager.stop());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

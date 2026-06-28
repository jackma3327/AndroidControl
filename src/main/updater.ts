/**
 * Auto-update wiring (M6), via electron-updater + the publish feed in
 * electron-builder.yml. Deliberately defensive: it only runs in a packaged app,
 * loads electron-updater through a guarded dynamic import, and swallows failures
 * (missing dependency in dev, no network, no feed configured) so a broken update
 * channel never blocks app startup.
 */

import { app } from "electron";

export async function setupAutoUpdate(log: (msg: string) => void = () => {}): Promise<void> {
  // Updates only make sense for an installed build; dev runs from source.
  if (!app.isPackaged) return;

  try {
    const { autoUpdater } = await import("electron-updater");
    autoUpdater.on("error", (e) => log(`update error: ${String(e)}`));
    autoUpdater.on("update-available", () => log("update available, downloading…"));
    autoUpdater.on("update-downloaded", () => log("update downloaded; will install on quit"));
    await autoUpdater.checkForUpdatesAndNotify();
  } catch (e) {
    log(`auto-update unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Minimal ambient declaration for electron-updater so the guarded dynamic
 * import in updater.ts type-checks without the package being installed. The
 * real types arrive once `npm install` pulls electron-updater; this only covers
 * the small surface we touch.
 */
declare module "electron-updater" {
  export const autoUpdater: {
    on(event: string, listener: (...args: unknown[]) => void): void;
    checkForUpdatesAndNotify(): Promise<unknown>;
  };
}

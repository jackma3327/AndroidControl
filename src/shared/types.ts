/** Domain types shared across the main, preload, and renderer processes. */

export type DeviceState =
  | "device"
  | "offline"
  | "unauthorized"
  | "recovery"
  | "fastboot"
  | "bootloader"
  | "unknown";

/** Lightweight device entry from `adb devices -l` — cheap, polled frequently. */
export interface DeviceSummary {
  serial: string;
  state: DeviceState;
  /** "usb" or "tcp" (wireless adb). */
  connection: "usb" | "tcp";
  model?: string;
  product?: string;
  transportId?: string;
}

/** Rich device info — gathered on demand via getprop/dumpsys. */
export interface DeviceInfo {
  serial: string;
  brand?: string;
  manufacturer?: string;
  model?: string;
  device?: string;
  androidVersion?: string;
  sdk?: number;
  buildFingerprint?: string;
  securityPatch?: string;
  abi?: string;
  /** ro.boot.flash.locked: true = bootloader locked. undefined = unknown. */
  bootloaderLocked?: boolean;
  verifiedBootState?: string;
  battery?: BatteryInfo;
  storage?: StorageInfo;
  memory?: MemoryInfo;
  screen?: ScreenInfo;
}

export interface BatteryInfo {
  level?: number; // 0-100
  status?: string; // charging / discharging / full ...
  temperatureC?: number;
  health?: string;
}

export interface StorageInfo {
  totalBytes?: number;
  usedBytes?: number;
  freeBytes?: number;
}

export interface MemoryInfo {
  totalKb?: number;
  availableKb?: number;
}

export interface ScreenInfo {
  width?: number;
  height?: number;
  density?: number;
}

/** A remote file/dir entry from `adb shell ls`. */
export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size?: number;
}

export interface AppPackage {
  packageName: string;
  system: boolean;
}

export interface ShellResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export interface TransferResult {
  ok: boolean;
  message: string;
}

/** Status of the bundled/located adb binary. */
export interface AdbStatus {
  available: boolean;
  path: string;
  version?: string;
  error?: string;
}

// --- batch task queue (group control) ------------------------------------

/** What a batch operation does on each target device. */
export type BatchTaskKind = "install" | "uninstall" | "push" | "shell";

/** A batch request: one operation fanned out across many devices. */
export interface BatchTaskSpec {
  kind: BatchTaskKind;
  serials: string[];
  /** install: local APK path. */
  apkPath?: string;
  /** uninstall: package name. */
  packageName?: string;
  /** push: local file/dir path. */
  localPath?: string;
  /** push: remote destination dir. */
  remoteDir?: string;
  /** shell: command line. */
  command?: string;
}

export type BatchTaskStatus = "pending" | "running" | "success" | "error" | "canceled";

/** A single device's slice of a batch — the unit tracked and reported. */
export interface BatchTask {
  id: string;
  batchId: string;
  serial: string;
  kind: BatchTaskKind;
  /** Human-readable summary, e.g. "安装 app.apk". */
  label: string;
  status: BatchTaskStatus;
  message?: string;
  startedAt?: number;
  finishedAt?: number;
}

// --- scrcpy screen mirroring ---------------------------------------------

export interface ScrcpyStartOptions {
  /** Cap the larger screen dimension; 0 = device native. */
  maxSize?: number;
  /** Video bit rate in bits/sec. */
  videoBitRate?: number;
  /** Frame rate cap. */
  maxFps?: number;
}

/** Negotiated stream parameters, returned once mirroring starts. */
export interface ScrcpyMeta {
  sessionId: string;
  serial: string;
  deviceName: string;
  width: number;
  height: number;
  codec: string; // "h264" | "h265" | "av1"
}

/** A demuxed video packet streamed to the renderer for decoding. */
export interface ScrcpyVideoPacket {
  sessionId: string;
  /** "config" carries SPS/PPS; "frame" is a coded picture. */
  type: "config" | "frame";
  keyframe: boolean;
  /** Presentation timestamp in microseconds. */
  ptsMicros: number;
  data: Uint8Array;
}

/** Input events injected back into the device over the control socket. */
export type ScrcpyControl =
  | {
      kind: "touch";
      action: "down" | "up" | "move";
      /** Coordinates in device pixels. */
      x: number;
      y: number;
      /** Current screen size in device pixels (for coordinate validation). */
      width: number;
      height: number;
      pointerId?: number;
      pressure?: number;
    }
  | {
      kind: "key";
      action: "down" | "up";
      keycode: number;
      repeat?: number;
      metaState?: number;
    }
  | {
      kind: "scroll";
      x: number;
      y: number;
      width: number;
      height: number;
      /** Horizontal/vertical scroll in [-1, 1]. */
      hscroll: number;
      vscroll: number;
    }
  | { kind: "backOrScreenOn"; action: "down" | "up" };

// --- automation: macro record / replay (M4) ------------------------------

/** One recorded input — a control message stamped with ms since record start. */
export interface MacroEvent {
  /** Milliseconds elapsed from the start of recording. */
  t: number;
  control: ScrcpyControl;
}

/**
 * A recorded input sequence, replayable on the source device or broadcast
 * across a group. The authoring resolution travels with it so replay can remap
 * coordinates onto followers of a different size (see renderer/scrcpy/coords).
 */
export interface Macro {
  name: string;
  /** Format version, for forward compatibility of the on-disk JSON. */
  version: 1;
  /** Unix epoch ms when recording started. */
  recordedAt: number;
  /** Resolution the macro was authored against, in device pixels. */
  width: number;
  height: number;
  events: MacroEvent[];
}

// --- Vision: find image / find color (M4) ---------------------------------

/** A target color to locate on screen (sRGB 0-255). */
export interface ColorSpec {
  r: number;
  g: number;
  b: number;
  /** Per-channel absolute tolerance (0 = exact). */
  tolerance?: number;
}

/** A located point in device pixels. */
export interface VisionPoint {
  x: number;
  y: number;
}

/** A located template region in device pixels + similarity score (0..1). */
export interface VisionMatch {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

// --- Boot-image pipeline (10.5) -------------------------------------------

/** Result of inspecting a local firmware/boot file. */
export interface BootInspection {
  path: string;
  size: number;
  /** Detected container/image kind (zip/payload/bootimg/…); see boot/probe.ts. */
  kind: string;
  /** True if the file itself is a raw boot image (ANDROID! magic). */
  isBootImage: boolean;
  sha256: string;
}

// --- Root wizard (L4) -----------------------------------------------------

/** Root-relevant device facts gathered before any destructive action. */
export interface RootProfile {
  serial: string;
  brand?: string;
  manufacturer?: string;
  /** ro.product.device codename, e.g. "oriole" (Pixel 6). */
  device?: string;
  model?: string;
  androidVersion?: string;
  sdk?: number;
  buildFingerprint?: string;
  /** ro.boot.flash.locked: bootloader locked? undefined = unknown. */
  bootloaderLocked?: boolean;
  /** A/B slot suffix ("_a"/"_b") if present → device is A/B. */
  slotSuffix?: string;
  /** Whether the device has a dedicated init_boot partition (GKI, Android 13+). */
  hasInitBoot?: boolean;
  /** Partition whose ramdisk Magisk patches: "init_boot" or "boot". */
  bootPartition?: "init_boot" | "boot";
}

/** Phases of the root state machine, in execution order (+ terminal states). */
export type RootPhase =
  | "preflight"
  | "unlock"
  | "acquire"
  | "patch"
  | "backup"
  | "flash"
  | "verify"
  | "done"
  | "recover"
  | "failed";

export type RootPhaseStatus =
  | "pending"
  | "running"
  | "success"
  | "error"
  | "skipped"
  | "awaiting-confirm";

export interface RootPhaseState {
  phase: RootPhase;
  label: string;
  status: RootPhaseStatus;
  detail?: string;
  /** Destructive phases require explicit user confirmation before action. */
  destructive: boolean;
}

/** How a device family unlocks its bootloader. */
export type RootUnlockMethod = "fastboot" | "mi-unlock" | "manual";

/** A data-driven matcher + guidance for a device family. */
export interface RootRecipe {
  id: string;
  label: string;
  /** All present criteria must hold; more criteria = more specific = higher score. */
  match: {
    brand?: string;
    manufacturer?: string;
    /** Exact codename match (ro.product.device). */
    device?: string;
    minSdk?: number;
  };
  unlockMethod: RootUnlockMethod;
  /** Family-specific instructions/cautions shown in the wizard. */
  notes: string[];
}

export interface RootRecipeMatch {
  recipe: RootRecipe;
  score: number;
}

/** The full wizard plan: profile + chosen recipe + phase checklist + warnings. */
export interface RootPlan {
  profile: RootProfile;
  recipe?: RootRecipe;
  phases: RootPhaseState[];
  warnings: string[];
}

export type RootRunOutcome = "done" | "failed" | "recovered";

export interface RootRunResult {
  outcome: RootRunOutcome;
  phases: RootPhaseState[];
}

/** A pending confirmation prompt for a destructive phase, awaiting the user. */
export interface RootConfirmRequest {
  id: string;
  phase: RootPhase;
}

// --- Termux one-tap deploy (automation) ----------------------------------

/** A request to install Termux and run a script inside it on one device. */
export interface TermuxDeploySpec {
  serial: string;
  /** Local APK path (Termux must be the F-Droid/GitHub build, not Play). */
  apkPath: string;
  /** Package id; defaults to "com.termux". */
  packageName?: string;
  /** Shell script body to run inside Termux (pushed, then bash-invoked). */
  script: string;
  /** Seconds to wait after launch for first-run bootstrap before injecting. */
  launchWaitSec?: number;
}

export type TermuxStepStatus = "pending" | "running" | "success" | "error" | "skipped";

/** One phase of the deploy flow, streamed to the UI as it progresses. */
export interface TermuxStep {
  /** Stable id the executor switches on: install/push/chmod/launch/wait/inject. */
  id: string;
  label: string;
  status: TermuxStepStatus;
  detail?: string;
}

/** Macro listing entry — metadata only, without the events payload. */
export interface MacroSummary {
  name: string;
  recordedAt: number;
  width: number;
  height: number;
  eventCount: number;
  /** Wall-clock length in ms (the last event's offset). */
  durationMs: number;
}

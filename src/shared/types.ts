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

/** Per-core CPU frequency state, read from sysfs cpufreq. Values in kHz. */
export interface CpuCore {
  core: number;
  curKhz?: number;
  governor?: string;
  minKhz?: number;
  maxKhz?: number;
  /** Frequencies the governor may scale to, ascending. */
  availableKhz?: number[];
}

export interface CpuInfo {
  cores: CpuCore[];
}

/**
 * Targets for `adb reboot` — the power menu. "system" is a plain reboot;
 * "poweroff" shuts the device down. The rest map to adb's reboot arguments.
 */
export type RebootTarget =
  | "system"
  | "bootloader" // Fastboot (bootloader)
  | "fastbootd" // FastbootD (userspace fastboot)
  | "recovery"
  | "sideload"
  | "edl" // Emergency Download (Qualcomm 9008)
  | "poweroff";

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

// --- external dependency detection (settings) ----------------------------

export type OsKey = "mac" | "win" | "linux" | "other";

/** Detection result for one external binary the app shells out to. */
export interface DependencyStatus {
  id: "adb" | "fastboot" | "scrcpy-server";
  label: string;
  /** Core features break without it (vs. optional). */
  required: boolean;
  found: boolean;
  /** Resolved path or bare command name being used. */
  path?: string;
  version?: string;
  /** Error or a human note (e.g. version must match for scrcpy). */
  detail?: string;
  /** Per-OS install/setup guidance. */
  install: Record<Exclude<OsKey, "other">, string>;
}

export interface DependencyReport {
  os: OsKey;
  deps: DependencyStatus[];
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
  /** Frame rate cap; 0/undefined = unlimited. */
  maxFps?: number;
  /** Keep the device awake while mirroring (scrcpy stay_awake). */
  stayAwake?: boolean;
  /** Lock capture orientation: 0/1/2/3 (×90°); -1/undefined = unlocked. */
  lockOrientation?: number;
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

// --- device logcat streaming --------------------------------------------

/** Metadata returned when a package-scoped logcat stream starts. */
export interface LogcatStartResult {
  sessionId: string;
  serial: string;
  packageName: string;
  pid: number;
}

/** One raw logcat line routed from main to the renderer. */
export interface LogcatLine {
  sessionId: string;
  text: string;
}

/** Final state for a logcat stream. */
export interface LogcatClosed {
  sessionId: string;
  reason: string;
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
  | { kind: "backOrScreenOn"; action: "down" | "up" }
  /**
   * Set the device clipboard; `paste: true` also injects a PASTE key press,
   * which is the reliable path for typing non-ASCII text (adb `input text`
   * silently drops CJK) — requires an already-focused editable field.
   */
  | { kind: "setClipboard"; text: string; paste: boolean };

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
  /** Stable id the executor switches on, e.g. install/push/chmod/artifacts/launch/wait/inject. */
  id: string;
  label: string;
  status: TermuxStepStatus;
  detail?: string;
}

export interface TermuxArtifactSpec {
  /** Host-side URL to download before the Termux script starts. */
  url: string;
  /** Exact device path where adb push should place the downloaded artifact. */
  remotePath: string;
}

/**
 * Run a script inside an already-installed Termux (no APK install). Same
 * push → focus → wait → type-`bash` mechanism as the deploy, minus install.
 */
export interface TermuxRunSpec {
  serial: string;
  /** Package id; defaults to "com.termux". */
  packageName?: string;
  /** Shell script body to run (pushed, then bash-invoked). */
  script: string;
  /** Seconds to wait after focusing Termux before typing (refocus/bootstrap). */
  launchWaitSec?: number;
  /** Optional host-downloaded files to push before the script is launched. */
  artifacts?: TermuxArtifactSpec[];
}

/** A saved Termux script — metadata only, for listing. */
export interface TermuxScriptSummary {
  name: string;
  updatedAt: number;
}

// --- device farm scheduler (M7) -------------------------------------------

/** A device registered in the farm pool. Online state is read live from
 * DeviceManager, not stored here — this only records grouping metadata. */
export interface FarmDevice {
  serial: string;
  tags: string[];
  note?: string;
  addedAt: number;
}

export interface FarmDeviceInput {
  serial: string;
  tags: string[];
  note?: string;
}

/** Which execution path a template's body is dispatched through. */
export type FarmTemplateKind = "shell" | "termuxScript" | "batchInstall" | "batchPush";

/** A reusable task body; `{{var}}` placeholders are filled from FarmJob.params. */
export interface FarmTemplate {
  id: string;
  name: string;
  kind: FarmTemplateKind;
  body: string;
  /** batchPush only: remote destination dir. */
  remoteDir?: string;
  createdAt: number;
}

export interface FarmTemplateInput {
  id?: string;
  name: string;
  kind: FarmTemplateKind;
  body: string;
  remoteDir?: string;
}

export type FarmTrigger = { kind: "manual" } | { kind: "interval"; everyMs: number };

/** A scheduled (or manually-run) dispatch of one template to a device-tag group. */
export interface FarmJob {
  id: string;
  name: string;
  templateId: string;
  params: Record<string, string>;
  /** Devices whose tags intersect this list participate; empty = all pool devices. */
  deviceTags: string[];
  trigger: FarmTrigger;
  concurrency: number;
  enabled: boolean;
  createdAt: number;
  lastRunAt?: number;
  nextRunAt?: number;
}

export interface FarmJobInput {
  id?: string;
  name: string;
  templateId: string;
  params: Record<string, string>;
  deviceTags: string[];
  trigger: FarmTrigger;
  concurrency: number;
  enabled: boolean;
}

export type FarmRunStatus = "pending" | "running" | "success" | "partial" | "error";

/** One execution of a FarmJob across its matched devices. */
export interface FarmRun {
  id: string;
  jobId: string;
  jobName: string;
  status: FarmRunStatus;
  startedAt: number;
  finishedAt?: number;
  /** Per-device outcome, same shape/status semantics as batch tasks. */
  tasks: BatchTask[];
  /** Devices matched by tag but not dispatched (offline / unhealthy), with why. */
  skipped: { serial: string; reason: string }[];
}

// --- AI agent: autonomous goal loop (OpenAI-compatible) ------------------

/** Connection fields for one OpenAI-compatible model endpoint. */
export interface AiModelConfig {
  /** OpenAI-compatible base URL, e.g. https://api.deepseek.com/v1. */
  baseUrl: string;
  /** Bearer key. Stored in plaintext under userData — local desktop trust. */
  apiKey: string;
  /** Model id, e.g. deepseek-chat or gpt-4o. */
  model: string;
  /**
   * Whether `model` accepts image input. Text-only models (e.g. DeepSeek's
   * hosted chat API) run the agent entirely off the Portal UI tree instead of
   * a screenshot — see main/services/aiAgent.ts buildChatBody.
   */
  visionCapable: boolean;
}

/** Which pipeline shape the agent uses to turn a screen into a decision. */
export type AiMode =
  /** One model receives the screenshot (if vision-capable) and decides directly. */
  | "single"
  /**
   * Two models: the top-level (vision) endpoint first describes the screen in
   * text, then `decision` (typically a cheaper/stronger text model) picks the
   * action from that description + history + element list. Lets a text-only
   * model like DeepSeek drive a screen with no accessibility tree.
   */
  | "twoStage";

/**
 * Connection settings for the LLM(s) that drive the agent. Any OpenAI-compatible
 * chat endpoint works (official, local, or a relay). Persisted in userData.
 */
export interface AiConfig extends AiModelConfig {
  mode: AiMode;
  /** Safety cap on agent steps per run. Default 20. */
  maxSteps: number;
  /** Second-stage decision model, used only when `mode === "twoStage"`. */
  decision: AiModelConfig;
}

/** Redacted AI config shape safe to expose to ordinary renderer status views. */
export interface AiConfigStatus {
  mode: AiMode;
  baseUrl: string;
  hasApiKey: boolean;
  model: string;
  maxSteps: number;
  visionCapable: boolean;
  decision: { baseUrl: string; hasApiKey: boolean; model: string; visionCapable: boolean };
}

/** Result of a live connection check against an AiConfig's endpoint. */
export interface AiConnectionTestResult {
  ok: boolean;
  message: string;
  /** Model ids available at this endpoint, when the check succeeds. */
  models?: string[];
}

/** Detected 9x10 Xiangqi board grid in the model screenshot coordinate space. */
export interface XiangqiBoardGeometry {
  left: number;
  top: number;
  right: number;
  bottom: number;
  cellWidth: number;
  cellHeight: number;
}

/** One action the model can ask the agent to perform on the device. */
export type AiAction =
  | { type: "tap"; x: number; y: number }
  /** Tap the PortalNode with this index from the step's uiTree (M8.2); resolved to a plain tap before execution. */
  | { type: "tapElement"; index: number }
  /** Tap a Xiangqi board intersection: col 0..8 left-to-right, row 0..9 top-to-bottom. */
  | { type: "xiangqiTap"; col: number; row: number }
  /** Move a Xiangqi piece by tapping source then target board intersections. */
  | { type: "xiangqiMove"; from: { col: number; row: number }; to: { col: number; row: number } }
  | { type: "swipe"; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
  /** Touch-and-hold at a point (context menus, drag handles, delete modes). */
  | { type: "longPress"; x: number; y: number }
  /** Semantic scroll — the client turns it into a safe swipe; "down" reveals content below. */
  | { type: "scroll"; direction: "up" | "down" | "left" | "right" }
  /** Android KeyEvent keycode (e.g. 4=back, 3=home, 66=enter, 67=del). */
  | { type: "key"; keycode: number }
  /** Inject UTF-8 text at the current focus (ASCII via adb input; non-ASCII via clipboard paste). */
  | { type: "text"; text: string }
  | { type: "wait"; ms: number }
  /** Terminal: the goal is reached (or judged unreachable). */
  | { type: "done"; success: boolean; reason: string };

/** The model's decision for one step: a short rationale plus one action. */
export interface AiDecision {
  /** One-sentence reasoning, surfaced in the run log. */
  thought: string;
  action: AiAction;
}

/** A prior step's outcome, fed back to the model as compact text history. */
export interface AiHistoryEntry {
  thought: string;
  action: AiAction;
  /** Compact observation after the action settled, used to help the model avoid blind repeats. */
  outcome?: string;
}

/** Renderer → main request for the next agent decision. */
export interface AiStepRequest {
  /** The user's natural-language objective for the whole run. */
  goal: string;
  /** Coordinate resolution the model should use for this decision. */
  width: number;
  height: number;
  /** Compact log of prior steps, oldest first. */
  history: AiHistoryEntry[];
  /** Current screen as a data URL (image/jpeg or image/png). */
  screenshot: string;
  /**
   * Text description of the current screen already produced by the vision
   * stage of a "twoStage" run — folded into the decision prompt in place of
   * the (omitted) screenshot. Absent in "single" mode.
   */
  screenDescription?: string;
  /** Portal accessibility tree for this step, when available (M8.2); omitted/empty falls back to vision-only prompting. */
  uiTree?: PortalNode[];
  /** Detected Xiangqi grid, when the current screenshot looks like a 9x10 Chinese chess board. */
  xiangqiBoard?: XiangqiBoardGeometry;
  /**
   * Whether the soft keyboard is currently shown (from Portal's phone_state).
   * Lets a text-only model tell "my tap already focused this field" from
   * "it didn't" without guessing — otherwise it tends to re-tap forever
   * instead of moving on to the text action.
   */
  keyboardVisible?: boolean;
}

// --- Resumable downloader -------------------------------------------------

/** Live progress for an in-flight download. */
export interface DownloadProgress {
  id: string;
  received: number;
  /** Total bytes, if the server reported Content-Length. */
  total?: number;
}

/** Terminal result for a download (success or failure/cancel). */
export interface DownloadDone {
  id: string;
  ok: boolean;
  path: string;
  size?: number;
  error?: string;
}

// --- Root module management (Magisk / KernelSU / APatch) -----------------

/** Which root solution is installed (drives module install commands). */
export type RootSolution = "magisk" | "kernelsu" | "apatch" | "none";

/** One installed root module, parsed from its module.prop + state markers. */
export interface RootModule {
  id: string;
  name: string;
  version?: string;
  versionCode?: string;
  author?: string;
  description?: string;
  /** A `disable` marker file is present. */
  disabled: boolean;
  /** Marked for removal on next reboot (`remove` marker present). */
  willRemove: boolean;
  /** Ships a WebUI (webroot/index.html present). */
  hasWebui: boolean;
}

export interface RootModuleList {
  solution: RootSolution;
  /** Root manager version string, when detectable. */
  version?: string;
  modules: RootModule[];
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

// --- Portal accessibility tree (M8) ---------------------------------------

/**
 * Node shape as returned by the Portal app's ContentProvider (real-device
 * verified 2026-07-01, see docs/PORTAL_AGENT_INTEGRATION.md §12): a nested
 * tree with `bounds` as a "left, top, right, bottom" string, not an object.
 * Only used internally while parsing; callers get the flattened PortalNode.
 */
export interface PortalRawNode {
  index: number;
  resourceId: string;
  className: string;
  text: string;
  bounds: string;
  children: PortalRawNode[];
}

export interface PortalRawState {
  a11y_tree: PortalRawNode[];
  phone_state: {
    currentApp: string;
    packageName: string;
    activityName: string;
    keyboardVisible: boolean;
    isEditable: boolean;
    focusedElement: { resourceId: string };
  };
}

/** Flattened, model-facing node: device-pixel bounds, stable index to reference by. */
export interface PortalNode {
  index: number;
  text?: string;
  className?: string;
  resourceId?: string;
  bounds: { left: number; top: number; right: number; bottom: number };
  /** Heuristic (resourceId present, or text distinct from className) — the raw tree has no real clickable flag. */
  clickable: boolean;
}

export interface PortalTree {
  /** Empty when the foreground window has no accessibility semantics (games/WebView/custom canvas UI). */
  nodes: PortalNode[];
  currentApp?: string;
  /** From Portal's phone_state — whether the soft keyboard is currently shown. */
  keyboardVisible?: boolean;
  capturedAt: number;
}

// --- Screen export (M9): deterministic scroll + collect + save-to-file ----
//
// A mechanical alternative to the AI goal loop for "scroll through a feed and
// collect all the text" style tasks: no LLM call, no per-step reasoning to go
// wrong — just read the Portal tree, collect new text, swipe, repeat. Faster,
// free, and more reliable than asking a model to do it action-by-action.

export interface ScreenExportOptions {
  /** Case-insensitive substring filter on collected text; empty/undefined = collect everything non-trivial. */
  keyword?: string;
  /** Hard cap on scroll iterations, regardless of whether new content is still appearing. */
  maxScrolls: number;
  /** Stop early after this many consecutive scrolls that added zero new items (reached the end / stuck). */
  stopAfterNoNewItems: number;
}

export type ScreenExportStopReason = "maxScrolls" | "noNewContent" | "aborted" | "treeUnavailable";

export interface ScreenExportResult {
  items: string[];
  scrolls: number;
  stoppedReason: ScreenExportStopReason;
}

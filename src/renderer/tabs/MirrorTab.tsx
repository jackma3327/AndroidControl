import { useCallback, useEffect, useRef, useState } from "react";

import type {
  AiAction,
  AiConfigStatus,
  MacroSummary,
  PortalTree,
  ScrcpyControl,
  ScrcpyMeta,
  ScreenExportStopReason,
} from "../../shared/types.js";
import { ScrcpyPlayer } from "../scrcpy/player.js";
import { MacroPlayer, Recorder } from "../automation/recorder.js";
import {
  runAiAgent,
  sleep,
  type AiBeforeExecuteResult,
  type AiLogEntry,
  type ScreenshotFrame,
} from "../automation/aiAgent.js";
import { detectXiangqiBoard } from "../automation/xiangqiBoard.js";
import { runScreenExport } from "../automation/screenExport.js";
import { parseScript, scriptToMacro } from "../../shared/script.js";
import { useStickyState } from "../useStickyState.js";
import {
  AiPanel,
  DeviceLogPanel,
  ExportPanel,
  MirrorSettingsPanel,
  type AiPendingConfirm,
  type AiPortalStatus,
  type AiRunRecord,
} from "./mirrorPanels.js";

/** Starter script template sized to the live device, shown when the editor opens. */
function sampleScript(name: string, width: number, height: number): string {
  const cx = Math.round(width / 2);
  return JSON.stringify(
    {
      name,
      version: 1,
      width,
      height,
      steps: [
        { op: "tap", x: cx, y: Math.round(height * 0.5) },
        { op: "sleep", ms: 500 },
        { op: "swipe", x1: cx, y1: Math.round(height * 0.8), x2: cx, y2: Math.round(height * 0.2), durationMs: 300 },
        { op: "back" },
      ],
    },
    null,
    2,
  );
}

/** Render one AI run-log entry as a human-readable line. */
function aiLogText(entry: AiLogEntry): string {
  switch (entry.kind) {
    case "thought":
      return `🧠 ${entry.text}`;
    case "action":
      return `⚙ ${describeAction(entry.action)}`;
    case "info":
      return `· ${entry.text}`;
    case "error":
      return `✕ ${entry.text}`;
    case "done":
      return `${entry.success ? "✓" : "■"} ${entry.text}`;
  }
}

/** Compact, readable description of an action for the log. */
function describeAction(a: AiAction): string {
  switch (a.type) {
    case "tap":
      return `点击 (${a.x}, ${a.y})`;
    case "tapElement":
      return `点击控件 #${a.index}`;
    case "xiangqiTap":
      return `点击象棋格点 (${a.col}, ${a.row})`;
    case "xiangqiMove":
      return `移动象棋 (${a.from.col}, ${a.from.row}) → (${a.to.col}, ${a.to.row})`;
    case "longPress":
      return `长按 (${a.x}, ${a.y})`;
    case "scroll":
      return `滚动${{ up: "向上", down: "向下", left: "向左", right: "向右" }[a.direction]}`;
    case "swipe":
      return `滑动 (${a.x1}, ${a.y1}) → (${a.x2}, ${a.y2})`;
    case "key":
      return `按键 keycode=${a.keycode}`;
    case "text":
      return `输入文本「${a.text}」`;
    case "wait":
      return `等待 ${a.ms}ms`;
    case "done":
      return `完成:${a.reason}`;
  }
}

type Status = "idle" | "starting" | "running" | "error";

// Android KeyEvent keycodes.
const KEYCODE_HOME = 3;
const KEYCODE_APP_SWITCH = 187;
const KEYCODE_POWER = 26;
const KEYCODE_VOLUME_UP = 24;
const KEYCODE_VOLUME_DOWN = 25;
const KEYCODE_VOLUME_MUTE = 164;
const KEYCODE_SYSRQ = 120; // screenshot on stock Android

// scrcpy caps a control message at 256 KiB; leave room for the 14-byte set-clipboard header.
const CLIPBOARD_MAX_BYTES = 262144 - 14;
const DEFAULT_LOG_PACKAGE = "com.yunpeng.tire_rescue_user";
const MAX_LOG_LINES = 2_000;

const EXPORT_STOP_REASON_LABEL: Record<ScreenExportStopReason, string> = {
  maxScrolls: "已达到最大滚动次数",
  noNewContent: "连续多屏没有新内容,判断已经到底",
  aborted: "已手动停止",
  treeUnavailable: "读取不到无障碍树(Portal 未安装/未开无障碍权限,或这页没有可读的控件),无法导出",
};

function aiProviderLabel(config: Pick<AiConfigStatus, "baseUrl">): string {
  const base = config.baseUrl.toLowerCase();
  if (base.includes("deepseek")) return "DeepSeek";
  if (base.includes("openai")) return "OpenAI";
  if (base.includes("siliconflow")) return "硅基流动";
  if (base.includes("localhost") || base.includes("127.0.0.1")) return "本地模型";
  return "自定义接口";
}

function portalStatusFromTree(tree: PortalTree): AiPortalStatus {
  const app = tree.currentApp ? ` · ${tree.currentApp}` : "";
  const keyboard = tree.keyboardVisible === undefined ? "" : ` · 键盘${tree.keyboardVisible ? "开" : "关"}`;
  return { state: tree.nodes.length > 0 ? "ok" : "warn", text: `Portal ${tree.nodes.length} 个控件${app}${keyboard}` };
}

export function MirrorTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<ScrcpyPlayer | null>(null);
  const sessionRef = useRef<string | null>(null);
  const metaRef = useRef<ScrcpyMeta | null>(null);
  const pointerDown = useRef(false);
  const recorderRef = useRef(new Recorder());
  const macroPlayerRef = useRef<MacroPlayer | null>(null);
  const aiAbort = useRef(false);
  const aiRunIdRef = useRef<number | null>(null);
  const aiPendingConfirmRef = useRef<AiPendingConfirm | null>(null);
  const exportAbort = useRef(false);

  const [status, setStatus] = useState<Status>("idle");
  const [meta, setMeta] = useState<ScrcpyMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recCount, setRecCount] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [macros, setMacros] = useState<MacroSummary[]>([]);
  const [picked, setPicked] = useState("");
  const [showScript, setShowScript] = useState(false);
  const [scriptText, setScriptText] = useState("");
  const [showAi, setShowAi] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const logSessionRef = useRef<string | null>(null);
  const [logRunning, setLogRunning] = useState(false);
  const [logPid, setLogPid] = useState<number | null>(null);
  const [logPackage, setLogPackage] = useStickyState("mirror.log.package", DEFAULT_LOG_PACKAGE);
  const [logFilter, setLogFilter] = useState("");
  const [logOnlyHttp, setLogOnlyHttp] = useStickyState("mirror.log.onlyHttp", true);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logError, setLogError] = useState<string | null>(null);
  const [aiGoal, setAiGoal] = useState("");
  const [aiRunning, setAiRunning] = useState(false);
  const [aiLog, setAiLog] = useState<AiLogEntry[]>([]);
  const [aiRuns, setAiRuns] = useState<AiRunRecord[]>([]);
  const [aiPendingConfirm, setAiPendingConfirm] = useState<AiPendingConfirm | null>(null);
  const [aiConfirmEachStep, setAiConfirmEachStep] = useStickyState("mirror.ai.confirmEachStep", false);
  const [aiConfirmPermissionRisk, setAiConfirmPermissionRisk] = useStickyState("mirror.ai.confirmPermissionRisk", true);
  const [aiConfigStatus, setAiConfigStatus] = useState<AiConfigStatus | null>(null);
  const [aiPortalStatus, setAiPortalStatus] = useState<AiPortalStatus>({
    state: "unknown",
    text: "Portal 未检测",
  });

  // 读屏导出(M9): deterministic scroll + collect + save, no LLM call.
  const [showExport, setShowExport] = useState(false);
  const [exportKeyword, setExportKeyword] = useState("");
  const [exportMaxScrolls, setExportMaxScrolls] = useStickyState("mirror.export.maxScrolls", 20);
  const [exportStopAfter, setExportStopAfter] = useStickyState("mirror.export.stopAfter", 2);
  const [exportRunning, setExportRunning] = useState(false);
  const [exportLog, setExportLog] = useState<string[]>([]);
  const [exportPreviewText, setExportPreviewText] = useState("");

  // 投屏设置 — capture/encoding options, persisted across tab switches.
  // These are launch-time scrcpy options, so changing them restarts the stream.
  const [showSettings, setShowSettings] = useState(false);
  const [maxSize, setMaxSize] = useStickyState("mirror.maxSize", 1280);
  const [maxFps, setMaxFps] = useStickyState("mirror.maxFps", 60);
  const [bitrateM, setBitrateM] = useStickyState("mirror.bitrateM", 8);
  const [stayAwake, setStayAwake] = useStickyState("mirror.stayAwake", false);
  const [lockOrientation, setLockOrientation] = useStickyState("mirror.lockOrientation", -1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Transient feedback for Mac→phone clipboard sends.
  const [clipTip, setClipTip] = useState<string | null>(null);

  useEffect(() => {
    if (!clipTip) return;
    const t = setTimeout(() => setClipTip(null), 3000);
    return () => clearTimeout(t);
  }, [clipTip]);

  const refreshMacros = useCallback(() => {
    void window.api.automation.list().then((list) => {
      setMacros(list);
      setPicked((p) => (list.some((m) => m.name === p) ? p : list[0]?.name ?? ""));
    });
  }, []);

  useEffect(() => refreshMacros(), [refreshMacros]);

  const stopLogs = useCallback(() => {
    const id = logSessionRef.current;
    logSessionRef.current = null;
    setLogRunning(false);
    setLogPid(null);
    if (id) void window.api.logcat.stop(id);
  }, []);

  const startLogs = useCallback(async () => {
    stopLogs();
    setLogError(null);
    try {
      const result = await window.api.logcat.start(serial, logPackage.trim());
      logSessionRef.current = result.sessionId;
      setLogPid(result.pid);
      setLogRunning(true);
      setLogLines((items) => [
        ...items,
        `--- 开始采集 ${result.packageName}（PID ${result.pid}）---`,
      ].slice(-MAX_LOG_LINES));
    } catch (e) {
      setLogError(e instanceof Error ? e.message : String(e));
    }
  }, [logPackage, serial, stopLogs]);

  useEffect(() => {
    const offLine = window.api.logcat.onLine((line) => {
      if (line.sessionId !== logSessionRef.current) return;
      setLogLines((items) => [...items, line.text].slice(-MAX_LOG_LINES));
    });
    const offClosed = window.api.logcat.onClosed((info) => {
      if (info.sessionId !== logSessionRef.current) return;
      logSessionRef.current = null;
      setLogRunning(false);
      setLogPid(null);
      setLogLines((items) => [...items, `--- ${info.reason} ---`].slice(-MAX_LOG_LINES));
    });
    return () => {
      offLine();
      offClosed();
    };
  }, []);

  useEffect(() => () => stopLogs(), [serial, stopLogs]);

  const stop = useCallback(() => {
    const id = sessionRef.current;
    if (id) void window.api.scrcpy.stop(id);
    sessionRef.current = null;
    playerRef.current?.close();
    playerRef.current = null;
    macroPlayerRef.current?.stop();
    macroPlayerRef.current = null;
    aiAbort.current = true;
    aiPendingConfirmRef.current?.resolve("stop");
    aiPendingConfirmRef.current = null;
    setAiPendingConfirm(null);
    exportAbort.current = true;
    setStatus("idle");
    setMeta(null);
    setRecording(false);
    setReplaying(false);
  }, []);

  const start = useCallback(async () => {
    if (!ScrcpyPlayer.isSupported()) {
      setError("当前运行环境不支持 WebCodecs 解码。");
      setStatus("error");
      return;
    }
    setStatus("starting");
    setError(null);
    try {
      const m = await window.api.scrcpy.start(serial, {
        maxSize,
        maxFps: maxFps || undefined,
        videoBitRate: Math.round(bitrateM * 1_000_000),
        stayAwake,
        lockOrientation,
      });
      sessionRef.current = m.sessionId;
      metaRef.current = m;
      setMeta(m);
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = m.width;
        canvas.height = m.height;
        playerRef.current = new ScrcpyPlayer(canvas);
      }
      setStatus("running");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, [serial, maxSize, maxFps, bitrateM, stayAwake, lockOrientation]);

  // Route video packets / close events for our session.
  useEffect(() => {
    const offPacket = window.api.scrcpy.onPacket((pkt) => {
      if (pkt.sessionId === sessionRef.current) playerRef.current?.push(pkt);
    });
    const offClosed = window.api.scrcpy.onClosed(({ sessionId, reason }) => {
      if (sessionId === sessionRef.current) {
        setError(reason ? `镜像已结束:${reason}` : null);
        stop();
      }
    });
    return () => {
      offPacket();
      offClosed();
    };
  }, [stop]);

  // Tear down when leaving the tab / switching device.
  useEffect(() => () => stop(), [stop, serial]);

  // Send a control to the device, and tee it into the recorder when recording.
  const emit = useCallback((id: string, msg: ScrcpyControl) => {
    void window.api.scrcpy.control(id, msg);
    if (recorderRef.current && recording) {
      recorderRef.current.capture(msg);
      setRecCount(recorderRef.current.count);
    }
  }, [recording]);

  const sendTouch = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, action: "down" | "up" | "move") => {
      const id = sessionRef.current;
      const m = metaRef.current;
      const canvas = canvasRef.current;
      if (!id || !m || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * m.width;
      const y = ((e.clientY - rect.top) / rect.height) * m.height;
      emit(id, { kind: "touch", action, x, y, width: m.width, height: m.height });
    },
    [emit],
  );

  const sendKey = useCallback(
    (keycode: number) => {
      const id = sessionRef.current;
      if (!id) return;
      emit(id, { kind: "key", action: "down", keycode });
      emit(id, { kind: "key", action: "up", keycode });
    },
    [emit],
  );

  const sendBack = useCallback(() => {
    const id = sessionRef.current;
    if (!id) return;
    emit(id, { kind: "backOrScreenOn", action: "down" });
    emit(id, { kind: "backOrScreenOn", action: "up" });
  }, [emit]);

  // Push the Mac clipboard text to the phone over the scrcpy control socket.
  // paste=true also injects a PASTE key so it lands in the focused input.
  const sendMacClipboard = useCallback(
    async (paste: boolean) => {
      const id = sessionRef.current;
      if (!id) return;
      let text: string;
      try {
        text = await navigator.clipboard.readText();
      } catch (e) {
        setClipTip(`读取 Mac 剪贴板失败:${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      if (!text) {
        setClipTip("Mac 剪贴板为空或不是文本");
        return;
      }
      let truncated = false;
      while (new TextEncoder().encode(text).length > CLIPBOARD_MAX_BYTES) {
        text = text.slice(0, Math.floor(text.length * 0.9));
        truncated = true;
      }
      emit(id, { kind: "setClipboard", text, paste });
      setClipTip((paste ? "已粘贴到手机" : "已同步到手机剪贴板") + (truncated ? "(内容过长,已截断)" : ""));
    },
    [emit],
  );

  // Screen orientation via device settings (accelerometer + forced rotation).
  // 0 = 自动(重力感应); 1 = 锁竖屏; 2 = 锁横屏.
  const setOrientation = useCallback(
    (mode: "auto" | "portrait" | "landscape") => {
      const cmd =
        mode === "auto"
          ? "settings put system accelerometer_rotation 1"
          : `settings put system accelerometer_rotation 0; settings put system user_rotation ${mode === "portrait" ? 0 : 1}`;
      void window.api.shell.exec(serial, cmd);
    },
    [serial],
  );

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const startRecording = useCallback(() => {
    recorderRef.current.start();
    setRecCount(0);
    setRecording(true);
  }, []);

  const stopAndSave = useCallback(async () => {
    setRecording(false);
    const m = metaRef.current;
    if (!m || recorderRef.current.count === 0) return;
    const name = window.prompt("脚本名称", `录制 ${new Date().toLocaleString()}`);
    if (!name) return;
    try {
      await window.api.automation.save(
        recorderRef.current.finish(name, { width: m.width, height: m.height }),
      );
      refreshMacros();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [refreshMacros]);

  const replay = useCallback(async () => {
    const id = sessionRef.current;
    const m = metaRef.current;
    if (!id || !m || !picked) return;
    try {
      const macro = await window.api.automation.load(picked);
      const player = new MacroPlayer();
      macroPlayerRef.current = player;
      setReplaying(true);
      await player.play(macro, [{ sessionId: id, meta: m }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReplaying(false);
      macroPlayerRef.current = null;
    }
  }, [picked]);

  const stopReplay = useCallback(() => {
    macroPlayerRef.current?.stop();
    setReplaying(false);
  }, []);

  const deleteMacro = useCallback(async () => {
    if (!picked) return;
    await window.api.automation.remove(picked);
    refreshMacros();
  }, [picked, refreshMacros]);

  const toggleScript = useCallback(() => {
    setShowScript((open) => {
      const m = metaRef.current;
      if (!open && scriptText === "" && m) setScriptText(sampleScript("脚本", m.width, m.height));
      return !open;
    });
  }, [scriptText]);

  const runScript = useCallback(async () => {
    const id = sessionRef.current;
    const m = metaRef.current;
    if (!id || !m) return;
    try {
      const macro = scriptToMacro(parseScript(scriptText));
      const player = new MacroPlayer();
      macroPlayerRef.current = player;
      setReplaying(true);
      await player.play(macro, [{ sessionId: id, meta: m }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReplaying(false);
      macroPlayerRef.current = null;
    }
  }, [scriptText]);

  const saveScript = useCallback(async () => {
    try {
      await window.api.automation.save(scriptToMacro(parseScript(scriptText)));
      refreshMacros();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [scriptText, refreshMacros]);

  // Toggle native fullscreen on the mirror stage (canvas keeps touch input).
  const toggleFullscreen = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  }, []);

  // Grab the current frame as a downscaled JPEG plus its actual image size; the
  // agent maps model coordinates from this image space back to the live stream.
  const screenshot = useCallback((): ScreenshotFrame | null => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.width === 0) return null;
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.round(canvas.width * scale);
    const h = Math.round(canvas.height * scale);
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const ctx = off.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, w, h);
    const xiangqiBoard = detectXiangqiBoard(ctx.getImageData(0, 0, w, h));
    return { dataUrl: off.toDataURL("image/jpeg", 0.7), width: w, height: h, xiangqiBoard: xiangqiBoard ?? undefined };
  }, []);

  const readPortalTree = useCallback(async (): Promise<PortalTree> => {
    try {
      const tree = await window.api.portal.getTree(serial);
      setAiPortalStatus(portalStatusFromTree(tree));
      return tree;
    } catch {
      setAiPortalStatus({
        state: "bad",
        text: "Portal 不可用",
      });
      return { nodes: [], capturedAt: 0 };
    }
  }, [serial]);

  const refreshAiStatus = useCallback(async () => {
    try {
      const cfg = await window.api.ai.getStatus();
      setAiConfigStatus(cfg);
    } catch {
      setAiConfigStatus(null);
    }
    void readPortalTree();
  }, [readPortalTree]);

  useEffect(() => {
    if (!showAi || status !== "running") return;
    void refreshAiStatus();
  }, [showAi, status, refreshAiStatus]);

  // Perform one AI action on the device, reusing the live control channel.
  const executeAiAction = useCallback(
    async (action: AiAction) => {
      const id = sessionRef.current;
      const m = metaRef.current;
      if (!id || !m) throw new Error("镜像未运行。");
      const touch = (x: number, y: number, a: "down" | "up" | "move") =>
        window.api.scrcpy.control(id, { kind: "touch", action: a, x, y, width: m.width, height: m.height });
      const swipeGesture = async (x1: number, y1: number, x2: number, y2: number, durationMs: number) => {
        const dur = Math.max(100, durationMs);
        const steps = Math.max(2, Math.round(dur / 16));
        await touch(x1, y1, "down");
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          await touch(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t), "move");
          await sleep(dur / steps);
        }
        await touch(x2, y2, "up");
      };
      switch (action.type) {
        case "tap":
          await touch(action.x, action.y, "down");
          await sleep(60);
          await touch(action.x, action.y, "up");
          break;
        case "longPress":
          await touch(action.x, action.y, "down");
          await sleep(650);
          await touch(action.x, action.y, "up");
          break;
        case "tapElement":
          // The agent loop always resolves tapElement to a plain tap before calling execute().
          throw new Error("tapElement 应已在 agent 循环中解析为 tap,不应到达执行层。");
        case "xiangqiTap":
          // The agent loop always resolves xiangqiTap to a plain tap before calling execute().
          throw new Error("xiangqiTap 应已在 agent 循环中解析为 tap,不应到达执行层。");
        case "xiangqiMove":
          // The agent loop always resolves xiangqiMove to source/target taps before calling execute().
          throw new Error("xiangqiMove 应已在 agent 循环中解析为 tap 序列,不应到达执行层。");
        case "swipe":
          await swipeGesture(action.x1, action.y1, action.x2, action.y2, action.durationMs ?? 300);
          break;
        case "scroll": {
          // Semantic scroll: "down" reveals content below (finger swipes up).
          // Mid-screen start/end with generous margins is safe on any layout.
          const cx = Math.round(m.width / 2);
          const cy = Math.round(m.height / 2);
          const dx = Math.round(m.width * 0.3);
          const dy = Math.round(m.height * 0.25);
          const [x1, y1, x2, y2] =
            action.direction === "down"
              ? [cx, cy + dy, cx, cy - dy]
              : action.direction === "up"
                ? [cx, cy - dy, cx, cy + dy]
                : action.direction === "left"
                  ? [cx - dx, cy, cx + dx, cy]
                  : [cx + dx, cy, cx - dx, cy];
          await swipeGesture(x1!, y1!, x2!, y2!, 300);
          break;
        }
        case "key":
          await window.api.scrcpy.control(id, { kind: "key", action: "down", keycode: action.keycode });
          await window.api.scrcpy.control(id, { kind: "key", action: "up", keycode: action.keycode });
          break;
        case "text": {
          if (/^[\x20-\x7e]*$/.test(action.text)) {
            // ASCII path: adb `input text` needs no clipboard round trip.
            const escaped = action.text.replace(/'/g, `'\\''`);
            await window.api.shell.exec(serial, `input text '${escaped}'`);
          } else {
            // CJK etc.: adb input silently drops non-ASCII — set the device
            // clipboard over the scrcpy control socket and paste into the
            // focused field instead.
            await window.api.scrcpy.control(id, { kind: "setClipboard", text: action.text, paste: true });
          }
          break;
        }
        case "wait":
          await sleep(Math.max(0, Math.min(10_000, action.ms)));
          break;
        case "done":
          break;
      }
    },
    [serial],
  );

  const appendAiLog = useCallback((entry: AiLogEntry) => {
    setAiLog((l) => [...l, entry]);
    const runId = aiRunIdRef.current;
    if (runId === null) return;
    setAiRuns((runs) =>
      runs.map((run) => (run.id === runId ? { ...run, entries: [...run.entries, entry] } : run)),
    );
  }, []);

  const resolveAiPendingConfirm = useCallback((result: AiBeforeExecuteResult) => {
    const pending = aiPendingConfirmRef.current;
    if (!pending) return;
    aiPendingConfirmRef.current = null;
    setAiPendingConfirm(null);
    pending.resolve(result);
  }, []);

  const requestAiConfirmation = useCallback(
    (step: number, action: AiAction, riskText: string | null): Promise<AiBeforeExecuteResult> =>
      new Promise((resolve) => {
        aiPendingConfirmRef.current?.resolve("stop");
        const pending: AiPendingConfirm = {
          step,
          actionText: describeAction(action),
          riskText,
          resolve,
        };
        aiPendingConfirmRef.current = pending;
        setAiPendingConfirm(pending);
      }),
    [],
  );

  const stopAi = useCallback(() => {
    aiAbort.current = true;
    resolveAiPendingConfirm("stop");
    setAiRunning(false);
  }, [resolveAiPendingConfirm]);

  const runAi = useCallback(async () => {
    const m = metaRef.current;
    if (!m || !aiGoal.trim()) return;
    const cfg = await window.api.ai.getStatus();
    setAiConfigStatus(cfg);
    const twoStage = cfg.mode === "twoStage";
    if (!cfg.hasApiKey || (twoStage && !cfg.decision.hasApiKey)) {
      setAiLog((l) => [
        ...l,
        {
          kind: "error",
          text: twoStage
            ? "双模型模式下,视觉描述模型和决策模型都需要配置 API Key,请到「设置」填写。"
            : "未配置 AI API Key,请到「设置」填写。",
        },
      ]);
      return;
    }
    aiAbort.current = false;
    setAiRunning(true);
    resolveAiPendingConfirm("stop");
    const runId = Date.now();
    aiRunIdRef.current = runId;
    const provider = aiProviderLabel(cfg);
    const modeText = twoStage
      ? `双模型(视觉描述:${provider}/${cfg.model || "未填写"} → 决策:${aiProviderLabel(cfg.decision)}/${cfg.decision.model || "未填写"})`
      : `${provider} / ${cfg.model || "未填写"} / ${cfg.visionCapable ? "视觉模式" : "文本模式"}`;
    const initialLog: AiLogEntry[] = [
      { kind: "info", text: `开始执行目标:${aiGoal.trim()}` },
      { kind: "info", text: `模型:${modeText}` },
    ];
    setAiLog(initialLog);
    setAiRuns((runs) =>
      [
        {
          id: runId,
          title: `${new Date(runId).toLocaleTimeString()} · ${aiGoal.trim()}`,
          provider,
          model: cfg.model || "未填写",
          entries: initialLog,
        },
        ...runs,
      ].slice(0, 8),
    );
    try {
      await runAiAgent({
        goal: aiGoal.trim(),
        width: m.width,
        height: m.height,
        maxSteps: cfg.maxSteps,
        screenshot,
        execute: executeAiAction,
        beforeExecute: async ({ step, action, risk }) => {
          const riskNeedsConfirm = risk && (risk.level !== "permission" || aiConfirmPermissionRisk);
          if (!riskNeedsConfirm && !aiConfirmEachStep) return "execute";
          const riskText = riskNeedsConfirm ? `高风险提示:${risk.reason}` : null;
          return requestAiConfirmation(step, action, riskText);
        },
        log: appendAiLog,
        isAborted: () => aiAbort.current,
        uiTree: readPortalTree,
        captureScreenshot: twoStage || cfg.visionCapable,
      });
    } finally {
      aiRunIdRef.current = null;
      resolveAiPendingConfirm("stop");
      setAiRunning(false);
    }
  }, [
    aiGoal,
    screenshot,
    executeAiAction,
    aiConfirmEachStep,
    aiConfirmPermissionRisk,
    requestAiConfirmation,
    appendAiLog,
    readPortalTree,
    resolveAiPendingConfirm,
  ]);

  const stopExport = useCallback(() => {
    exportAbort.current = true;
    setExportRunning(false);
  }, []);

  const runExport = useCallback(async () => {
    const m = metaRef.current;
    if (!m) return;
    exportAbort.current = false;
    setExportRunning(true);
    setExportPreviewText("");
    setExportLog([`开始读屏导出${exportKeyword.trim() ? `(关键词:${exportKeyword.trim()})` : ""}…`]);
    try {
      const result = await runScreenExport({
        options: {
          keyword: exportKeyword.trim() || undefined,
          maxScrolls: Math.max(1, Math.min(200, exportMaxScrolls)),
          stopAfterNoNewItems: Math.max(1, Math.min(20, exportStopAfter)),
        },
        uiTree: async () => {
          try {
            return await window.api.portal.getTree(serial);
          } catch {
            return null;
          }
        },
        swipe: async () => {
          const cx = Math.round(m.width / 2);
          await executeAiAction({
            type: "swipe",
            x1: cx,
            y1: Math.round(m.height * 0.75),
            x2: cx,
            y2: Math.round(m.height * 0.25),
            durationMs: 300,
          });
        },
        log: (text) => setExportLog((l) => [...l, text]),
        isAborted: () => exportAbort.current,
      });

      setExportLog((l) => [
        ...l,
        `完成:共 ${result.items.length} 条,滚动 ${result.scrolls} 次。${EXPORT_STOP_REASON_LABEL[result.stoppedReason]}。`,
      ]);

      if (result.items.length > 0) {
        const content = `${result.items.map((t) => `- ${t}`).join("\n")}\n`;
        setExportPreviewText(content);
        const path = await window.api.dialog.saveFile({ title: "导出为", defaultName: "读屏导出.md" });
        if (path) {
          await window.api.export.saveText(path, content);
          setExportLog((l) => [...l, `已保存到:${path}`]);
        } else {
          setExportLog((l) => [...l, "已取消保存。采集内容已显示在下方,可以复制。"]);
        }
      }
    } catch (e) {
      setExportLog((l) => [...l, `✕ ${e instanceof Error ? e.message : String(e)}`]);
    } finally {
      setExportRunning(false);
    }
  }, [exportKeyword, exportMaxScrolls, exportStopAfter, executeAiAction, serial]);

  const copyExportPreview = useCallback(async () => {
    if (!exportPreviewText) return;
    try {
      await navigator.clipboard.writeText(exportPreviewText);
      setExportLog((l) => [...l, "已复制采集内容到剪贴板。"]);
    } catch (e) {
      setExportLog((l) => [...l, `复制失败:${e instanceof Error ? e.message : String(e)}`]);
    }
  }, [exportPreviewText]);

  if (!enabled) {
    return <div className="notice warn">设备不可用,无法镜像。</div>;
  }

  const live = status === "running";

  return (
    <div className="mirror">
      <div className="mirror-toolbar">
        {live ? (
          <button className="btn" onClick={stop}>
            停止镜像
          </button>
        ) : (
          <button className="btn primary" onClick={() => void start()} disabled={status === "starting"}>
            {status === "starting" ? "连接中…" : "开始镜像"}
          </button>
        )}
        <div className="spacer" />
        <button className="btn" onClick={sendBack} disabled={!live}>
          返回
        </button>
        <button className="btn" onClick={() => sendKey(KEYCODE_HOME)} disabled={!live}>
          主屏
        </button>
        <button className="btn" onClick={() => sendKey(KEYCODE_APP_SWITCH)} disabled={!live}>
          多任务
        </button>
        <button className="btn" onClick={toggleFullscreen} disabled={!live} title="全屏显示镜像">
          {isFullscreen ? "⛶ 退出全屏" : "⛶ 全屏"}
        </button>
        <button
          className={`btn ${showSettings ? "primary" : ""}`}
          onClick={() => setShowSettings((v) => !v)}
          title="投屏设置(分辨率/帧率/码率)"
        >
          ⚙ 投屏设置
        </button>
        {meta && (
          <span className="mirror-meta">
            {meta.deviceName} · {meta.width}×{meta.height} · {meta.codec.toUpperCase()}
          </span>
        )}
      </div>

      {showSettings && (
        <MirrorSettingsPanel
          maxSize={maxSize}
          maxFps={maxFps}
          bitrateM={bitrateM}
          lockOrientation={lockOrientation}
          stayAwake={stayAwake}
          live={live}
          onMaxSizeChange={setMaxSize}
          onMaxFpsChange={setMaxFps}
          onBitrateChange={setBitrateM}
          onLockOrientationChange={setLockOrientation}
          onStayAwakeChange={setStayAwake}
          onApplyRestart={() => {
            stop();
            setTimeout(() => void start(), 300);
          }}
        />
      )}

      {live && (
        <div className="mirror-toolbar device-controls">
          <span className="automation-label">设备控制</span>
          <button className="btn" onClick={() => sendKey(KEYCODE_POWER)} title="电源键">
            ⏻ 电源
          </button>
          <button className="btn" onClick={() => sendKey(KEYCODE_SYSRQ)} title="系统截图">
            ⎙ 截图
          </button>
          <div className="ctrl-sep" />
          <button className="btn" onClick={() => sendKey(KEYCODE_VOLUME_UP)}>
            🔊 音量+
          </button>
          <button className="btn" onClick={() => sendKey(KEYCODE_VOLUME_DOWN)}>
            🔉 音量-
          </button>
          <button className="btn" onClick={() => sendKey(KEYCODE_VOLUME_MUTE)}>
            🔇 静音
          </button>
          <div className="ctrl-sep" />
          <button className="btn" onClick={() => setOrientation("portrait")}>
            竖屏
          </button>
          <button className="btn" onClick={() => setOrientation("landscape")}>
            横屏
          </button>
          <button className="btn" onClick={() => setOrientation("auto")}>
            自动旋转
          </button>
          <div className="ctrl-sep" />
          <button
            className="btn"
            onClick={() => void sendMacClipboard(false)}
            title="将 Mac 剪贴板文本同步到手机剪贴板"
          >
            📋 同步剪贴板
          </button>
          <button
            className="btn"
            onClick={() => void sendMacClipboard(true)}
            title="将 Mac 剪贴板文本直接粘贴到手机当前输入框(镜像画面内按 ⌘V)"
          >
            📋 粘贴到手机
          </button>
          {clipTip && <span className="mirror-meta">{clipTip}</span>}
        </div>
      )}

      <div className="mirror-toolbar automation-bar">
        <span className="automation-label">自动化</span>
        {recording ? (
          <button className="btn rec on" onClick={() => void stopAndSave()}>
            ● 停止并保存 ({recCount})
          </button>
        ) : (
          <button className="btn rec" onClick={startRecording} disabled={!live || replaying}>
            ● 录制
          </button>
        )}
        <div className="spacer" />
        <select
          className="macro-select"
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          disabled={macros.length === 0}
        >
          {macros.length === 0 && <option value="">暂无脚本</option>}
          {macros.map((m) => (
            <option key={m.name} value={m.name}>
              {m.name} · {m.eventCount} 步 · {(m.durationMs / 1000).toFixed(1)}s
            </option>
          ))}
        </select>
        {replaying ? (
          <button className="btn" onClick={stopReplay}>
            停止回放
          </button>
        ) : (
          <button className="btn" onClick={() => void replay()} disabled={!live || !picked || recording}>
            回放
          </button>
        )}
        <button className="btn" onClick={() => void deleteMacro()} disabled={!picked || replaying}>
          删除
        </button>
        <button className={`btn ${showScript ? "primary" : ""}`} onClick={toggleScript} disabled={!live}>
          脚本
        </button>
        <button
          className={`btn ${showAi ? "primary" : ""}`}
          onClick={() => {
            setShowExport(false);
            setShowLogs(false);
            setShowAi((v) => !v);
          }}
          disabled={!live}
        >
          🤖 AI
        </button>
        <button
          className={`btn ${showExport ? "primary" : ""}`}
          onClick={() => {
            setShowAi(false);
            setShowLogs(false);
            setShowExport((v) => !v);
          }}
          disabled={!live}
          title="滚动读屏,收集文字后导出为文件(不经过大模型)"
        >
          📄 读屏导出
        </button>
        <button
          className={`btn ${showLogs ? "primary" : ""}`}
          onClick={() => {
            setShowAi(false);
            setShowExport(false);
            setShowLogs((v) => !v);
          }}
          title="实时查看当前应用进程的请求、响应与异常日志"
        >
          🧾 应用日志
        </button>
      </div>

      {showScript && (
        <div className="script-editor">
          <div className="script-editor-head">
            <span className="automation-label">声明式脚本(tap / swipe / key / back / sleep)</span>
            <div className="spacer" />
            <button className="btn" onClick={() => void saveScript()} disabled={replaying}>
              编译保存为宏
            </button>
            <button className="btn primary" onClick={() => void runScript()} disabled={!live || replaying}>
              运行
            </button>
          </div>
          <textarea
            className="script-text"
            spellCheck={false}
            value={scriptText}
            onChange={(e) => setScriptText(e.target.value)}
          />
        </div>
      )}

      {error && <div className="notice error">{error}</div>}

      {status === "idle" && !error && (
        <div className="mirror-hint">
          点击「开始镜像」实时显示并操控屏幕。需配置 <code>SCRCPY_SERVER_JAR</code>
          (scrcpy-server 文件)与 <code>SCRCPY_SERVER_VERSION</code>。
        </div>
      )}

      <div className="mirror-body">
        <div
          className="mirror-stage"
          ref={stageRef}
          style={{ aspectRatio: meta ? `${meta.width} / ${meta.height}` : "9 / 16" }}
        >
          <canvas
            ref={canvasRef}
            className="mirror-canvas"
            style={{ display: live ? "block" : "none", outline: "none" }}
            tabIndex={0}
            onKeyDown={(e) => {
              // ⌘V / Ctrl+V pastes the Mac clipboard into the phone's focused input.
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") {
                e.preventDefault();
                void sendMacClipboard(true);
              }
            }}
            onPointerDown={(e) => {
              e.currentTarget.focus();
              e.currentTarget.setPointerCapture(e.pointerId);
              pointerDown.current = true;
              sendTouch(e, "down");
            }}
            onPointerMove={(e) => {
              if (pointerDown.current) sendTouch(e, "move");
            }}
            onPointerUp={(e) => {
              pointerDown.current = false;
              sendTouch(e, "up");
            }}
            onPointerCancel={(e) => {
              pointerDown.current = false;
              sendTouch(e, "up");
            }}
          />
        </div>

        {showAi && (
          <AiPanel
            live={live}
            aiGoal={aiGoal}
            aiRunning={aiRunning}
            aiLog={aiLog}
            aiRuns={aiRuns}
            activeRunId={aiRunIdRef.current}
            aiConfigStatus={aiConfigStatus}
            aiPortalStatus={aiPortalStatus}
            aiConfirmEachStep={aiConfirmEachStep}
            aiConfirmPermissionRisk={aiConfirmPermissionRisk}
            aiPendingConfirm={aiPendingConfirm}
            onGoalChange={setAiGoal}
            onRun={runAi}
            onStop={stopAi}
            onSelectRun={(id) => {
              const run = aiRuns.find((r) => r.id === id);
              if (!run) return;
              aiRunIdRef.current = id;
              setAiLog(run.entries);
            }}
            onConfirmEachStepChange={setAiConfirmEachStep}
            onConfirmPermissionRiskChange={setAiConfirmPermissionRisk}
            onResolveConfirm={resolveAiPendingConfirm}
            providerLabel={aiProviderLabel}
            formatLogEntry={aiLogText}
          />
        )}

        {showExport && (
          <ExportPanel
            live={live}
            exportKeyword={exportKeyword}
            exportMaxScrolls={exportMaxScrolls}
            exportStopAfter={exportStopAfter}
            exportRunning={exportRunning}
            exportLog={exportLog}
            exportPreviewText={exportPreviewText}
            onKeywordChange={setExportKeyword}
            onMaxScrollsChange={setExportMaxScrolls}
            onStopAfterChange={setExportStopAfter}
            onRun={runExport}
            onStop={stopExport}
            onCopyPreview={copyExportPreview}
          />
        )}

        {showLogs && (
          <DeviceLogPanel
            running={logRunning}
            pid={logPid}
            packageName={logPackage}
            filter={logFilter}
            onlyHttp={logOnlyHttp}
            lines={logLines}
            error={logError}
            onPackageNameChange={setLogPackage}
            onFilterChange={setLogFilter}
            onOnlyHttpChange={setLogOnlyHttp}
            onStart={startLogs}
            onStop={stopLogs}
            onClear={() => setLogLines([])}
          />
        )}
      </div>
    </div>
  );
}

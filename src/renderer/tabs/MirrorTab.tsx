import { useCallback, useEffect, useRef, useState } from "react";

import type { AiAction, MacroSummary, ScrcpyControl, ScrcpyMeta, ScreenExportStopReason } from "../../shared/types.js";
import { ScrcpyPlayer } from "../scrcpy/player.js";
import { MacroPlayer, Recorder } from "../automation/recorder.js";
import { runAiAgent, sleep, type AiLogEntry } from "../automation/aiAgent.js";
import { runScreenExport } from "../automation/screenExport.js";
import { parseScript, scriptToMacro } from "../../shared/script.js";
import { useStickyState } from "../useStickyState.js";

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

/** Initial-rotation / orientation-lock options for the capture. */
const ORIENTATION_OPTIONS: { value: number; label: string }[] = [
  { value: -1, label: "自动(不锁定)" },
  { value: 0, label: "锁定 0°" },
  { value: 1, label: "锁定 90°" },
  { value: 2, label: "锁定 180°" },
  { value: 3, label: "锁定 270°" },
];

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
  const [aiGoal, setAiGoal] = useState("");
  const [aiRunning, setAiRunning] = useState(false);
  const [aiLog, setAiLog] = useState<AiLogEntry[]>([]);

  // 读屏导出(M9): deterministic scroll + collect + save, no LLM call.
  const [showExport, setShowExport] = useState(false);
  const [exportKeyword, setExportKeyword] = useState("");
  const [exportMaxScrolls, setExportMaxScrolls] = useStickyState("mirror.export.maxScrolls", 20);
  const [exportStopAfter, setExportStopAfter] = useStickyState("mirror.export.stopAfter", 2);
  const [exportRunning, setExportRunning] = useState(false);
  const [exportLog, setExportLog] = useState<string[]>([]);

  // 投屏设置 — capture/encoding options, persisted across tab switches.
  // These are launch-time scrcpy options, so changing them restarts the stream.
  const [showSettings, setShowSettings] = useState(false);
  const [maxSize, setMaxSize] = useStickyState("mirror.maxSize", 1280);
  const [maxFps, setMaxFps] = useStickyState("mirror.maxFps", 60);
  const [bitrateM, setBitrateM] = useStickyState("mirror.bitrateM", 8);
  const [stayAwake, setStayAwake] = useStickyState("mirror.stayAwake", false);
  const [lockOrientation, setLockOrientation] = useStickyState("mirror.lockOrientation", -1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const refreshMacros = useCallback(() => {
    void window.api.automation.list().then((list) => {
      setMacros(list);
      setPicked((p) => (list.some((m) => m.name === p) ? p : list[0]?.name ?? ""));
    });
  }, []);

  useEffect(() => refreshMacros(), [refreshMacros]);

  const stop = useCallback(() => {
    const id = sessionRef.current;
    if (id) void window.api.scrcpy.stop(id);
    sessionRef.current = null;
    playerRef.current?.close();
    playerRef.current = null;
    macroPlayerRef.current?.stop();
    macroPlayerRef.current = null;
    aiAbort.current = true;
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

  // Grab the current frame as a downscaled JPEG data URL for the vision model.
  const screenshot = useCallback((): string | null => {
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
    return off.toDataURL("image/jpeg", 0.7);
  }, []);

  // Perform one AI action on the device, reusing the live control channel.
  const executeAiAction = useCallback(
    async (action: AiAction) => {
      const id = sessionRef.current;
      const m = metaRef.current;
      if (!id || !m) throw new Error("镜像未运行。");
      const touch = (x: number, y: number, a: "down" | "up" | "move") =>
        window.api.scrcpy.control(id, { kind: "touch", action: a, x, y, width: m.width, height: m.height });
      switch (action.type) {
        case "tap":
          await touch(action.x, action.y, "down");
          await sleep(60);
          await touch(action.x, action.y, "up");
          break;
        case "tapElement":
          // The agent loop always resolves tapElement to a plain tap before calling execute().
          throw new Error("tapElement 应已在 agent 循环中解析为 tap,不应到达执行层。");
        case "swipe": {
          const dur = Math.max(100, action.durationMs ?? 300);
          const steps = Math.max(2, Math.round(dur / 16));
          await touch(action.x1, action.y1, "down");
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            await touch(
              Math.round(action.x1 + (action.x2 - action.x1) * t),
              Math.round(action.y1 + (action.y2 - action.y1) * t),
              "move",
            );
            await sleep(dur / steps);
          }
          await touch(action.x2, action.y2, "up");
          break;
        }
        case "key":
          await window.api.scrcpy.control(id, { kind: "key", action: "down", keycode: action.keycode });
          await window.api.scrcpy.control(id, { kind: "key", action: "up", keycode: action.keycode });
          break;
        case "text": {
          // scrcpy has no text-inject control; route through adb `input text`.
          const escaped = action.text.replace(/'/g, `'\\''`);
          await window.api.shell.exec(serial, `input text '${escaped}'`);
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

  const stopAi = useCallback(() => {
    aiAbort.current = true;
    setAiRunning(false);
  }, []);

  const runAi = useCallback(async () => {
    const m = metaRef.current;
    if (!m || !aiGoal.trim()) return;
    const cfg = await window.api.ai.getConfig();
    if (!cfg.apiKey) {
      setAiLog((l) => [...l, { kind: "error", text: "未配置 AI API Key,请到「设置」填写。" }]);
      return;
    }
    aiAbort.current = false;
    setAiRunning(true);
    setAiLog([{ kind: "info", text: `开始执行目标:${aiGoal.trim()}` }]);
    try {
      await runAiAgent({
        goal: aiGoal.trim(),
        width: m.width,
        height: m.height,
        maxSteps: cfg.maxSteps,
        screenshot,
        execute: executeAiAction,
        log: (entry) => setAiLog((l) => [...l, entry]),
        isAborted: () => aiAbort.current,
        uiTree: async () => {
          try {
            return await window.api.portal.getTree(serial);
          } catch {
            return { nodes: [], capturedAt: 0 }; // Portal not installed/enabled — loop falls back to vision-only.
          }
        },
        visionCapable: cfg.visionCapable,
      });
    } finally {
      setAiRunning(false);
    }
  }, [aiGoal, screenshot, executeAiAction, serial]);

  const stopExport = useCallback(() => {
    exportAbort.current = true;
    setExportRunning(false);
  }, []);

  const EXPORT_STOP_REASON_LABEL: Record<ScreenExportStopReason, string> = {
    maxScrolls: "已达到最大滚动次数",
    noNewContent: "连续多屏没有新内容,判断已经到底",
    aborted: "已手动停止",
    treeUnavailable: "读取不到无障碍树(Portal 未安装/未开无障碍权限,或这页没有可读的控件),无法导出",
  };

  const runExport = useCallback(async () => {
    const m = metaRef.current;
    if (!m) return;
    exportAbort.current = false;
    setExportRunning(true);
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
        const path = await window.api.dialog.saveFile({ title: "导出为", defaultName: "读屏导出.md" });
        if (path) {
          const content = `${result.items.map((t) => `- ${t}`).join("\n")}\n`;
          await window.api.export.saveText(path, content);
          setExportLog((l) => [...l, `已保存到:${path}`]);
        } else {
          setExportLog((l) => [...l, "已取消保存(上面的内容还在,可以手动复制)。"]);
        }
      }
    } catch (e) {
      setExportLog((l) => [...l, `✕ ${e instanceof Error ? e.message : String(e)}`]);
    } finally {
      setExportRunning(false);
    }
  }, [exportKeyword, exportMaxScrolls, exportStopAfter, executeAiAction, serial]);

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
        <div className="mirror-settings">
          <SliderRow
            label="分辨率"
            min={0}
            max={2560}
            step={80}
            value={maxSize}
            onChange={setMaxSize}
            fmt={(v) => (v === 0 ? "原始" : `${v}px`)}
            hint="0 为原始分辨率,降低可减少延迟"
          />
          <SliderRow
            label="帧率"
            min={0}
            max={120}
            step={5}
            value={maxFps}
            onChange={setMaxFps}
            fmt={(v) => (v === 0 ? "不限" : `${v} fps`)}
            hint="0 为不限制,降低可减少 CPU 占用"
          />
          <SliderRow
            label="视频码率"
            min={1}
            max={20}
            step={1}
            value={bitrateM}
            onChange={setBitrateM}
            fmt={(v) => `${v} Mbps`}
            hint="越高画面越清晰,但延迟越大"
          />
          <div className="settings-row">
            <span className="settings-label">初始旋转</span>
            <select
              className="macro-select"
              value={lockOrientation}
              onChange={(e) => setLockOrientation(Number(e.target.value))}
            >
              {ORIENTATION_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <label className="settings-check">
              <input
                type="checkbox"
                checked={stayAwake}
                onChange={(e) => setStayAwake(e.target.checked)}
              />
              保持唤醒
            </label>
            <div className="spacer" />
            <span className="muted small">改动在下次「开始镜像」生效</span>
            {live && (
              <button
                className="btn primary"
                onClick={() => {
                  stop();
                  setTimeout(() => void start(), 300);
                }}
              >
                应用并重启
              </button>
            )}
          </div>
        </div>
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
            setShowExport((v) => !v);
          }}
          disabled={!live}
          title="滚动读屏,收集文字后导出为文件(不经过大模型)"
        >
          📄 读屏导出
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
            style={{ display: live ? "block" : "none" }}
            onPointerDown={(e) => {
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
          <div className="mirror-side">
            <div className="ai-input-row">
              <input
                className="ai-goal"
                placeholder="描述目标,如:打开设置并关闭蓝牙"
                value={aiGoal}
                spellCheck={false}
                onChange={(e) => setAiGoal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !aiRunning && live && aiGoal.trim()) void runAi();
                }}
                disabled={aiRunning}
              />
              {aiRunning ? (
                <button className="btn rec on" onClick={stopAi}>
                  ■ 停止
                </button>
              ) : (
                <button className="btn primary" onClick={() => void runAi()} disabled={!live || !aiGoal.trim()}>
                  ▶ 执行
                </button>
              )}
            </div>
            <div className="ai-log">
              {aiLog.length === 0 ? (
                <div className="muted small">还没有执行记录。填写目标后点「▶ 执行」。</div>
              ) : (
                aiLog.map((entry, i) => (
                  <div key={i} className={`ai-log-line ${entry.kind}`}>
                    {aiLogText(entry)}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {showExport && (
          <div className="mirror-side">
            <div className="export-input-row">
              <input
                className="ai-goal"
                placeholder="关键词过滤(可选,留空收集全部文字)"
                value={exportKeyword}
                spellCheck={false}
                onChange={(e) => setExportKeyword(e.target.value)}
                disabled={exportRunning}
              />
              <label className="termux-wait">
                最多滚动
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={exportMaxScrolls}
                  onChange={(e) => setExportMaxScrolls(Number(e.target.value) || 1)}
                  disabled={exportRunning}
                />
                屏
              </label>
              <label className="termux-wait">
                连续
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={exportStopAfter}
                  onChange={(e) => setExportStopAfter(Number(e.target.value) || 1)}
                  disabled={exportRunning}
                />
                屏无新内容则停
              </label>
              {exportRunning ? (
                <button className="btn rec on" onClick={stopExport}>
                  ■ 停止
                </button>
              ) : (
                <button className="btn primary" onClick={() => void runExport()} disabled={!live}>
                  ▶ 开始
                </button>
              )}
            </div>
            <div className="ai-log">
              {exportLog.length === 0 ? (
                <div className="muted small">
                  还没有开始。会持续向下滚动、收集屏幕上的文字(不经过大模型),完成后弹出保存对话框导出为文件。
                </div>
              ) : (
                exportLog.map((line, i) => (
                  <div key={i} className="ai-log-line info">
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** A labelled range slider with a formatted current-value readout. */
function SliderRow({
  label,
  min,
  max,
  step,
  value,
  onChange,
  fmt,
  hint,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  fmt: (v: number) => string;
  hint?: string;
}) {
  return (
    <div className="settings-row">
      <span className="settings-label">{label}</span>
      <input
        className="settings-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="settings-value">{fmt(value)}</span>
      {hint && <span className="muted small settings-hint">{hint}</span>}
    </div>
  );
}

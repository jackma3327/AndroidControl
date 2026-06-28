import { useCallback, useEffect, useRef, useState } from "react";

import type { MacroSummary, ScrcpyControl, ScrcpyMeta } from "../../shared/types.js";
import { ScrcpyPlayer } from "../scrcpy/player.js";
import { MacroPlayer, Recorder } from "../automation/recorder.js";
import { parseScript, scriptToMacro } from "../../shared/script.js";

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

type Status = "idle" | "starting" | "running" | "error";

// Android KeyEvent keycodes.
const KEYCODE_HOME = 3;
const KEYCODE_APP_SWITCH = 187;

export function MirrorTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<ScrcpyPlayer | null>(null);
  const sessionRef = useRef<string | null>(null);
  const metaRef = useRef<ScrcpyMeta | null>(null);
  const pointerDown = useRef(false);
  const recorderRef = useRef(new Recorder());
  const macroPlayerRef = useRef<MacroPlayer | null>(null);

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
      const m = await window.api.scrcpy.start(serial, { maxSize: 1280, maxFps: 60 });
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
  }, [serial]);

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
        {meta && (
          <span className="mirror-meta">
            {meta.deviceName} · {meta.width}×{meta.height} · {meta.codec.toUpperCase()}
          </span>
        )}
      </div>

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

      <div className="mirror-stage">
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
    </div>
  );
}

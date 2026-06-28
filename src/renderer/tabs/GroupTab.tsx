/**
 * Group-control grid (M3): mirror several devices at once, designate one as the
 * master, and broadcast the master's input — remapped per follower resolution —
 * to every live session. Builds on ScrcpyManager's per-session model; each grid
 * cell owns a canvas + WebCodecs player routed by sessionId.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { DeviceSummary, MacroSummary, ScrcpyControl, ScrcpyMeta } from "../../shared/types.js";
import { ScrcpyPlayer } from "../scrcpy/player.js";
import { remapControl } from "../scrcpy/coords.js";
import { runPool } from "../scrcpy/pool.js";
import { MacroPlayer, type ReplayTarget } from "../automation/recorder.js";
import { BatchTasksPanel } from "./BatchTasksPanel.js";

// Cap concurrent session starts so a wall of devices doesn't stall the USB bus.
const START_CONCURRENCY = 3;

// Android KeyEvent keycodes.
const KEYCODE_HOME = 3;
const KEYCODE_APP_SWITCH = 187;

type CellStatus = "starting" | "running" | "error";

interface Cell {
  serial: string;
  status: CellStatus;
  meta?: ScrcpyMeta;
  error?: string;
}

export function GroupTab({ devices }: { devices: DeviceSummary[] }) {
  const usable = devices.filter((d) => d.state === "device");

  const [mode, setMode] = useState<"idle" | "live">("idle");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cells, setCells] = useState<Record<string, Cell>>({});
  const [master, setMaster] = useState<string | null>(null);
  const [macros, setMacros] = useState<MacroSummary[]>([]);
  const [picked, setPicked] = useState("");
  const [replaying, setReplaying] = useState(false);
  const macroPlayer = useRef<MacroPlayer | null>(null);

  // Imperative state read from pointer handlers / packet routing.
  const running = useRef<Map<string, { sessionId: string; meta: ScrcpyMeta }>>(new Map());
  const players = useRef<Map<string, ScrcpyPlayer>>(new Map()); // by sessionId
  const canvases = useRef<Map<string, HTMLCanvasElement>>(new Map()); // by serial
  const masterRef = useRef<string | null>(null);
  const pointerDown = useRef(false);

  masterRef.current = master;

  const teardown = useCallback(() => {
    for (const { sessionId } of running.current.values()) void window.api.scrcpy.stop(sessionId);
    for (const p of players.current.values()) p.close();
    players.current.clear();
    running.current.clear();
    macroPlayer.current?.stop();
    macroPlayer.current = null;
    setCells({});
    setMaster(null);
    setReplaying(false);
    setMode("idle");
  }, []);

  // Load the saved-macro library for group replay.
  useEffect(() => {
    void window.api.automation.list().then((list) => {
      setMacros(list);
      setPicked((p) => (list.some((m) => m.name === p) ? p : list[0]?.name ?? ""));
    });
  }, []);

  // Route video packets to the matching session's player; drop closed sessions.
  useEffect(() => {
    const offPacket = window.api.scrcpy.onPacket((pkt) => {
      players.current.get(pkt.sessionId)?.push(pkt);
    });
    const offClosed = window.api.scrcpy.onClosed(({ sessionId, reason }) => {
      let serial: string | undefined;
      for (const [s, v] of running.current) if (v.sessionId === sessionId) serial = s;
      if (!serial) return;
      running.current.delete(serial);
      players.current.get(sessionId)?.close();
      players.current.delete(sessionId);
      setCells((prev) => ({
        ...prev,
        [serial!]: { serial: serial!, status: "error", error: reason || "会话已结束" },
      }));
      setMaster((m) => (m === serial ? nextMaster(running.current, serial) : m));
    });
    return () => {
      offPacket();
      offClosed();
    };
  }, []);

  // Tear everything down when the tab unmounts.
  useEffect(() => () => teardown(), [teardown]);

  // Attach a player once a cell is running and its canvas has mounted.
  useEffect(() => {
    for (const cell of Object.values(cells)) {
      if (cell.status !== "running" || !cell.meta) continue;
      const live = running.current.get(cell.serial);
      const canvas = canvases.current.get(cell.serial);
      if (!live || !canvas || players.current.has(live.sessionId)) continue;
      canvas.width = cell.meta.width;
      canvas.height = cell.meta.height;
      players.current.set(live.sessionId, new ScrcpyPlayer(canvas));
    }
  }, [cells]);

  const startGroup = useCallback(async () => {
    const targets = [...selected];
    if (targets.length === 0) return;
    setMode("live");
    setCells(Object.fromEntries(targets.map((s) => [s, { serial: s, status: "starting" } as Cell])));

    await runPool(targets, START_CONCURRENCY, async (serial) => {
      try {
        const meta = await window.api.scrcpy.start(serial, { maxSize: 720, maxFps: 30 });
        running.current.set(serial, { sessionId: meta.sessionId, meta });
        setCells((prev) => ({ ...prev, [serial]: { serial, status: "running", meta } }));
        setMaster((m) => m ?? serial);
      } catch (e) {
        setCells((prev) => ({
          ...prev,
          [serial]: { serial, status: "error", error: e instanceof Error ? e.message : String(e) },
        }));
      }
    });
  }, [selected]);

  // Fan a master-authored control out to every live device, remapped per size.
  const broadcast = useCallback((msg: ScrcpyControl) => {
    for (const { sessionId, meta } of running.current.values()) {
      void window.api.scrcpy.control(sessionId, remapControl(msg, meta));
    }
  }, []);

  // Replay a saved macro across every live device, remapped per resolution.
  const replay = useCallback(async () => {
    if (!picked) return;
    const targets: ReplayTarget[] = [...running.current.values()].map((v) => ({
      sessionId: v.sessionId,
      meta: v.meta,
    }));
    if (targets.length === 0) return;
    try {
      const macro = await window.api.automation.load(picked);
      const player = new MacroPlayer();
      macroPlayer.current = player;
      setReplaying(true);
      await player.play(macro, targets);
    } finally {
      setReplaying(false);
      macroPlayer.current = null;
    }
  }, [picked]);

  const stopReplay = useCallback(() => {
    macroPlayer.current?.stop();
    setReplaying(false);
  }, []);

  const sendTouch = useCallback(
    (serial: string, e: React.PointerEvent<HTMLCanvasElement>, action: "down" | "up" | "move") => {
      if (serial !== masterRef.current) return;
      const live = running.current.get(serial);
      const canvas = canvases.current.get(serial);
      if (!live || !canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * live.meta.width;
      const y = ((e.clientY - rect.top) / rect.height) * live.meta.height;
      broadcast({ kind: "touch", action, x, y, width: live.meta.width, height: live.meta.height });
    },
    [broadcast],
  );

  const sendKey = useCallback(
    (keycode: number) => {
      broadcast({ kind: "key", action: "down", keycode });
      broadcast({ kind: "key", action: "up", keycode });
    },
    [broadcast],
  );

  const sendBack = useCallback(() => {
    broadcast({ kind: "backOrScreenOn", action: "down" });
    broadcast({ kind: "backOrScreenOn", action: "up" });
  }, [broadcast]);

  if (mode === "idle") {
    return (
      <div className="group-idle">
        <GroupPicker
          usable={usable}
          selected={selected}
          onToggle={(serial) =>
            setSelected((prev) => {
              const next = new Set(prev);
              next.has(serial) ? next.delete(serial) : next.add(serial);
              return next;
            })
          }
          onSelectAll={() => setSelected(new Set(usable.map((d) => d.serial)))}
          onClear={() => setSelected(new Set())}
          onStart={() => void startGroup()}
        />
        <BatchTasksPanel serials={[...selected]} devices={devices} />
      </div>
    );
  }

  const liveCount = Object.values(cells).filter((c) => c.status === "running").length;

  return (
    <div className="group">
      <div className="group-toolbar">
        <button className="btn" onClick={teardown}>
          停止群控
        </button>
        <div className="spacer" />
        <span className="group-stat">
          在线 {liveCount}/{Object.keys(cells).length} · 主控 {master ? labelOf(devices, master) : "—"}
        </span>
        <button className="btn" onClick={sendBack} disabled={!master}>
          返回
        </button>
        <button className="btn" onClick={() => sendKey(KEYCODE_HOME)} disabled={!master}>
          主屏
        </button>
        <button className="btn" onClick={() => sendKey(KEYCODE_APP_SWITCH)} disabled={!master}>
          多任务
        </button>
        <select
          className="macro-select"
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          disabled={macros.length === 0 || replaying}
        >
          {macros.length === 0 && <option value="">暂无脚本</option>}
          {macros.map((m) => (
            <option key={m.name} value={m.name}>
              {m.name} · {m.eventCount} 步
            </option>
          ))}
        </select>
        {replaying ? (
          <button className="btn" onClick={stopReplay}>
            停止回放
          </button>
        ) : (
          <button className="btn" onClick={() => void replay()} disabled={!picked || liveCount === 0}>
            群体回放
          </button>
        )}
      </div>

      <div className="group-hint">
        在<strong>主控</strong>设备上操作,动作会按各机分辨率换算后广播到所有设备。点击标题栏的「主控」可切换主控机。
      </div>

      <div className="group-grid">
        {Object.values(cells).map((cell) => (
          <GroupCell
            key={cell.serial}
            cell={cell}
            label={labelOf(devices, cell.serial)}
            isMaster={cell.serial === master}
            onSetMaster={() => setMaster(cell.serial)}
            registerCanvas={(el) => {
              if (el) canvases.current.set(cell.serial, el);
              else canvases.current.delete(cell.serial);
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              pointerDown.current = true;
              sendTouch(cell.serial, e, "down");
            }}
            onPointerMove={(e) => {
              if (pointerDown.current) sendTouch(cell.serial, e, "move");
            }}
            onPointerUp={(e) => {
              pointerDown.current = false;
              sendTouch(cell.serial, e, "up");
            }}
          />
        ))}
      </div>
    </div>
  );
}

function GroupPicker({
  usable,
  selected,
  onToggle,
  onSelectAll,
  onClear,
  onStart,
}: {
  usable: DeviceSummary[];
  selected: Set<string>;
  onToggle: (serial: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
  onStart: () => void;
}) {
  if (usable.length === 0) {
    return <div className="notice warn">没有可用设备。请连接并授权至少一台设备后再开始群控。</div>;
  }
  return (
    <div className="group-picker">
      <div className="group-picker-head">
        <h2>选择参与群控的设备</h2>
        <div className="spacer" />
        <button className="btn" onClick={onSelectAll}>
          全选
        </button>
        <button className="btn" onClick={onClear} disabled={selected.size === 0}>
          清空
        </button>
        <button className="btn primary" onClick={onStart} disabled={selected.size === 0}>
          开始群控 ({selected.size})
        </button>
      </div>
      <ul className="group-picker-list">
        {usable.map((d) => (
          <li key={d.serial} className={selected.has(d.serial) ? "sel" : ""} onClick={() => onToggle(d.serial)}>
            <input type="checkbox" readOnly checked={selected.has(d.serial)} />
            <span className="group-picker-name">{d.model || d.serial}</span>
            <span className="conn">{d.connection.toUpperCase()}</span>
            <code className="small muted">{d.serial}</code>
          </li>
        ))}
      </ul>
      <div className="group-hint small">
        群控需要为每台设备建立镜像会话,请确认已配置 <code>SCRCPY_SERVER_JAR</code> 与{" "}
        <code>SCRCPY_SERVER_VERSION</code>。
      </div>
    </div>
  );
}

function GroupCell({
  cell,
  label,
  isMaster,
  onSetMaster,
  registerCanvas,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: {
  cell: Cell;
  label: string;
  isMaster: boolean;
  onSetMaster: () => void;
  registerCanvas: (el: HTMLCanvasElement | null) => void;
  onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLCanvasElement>) => void;
}) {
  return (
    <div className={`group-cell ${isMaster ? "master" : ""}`}>
      <div className="group-cell-head">
        <span className="group-cell-name">{label}</span>
        <div className="spacer" />
        {cell.status === "running" && (
          <button className={`chip ${isMaster ? "on" : ""}`} onClick={onSetMaster}>
            {isMaster ? "主控" : "设为主控"}
          </button>
        )}
        <span className={`state state-${cell.status === "running" ? "device" : "offline"}`}>
          {cell.status === "starting" ? "连接中" : cell.status === "running" ? "在线" : "异常"}
        </span>
      </div>
      <div className="group-cell-stage">
        {cell.status === "error" ? (
          <div className="group-cell-error">{cell.error}</div>
        ) : (
          <canvas
            ref={registerCanvas}
            className="group-canvas"
            style={{ visibility: cell.status === "running" ? "visible" : "hidden", cursor: isMaster ? "crosshair" : "default" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        )}
        {cell.status === "starting" && <div className="group-cell-spinner">连接中…</div>}
      </div>
    </div>
  );
}

/** Pick a replacement master after one drops, excluding the departed serial. */
function nextMaster(
  live: Map<string, { sessionId: string; meta: ScrcpyMeta }>,
  exclude: string,
): string | null {
  for (const serial of live.keys()) if (serial !== exclude) return serial;
  return null;
}

function labelOf(devices: DeviceSummary[], serial: string): string {
  return devices.find((d) => d.serial === serial)?.model || serial;
}

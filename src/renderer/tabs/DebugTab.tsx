import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * 设备调试 — quick display tweaks (resolution / density / font scale) plus a
 * read/write getprop editor. All of it rides on `adb shell`, so no new IPC:
 * the same primitive the ADB Shell panel uses. setprop and many display
 * overrides are non-persistent and may need root; the UI says so.
 */

const SEP = "===DEBUG_SECTION===";
const QUERY = ["wm size", "wm density", "settings get system font_scale", "getprop"].join(
  `; echo ${SEP}; `,
);

const FONT_SCALES = ["0.85", "1.0", "1.15", "1.30", "1.50"];

/** Property names are shell argv — keep them to safe characters (no injection). */
const PROP_KEY_RE = /^[A-Za-z0-9._-]+$/;

/** Wrap an arbitrary value in single quotes, escaping embedded quotes. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

interface DisplayState {
  size: string; // current (override or physical) "WxH"
  density: string; // current dpi
  fontScale: string;
}

export function DebugTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const [display, setDisplay] = useState<DisplayState | null>(null);
  const [props, setProps] = useState<[string, string][]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Draft inputs for the display overrides.
  const [sizeInput, setSizeInput] = useState("");
  const [densityInput, setDensityInput] = useState("");
  const [propKey, setPropKey] = useState("");
  const [propVal, setPropVal] = useState("");

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setBusy(true);
    try {
      const res = await window.api.shell.exec(serial, QUERY);
      const [sizeRaw = "", densityRaw = "", fontRaw = "", propRaw = ""] = res.stdout.split(SEP);
      const size = parseWmSize(sizeRaw);
      const density = parseWmDensity(densityRaw);
      const fontScale = fontRaw.trim() === "null" || !fontRaw.trim() ? "1.0" : fontRaw.trim();
      setDisplay({ size, density, fontScale });
      setSizeInput(size);
      setDensityInput(density);
      setProps(parseProps(propRaw));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [serial, enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(
    async (command: string, note: string) => {
      setBusy(true);
      setMsg(null);
      try {
        const res = await window.api.shell.exec(serial, command);
        const err = res.stderr.trim();
        setMsg(err ? `${note}:${err}` : `${note} 已应用`);
        await refresh();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [serial, refresh],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return props;
    return props.filter(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q));
  }, [props, search]);

  if (!enabled) {
    return <div className="notice warn">设备不可用,无法调试。</div>;
  }

  return (
    <div className="debug">
      <section className="panel">
        <div className="panel-head">
          <h3 className="panel-title">显示调试</h3>
          <button className="btn" onClick={() => void refresh()} disabled={busy}>
            {busy ? "读取中…" : "↻ 刷新"}
          </button>
        </div>
        <p className="muted small">
          覆盖分辨率/密度为临时设置,可点「重置」恢复。部分设备需 root,异常时用「重启到 系统」恢复。
        </p>

        <div className="debug-row">
          <span className="debug-label">分辨率</span>
          <input
            className="debug-input"
            placeholder="如 1080x2400"
            value={sizeInput}
            onChange={(e) => setSizeInput(e.target.value)}
          />
          <button
            className="btn"
            disabled={busy || !/^\d+x\d+$/i.test(sizeInput.trim())}
            onClick={() => void run(`wm size ${sizeInput.trim()}`, "分辨率")}
          >
            应用
          </button>
          <button className="btn" disabled={busy} onClick={() => void run("wm size reset", "分辨率重置")}>
            重置
          </button>
          <span className="muted small">当前:{display?.size || "—"}</span>
        </div>

        <div className="debug-row">
          <span className="debug-label">屏幕密度</span>
          <input
            className="debug-input"
            placeholder="如 480"
            value={densityInput}
            onChange={(e) => setDensityInput(e.target.value)}
          />
          <button
            className="btn"
            disabled={busy || !/^\d+$/.test(densityInput.trim())}
            onClick={() => void run(`wm density ${densityInput.trim()}`, "密度")}
          >
            应用
          </button>
          <button className="btn" disabled={busy} onClick={() => void run("wm density reset", "密度重置")}>
            重置
          </button>
          <span className="muted small">当前:{display?.density || "—"} dpi</span>
        </div>

        <div className="debug-row">
          <span className="debug-label">字体缩放</span>
          <select
            className="power-select"
            value={display?.fontScale ?? "1.0"}
            disabled={busy}
            onChange={(e) => void run(`settings put system font_scale ${e.target.value}`, "字体缩放")}
          >
            {FONT_SCALES.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          <span className="muted small">当前:{display?.fontScale ?? "—"}×</span>
        </div>
      </section>

      <section className="panel">
        <h3 className="panel-title">Prop 编辑器</h3>
        <p className="muted small">
          <code>setprop</code> 多数属性需 root,且重启后失效;<code>ro.*</code> 只读属性通常不可改。
        </p>
        <div className="debug-row">
          <input
            className="debug-input wide"
            placeholder="属性名,如 persist.sys.usb.config"
            value={propKey}
            onChange={(e) => setPropKey(e.target.value)}
          />
          <input
            className="debug-input"
            placeholder="值"
            value={propVal}
            onChange={(e) => setPropVal(e.target.value)}
          />
          <button
            className="btn"
            disabled={busy || !PROP_KEY_RE.test(propKey.trim())}
            title={!PROP_KEY_RE.test(propKey.trim()) ? "属性名只能包含字母/数字/. _ -" : undefined}
            onClick={() => void run(`setprop ${propKey.trim()} ${shellQuote(propVal)}`, "setprop")}
          >
            设置
          </button>
        </div>

        <input
          className="debug-input wide"
          placeholder="搜索属性 / 值…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginTop: 10 }}
        />
        <div className="prop-list">
          {filtered.slice(0, 400).map(([k, v]) => (
            <div
              key={k}
              className="prop-row"
              onClick={() => {
                setPropKey(k);
                setPropVal(v);
              }}
              title="点击填入上方编辑框"
            >
              <code className="prop-k">{k}</code>
              <code className="prop-v">{v}</code>
            </div>
          ))}
          {filtered.length > 400 && (
            <div className="muted small" style={{ padding: 8 }}>
              仅显示前 400 条,共 {filtered.length} 条,请用搜索缩小范围。
            </div>
          )}
        </div>
      </section>

      {msg && <div className="notice">{msg}</div>}
    </div>
  );
}

/** "Physical size: 1080x2400 / Override size: 720x1600" → current WxH. */
export function parseWmSize(text: string): string {
  const override = /Override size:\s*(\d+x\d+)/i.exec(text);
  const physical = /Physical size:\s*(\d+x\d+)/i.exec(text);
  return (override?.[1] ?? physical?.[1] ?? "").trim();
}

/** "Physical density: 480 / Override density: 320" → current dpi. */
export function parseWmDensity(text: string): string {
  const override = /Override density:\s*(\d+)/i.exec(text);
  const physical = /Physical density:\s*(\d+)/i.exec(text);
  return (override?.[1] ?? physical?.[1] ?? "").trim();
}

/** Parse `getprop` lines `[key]: [value]` into pairs, sorted by key. */
export function parseProps(text: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /\[([^\]]*)\]:\s*\[([^\]]*)\]/;
  for (const line of text.split(/\r?\n/)) {
    const m = re.exec(line);
    if (m) out.push([m[1] ?? "", m[2] ?? ""]);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

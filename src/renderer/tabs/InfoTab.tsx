import { useCallback, useEffect, useState } from "react";

import type { CpuCore, CpuInfo, DeviceInfo, DeviceSummary, RebootTarget } from "../../shared/types.js";
import { formatBytes, formatKb, percent } from "../format.js";

const mhz = (khz?: number): string => (khz ? `${Math.round(khz / 1000)}` : "—");

/** Power-menu targets, in the order the reference toolbox lists them. */
const REBOOT_TARGETS: { value: RebootTarget; label: string }[] = [
  { value: "system", label: "重启到 系统" },
  { value: "bootloader", label: "重启到 Fastboot" },
  { value: "fastbootd", label: "重启到 FastbootD" },
  { value: "recovery", label: "重启到 Recovery" },
  { value: "sideload", label: "重启到 Sideload" },
  { value: "edl", label: "重启到 EDL (9008)" },
  { value: "poweroff", label: "关机" },
];

export function InfoTab({ device }: { device: DeviceSummary }) {
  const serial = device.serial;
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    return window.api.devices
      .info(serial)
      .then(setInfo)
      .catch((e: unknown) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [serial]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !info) return <div className="muted">读取设备信息…</div>;
  if (error && !info) return <div className="notice error">{error}</div>;
  if (!info) return null;

  const storageUsedPct = percent(info.storage?.usedBytes, info.storage?.totalBytes);
  const memUsedKb =
    info.memory?.totalKb !== undefined && info.memory?.availableKb !== undefined
      ? info.memory.totalKb - info.memory.availableKb
      : undefined;
  const memUsedPct = percent(memUsedKb, info.memory?.totalKb);
  const batteryLevel = info.battery?.level;

  return (
    <div className="overview">
      <div className="overview-head">
        <h2>设备总览</h2>
        <button className="btn" onClick={load} disabled={loading}>
          {loading ? "刷新中…" : "↻ 刷新"}
        </button>
      </div>

      {/* Top summary cards */}
      <div className="ov-cards">
        <OvCard icon="📱" label="设备名称" value={info.model || device.model || "—"} />
        <OvCard icon="›_" label="设备代号" value={info.device || "—"} />
        <OvCard icon="ⓘ" label="序列号" value={serial} mono />
        <OvCard
          icon="◎"
          label="设备状态"
          value={`${stateLabel(device.state)} · ${device.connection.toUpperCase()}`}
        />
      </div>

      {/* Resource monitor rings */}
      <section className="panel">
        <h3 className="panel-title">资源监控</h3>
        <div className="rings">
          <Ring
            label="内部存储"
            pct={storageUsedPct}
            color="var(--accent)"
            sub={`${formatBytes(info.storage?.usedBytes)} / ${formatBytes(info.storage?.totalBytes)}`}
          />
          <Ring
            label="运行内存"
            pct={memUsedPct}
            color="#a06bff"
            sub={`${formatKb(memUsedKb)} / ${formatKb(info.memory?.totalKb)}`}
          />
          <Ring
            label="电池电量"
            pct={batteryLevel}
            color="#f7a83a"
            sub={
              info.battery?.temperatureC !== undefined
                ? `${info.battery.temperatureC} °C · ${info.battery?.status ?? ""}`.trim()
                : info.battery?.status
            }
          />
        </div>
      </section>

      {/* CPU frequency */}
      <CpuPanel serial={serial} />

      {/* System & hardware details */}
      <section className="panel">
        <h3 className="panel-title">系统与硬件详情</h3>
        <div className="detail-grid">
          <Detail k="品牌" v={info.brand} />
          <Detail k="制造商" v={info.manufacturer} />
          <Detail k="安卓版本" v={info.androidVersion ? `Android ${info.androidVersion}` : undefined} />
          <Detail k="SDK" v={info.sdk?.toString()} />
          <Detail k="CPU 架构" v={info.abi} />
          <Detail
            k="分辨率"
            v={info.screen?.width ? `${info.screen.width} × ${info.screen.height}` : undefined}
          />
          <Detail k="显示密度" v={info.screen?.density ? `${info.screen.density} dpi` : undefined} />
          <Detail
            k="解锁状态"
            v={
              info.bootloaderLocked === undefined
                ? undefined
                : info.bootloaderLocked
                  ? "locked 🔒"
                  : "unlocked 🔓"
            }
          />
          <Detail k="Verified Boot" v={info.verifiedBootState} />
          <Detail k="安全补丁" v={info.securityPatch} />
        </div>
        <div className="fingerprint-row">
          <span className="k">构建指纹</span>
          <code className="fingerprint">{info.buildFingerprint || "—"}</code>
        </div>
      </section>

      {/* Power menu */}
      <section className="panel">
        <h3 className="panel-title">电源菜单</h3>
        <p className="muted small">
          重启设备到不同模式,支持 Fastboot、Recovery、EDL 等。
        </p>
        <PowerMenu serial={serial} />
      </section>
    </div>
  );
}

/** Reboot-target picker + execute, with an inline result/confirm. */
function PowerMenu({ serial }: { serial: string }) {
  const [target, setTarget] = useState<RebootTarget>("system");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async () => {
    const label = REBOOT_TARGETS.find((t) => t.value === target)?.label ?? target;
    if (!window.confirm(`确认执行「${label}」?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await window.api.devices.reboot(serial, target);
      // adb reboot returns nothing on success; non-empty stderr is the failure.
      setMsg(res.code === 0 && !res.stderr.trim() ? `已执行:${label}` : res.stderr.trim() || "命令已发送");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="power-row">
      <select
        className="power-select"
        value={target}
        onChange={(e) => setTarget(e.target.value as RebootTarget)}
        disabled={busy}
      >
        {REBOOT_TARGETS.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
      <button className="btn danger" onClick={() => void run()} disabled={busy}>
        {busy ? "执行中…" : "执行"}
      </button>
      {msg && <span className="power-msg muted small">{msg}</span>}
    </div>
  );
}

/** CPU frequency monitor: per-core grid + an expandable detail for one core. */
function CpuPanel({ serial }: { serial: string }) {
  const [cpu, setCpu] = useState<CpuInfo | null>(null);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    let alive = true;
    const tick = () =>
      window.api.devices
        .cpu(serial)
        .then((c) => alive && setCpu(c))
        .catch(() => {});
    tick();
    const id = window.setInterval(tick, 2500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [serial]);

  if (!cpu || cpu.cores.length === 0) return null;
  const core = cpu.cores.find((c) => c.core === selected) ?? cpu.cores[0];
  if (!core) return null;

  return (
    <section className="panel">
      <h3 className="panel-title">CPU 频率</h3>
      <div className="cpu-grid">
        {cpu.cores.map((c) => (
          <CpuCoreCell
            key={c.core}
            core={c}
            active={c.core === core.core}
            onClick={() => setSelected(c.core)}
          />
        ))}
      </div>
      <div className="cpu-detail">
        <div className="cpu-stat">
          <span className="cpu-stat-k">当前频率</span>
          <span className="cpu-stat-v accent">{mhz(core.curKhz)} MHz</span>
        </div>
        <div className="cpu-stat">
          <span className="cpu-stat-k">频率范围</span>
          <span className="cpu-stat-v">
            {mhz(core.minKhz)} ~ {mhz(core.maxKhz)} MHz
          </span>
        </div>
        <div className="cpu-stat">
          <span className="cpu-stat-k">调度器</span>
          <span className="cpu-stat-v">{core.governor ?? "—"}</span>
        </div>
      </div>
      {core.availableKhz && core.availableKhz.length > 0 && (
        <div className="cpu-freqs">
          <span className="muted small">可用频率表 (MHz):</span>
          <div className="cpu-chips">
            {core.availableKhz.map((f) => (
              <span
                key={f}
                className={`cpu-chip ${core.curKhz === f ? "on" : ""}`}
              >
                {Math.round(f / 1000)}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** One core cell: label + live current MHz + a fill bar within its range. */
function CpuCoreCell({ core, active, onClick }: { core: CpuCore; active: boolean; onClick: () => void }) {
  const span = (core.maxKhz ?? 0) - (core.minKhz ?? 0);
  const fill =
    core.curKhz !== undefined && span > 0
      ? Math.max(0, Math.min(100, ((core.curKhz - (core.minKhz ?? 0)) / span) * 100))
      : 0;
  return (
    <button className={`cpu-cell ${active ? "active" : ""}`} onClick={onClick}>
      <div className="cpu-cell-head">
        <span className="cpu-core-id">C{core.core}</span>
        <span className="cpu-core-mhz">{mhz(core.curKhz)}</span>
      </div>
      <div className="cpu-cell-bar">
        <div className="cpu-cell-fill" style={{ width: `${fill}%` }} />
      </div>
    </button>
  );
}

function OvCard({ icon, label, value, mono }: { icon: string; label: string; value: string; mono?: boolean }) {
  return (
    <div className="ov-card">
      <span className="ov-icon">{icon}</span>
      <div className="ov-body">
        <div className="ov-label">{label}</div>
        <div className={`ov-value ${mono ? "mono" : ""}`}>{value}</div>
      </div>
    </div>
  );
}

/** Circular usage gauge. `pct` 0–100; undefined renders an empty ring. */
function Ring({ label, pct, sub, color }: { label: string; pct?: number; sub?: string; color: string }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const value = pct === undefined ? 0 : Math.max(0, Math.min(100, pct));
  const offset = c * (1 - value / 100);
  return (
    <div className="ring">
      <svg viewBox="0 0 100 100" className="ring-svg">
        <circle cx="50" cy="50" r={r} className="ring-track" />
        <circle
          cx="50"
          cy="50"
          r={r}
          className="ring-value"
          style={{ stroke: color, strokeDasharray: c, strokeDashoffset: offset }}
        />
        <text x="50" y="50" className="ring-pct">
          {pct === undefined ? "—" : `${Math.round(value)}%`}
        </text>
      </svg>
      <div className="ring-label">{label}</div>
      {sub && <div className="ring-sub muted small">{sub}</div>}
    </div>
  );
}

function Detail({ k, v }: { k: string; v?: string }) {
  return (
    <div className="detail">
      <span className="detail-k">{k}</span>
      <span className="detail-v">{v || "—"}</span>
    </div>
  );
}

function stateLabel(state: DeviceSummary["state"]): string {
  switch (state) {
    case "device":
      return "Device";
    case "unauthorized":
      return "未授权";
    case "offline":
      return "离线";
    case "recovery":
      return "Recovery";
    case "fastboot":
      return "Fastboot";
    case "bootloader":
      return "Bootloader";
    default:
      return state;
  }
}

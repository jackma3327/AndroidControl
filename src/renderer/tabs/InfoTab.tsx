import { useEffect, useState } from "react";

import type { DeviceInfo } from "../../shared/types.js";
import { formatBytes, formatKb, percent } from "../format.js";

export function InfoTab({ serial }: { serial: string }) {
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    window.api.devices
      .info(serial)
      .then((i) => alive && setInfo(i))
      .catch((e: unknown) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [serial]);

  if (loading) return <div className="muted">读取设备信息…</div>;
  if (error) return <div className="notice error">{error}</div>;
  if (!info) return null;

  const storagePct = percent(info.storage?.usedBytes, info.storage?.totalBytes);

  return (
    <div className="cards">
      <Card title="设备">
        <Row k="品牌" v={info.brand} />
        <Row k="型号" v={info.model} />
        <Row k="制造商" v={info.manufacturer} />
        <Row k="代号" v={info.device} />
        <Row k="CPU ABI" v={info.abi} />
      </Card>

      <Card title="系统">
        <Row k="Android" v={info.androidVersion} />
        <Row k="SDK" v={info.sdk?.toString()} />
        <Row k="安全补丁" v={info.securityPatch} />
        <Row
          k="Bootloader"
          v={
            info.bootloaderLocked === undefined
              ? undefined
              : info.bootloaderLocked
                ? "已锁定 🔒"
                : "已解锁 🔓"
          }
        />
        <Row k="Verified Boot" v={info.verifiedBootState} />
      </Card>

      <Card title="电池">
        <Row k="电量" v={info.battery?.level !== undefined ? `${info.battery.level}%` : undefined} />
        <Row k="状态" v={info.battery?.status} />
        <Row k="健康" v={info.battery?.health} />
        <Row
          k="温度"
          v={info.battery?.temperatureC !== undefined ? `${info.battery.temperatureC} °C` : undefined}
        />
      </Card>

      <Card title="存储 (/data)">
        <Row k="总容量" v={formatBytes(info.storage?.totalBytes)} />
        <Row k="已用" v={formatBytes(info.storage?.usedBytes)} />
        <Row k="可用" v={formatBytes(info.storage?.freeBytes)} />
        {storagePct !== undefined && (
          <div className="bar">
            <div className="bar-fill" style={{ width: `${storagePct}%` }} />
            <span className="bar-label">{storagePct}%</span>
          </div>
        )}
      </Card>

      <Card title="内存">
        <Row k="总内存" v={formatKb(info.memory?.totalKb)} />
        <Row k="可用" v={formatKb(info.memory?.availableKb)} />
      </Card>

      <Card title="屏幕">
        <Row
          k="分辨率"
          v={info.screen?.width ? `${info.screen.width} × ${info.screen.height}` : undefined}
        />
        <Row k="密度" v={info.screen?.density ? `${info.screen.density} dpi` : undefined} />
      </Card>

      <Card title="指纹" wide>
        <code className="fingerprint">{info.buildFingerprint || "—"}</code>
      </Card>
    </div>
  );
}

function Card({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`card ${wide ? "card-wide" : ""}`}>
      <div className="card-title">{title}</div>
      {children}
    </div>
  );
}

function Row({ k, v }: { k: string; v?: string }) {
  return (
    <div className="kv">
      <span className="k">{k}</span>
      <span className="v">{v || "—"}</span>
    </div>
  );
}

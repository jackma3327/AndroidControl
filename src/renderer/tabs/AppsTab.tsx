import { useCallback, useEffect, useState } from "react";

import type { AppPackage } from "../../shared/types.js";
import { useStickyState } from "../useStickyState.js";

export function AppsTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const [apps, setApps] = useState<AppPackage[]>([]);
  const [includeSystem, setIncludeSystem] = useStickyState(`apps.sys:${serial}`, false);
  const [filter, setFilter] = useStickyState(`apps.filter:${serial}`, "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [apkPath, setApkPath] = useStickyState("apps.apkPath", "");
  const [installing, setInstalling] = useState(false);

  const load = useCallback(() => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    window.api.apps
      .list(serial, includeSystem)
      .then(setApps)
      .catch((e: unknown) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [serial, includeSystem, enabled]);

  useEffect(() => {
    load();
  }, [load]);

  if (!enabled) return <div className="muted">设备不可用,无法管理应用。</div>;

  const shown = apps.filter((a) => a.packageName.includes(filter.trim()));

  const doInstall = async () => {
    const apk = apkPath.trim();
    if (!apk || installing) return;
    setInstalling(true);
    setError(null);
    setStatus("安装中…(大包可能需要数十秒)");
    try {
      const r = await window.api.apps.install(serial, apk);
      setStatus(r.message);
      if (r.ok) {
        setApkPath("");
        load();
      }
    } catch (e: unknown) {
      setError(String(e));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="apps">
      <div className="toolbar">
        <input
          className="path-input"
          placeholder="本地 APK 路径,如 /Users/me/app.apk"
          value={apkPath}
          onChange={(e) => setApkPath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") doInstall();
          }}
          disabled={installing}
        />
        <button
          onClick={async () => {
            const picked = await window.api.dialog.openApk();
            if (picked) setApkPath(picked);
          }}
          disabled={installing}
        >
          选择文件…
        </button>
        <button onClick={doInstall} disabled={installing || !apkPath.trim()}>
          {installing ? "安装中…" : "安装 APK"}
        </button>
      </div>

      <div className="toolbar">
        <input
          className="path-input"
          placeholder="筛选包名…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={includeSystem}
            onChange={(e) => setIncludeSystem(e.target.checked)}
          />
          含系统应用
        </label>
        <button onClick={load}>刷新</button>
        <span className="muted small">{shown.length} 个</span>
      </div>

      {error && <div className="notice error">{error}</div>}
      {status && <div className="notice info">{status}</div>}
      {loading && <div className="muted">加载中…</div>}

      <ul className="app-list">
        {shown.map((a) => (
          <li key={a.packageName} className="app-row">
            <span className="pkg">
              {a.packageName}
              {a.system && <span className="tag">系统</span>}
            </span>
            {!a.system && (
              <button
                className="link danger"
                onClick={async () => {
                  const r = await window.api.apps.uninstall(serial, a.packageName);
                  setStatus(r.message);
                  if (r.ok) load();
                }}
              >
                卸载
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

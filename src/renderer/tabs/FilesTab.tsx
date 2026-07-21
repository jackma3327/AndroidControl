import { useCallback, useEffect, useState } from "react";

import type { FileEntry } from "../../shared/types.js";
import { formatBytes } from "../format.js";
import { useStickyState } from "../useStickyState.js";

export function FilesTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const [path, setPath] = useStickyState(`files.path:${serial}`, "/sdcard");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(
    (p: string) => {
      if (!enabled) return;
      setLoading(true);
      setError(null);
      window.api.files
        .list(serial, p)
        .then((e) => {
          setEntries(e);
          setPath(p);
        })
        .catch((err: unknown) => setError(String(err)))
        .finally(() => setLoading(false));
    },
    [serial, enabled, setPath],
  );

  // Reload the (possibly restored) path on mount / device change.
  useEffect(() => {
    load(path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const parent = path.replace(/\/[^/]+\/?$/, "") || "/";

  if (!enabled) return <div className="muted">设备不可用,无法浏览文件。</div>;

  return (
    <div className="files">
      <div className="toolbar">
        <button onClick={() => load(parent)} disabled={path === "/"}>
          ⬆ 上级
        </button>
        <input
          className="path-input"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && load((e.target as HTMLInputElement).value)}
        />
        <button onClick={() => load(path)}>刷新</button>
      </div>

      {error && <div className="notice error">{error}</div>}
      {status && <div className="notice info">{status}</div>}
      {loading && <div className="muted">加载中…</div>}

      <table className="file-table">
        <thead>
          <tr>
            <th>名称</th>
            <th className="num">大小</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.path}>
              <td>
                {e.isDir ? (
                  <button className="link" onClick={() => load(e.path)}>
                    📁 {e.name}
                  </button>
                ) : (
                  <span>📄 {e.name}</span>
                )}
              </td>
              <td className="num">{e.isDir ? "" : formatBytes(e.size)}</td>
              <td>
                {!e.isDir && (
                  <button
                    className="link"
                    onClick={async () => {
                      const r = await window.api.files.pull(serial, e.path, ".");
                      setStatus(r.message);
                    }}
                  >
                    导出
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

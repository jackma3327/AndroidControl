/**
 * Batch task panel (M3): run an operation — install / push / uninstall / shell
 * — across the selected devices at once, and watch per-device progress. Submits
 * a {@link BatchTaskSpec} to the main-process TaskQueue and renders its live
 * `onChanged` snapshots.
 */

import { useEffect, useState } from "react";

import type { BatchTask, BatchTaskKind, BatchTaskSpec, DeviceSummary } from "../../shared/types.js";

const KINDS: { id: BatchTaskKind; label: string }[] = [
  { id: "install", label: "安装 APK" },
  { id: "push", label: "推送文件" },
  { id: "uninstall", label: "卸载应用" },
  { id: "shell", label: "执行命令" },
];

const STATUS_LABEL: Record<BatchTask["status"], string> = {
  pending: "等待",
  running: "执行中",
  success: "成功",
  error: "失败",
  canceled: "已取消",
};

export function BatchTasksPanel({
  serials,
  devices,
}: {
  serials: string[];
  devices: DeviceSummary[];
}) {
  const [kind, setKind] = useState<BatchTaskKind>("install");
  const [apkPath, setApkPath] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [remoteDir, setRemoteDir] = useState("/sdcard/Download");
  const [packageName, setPackageName] = useState("");
  const [command, setCommand] = useState("");
  const [tasks, setTasks] = useState<BatchTask[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.api.tasks.list().then(setTasks);
    return window.api.tasks.onChanged(setTasks);
  }, []);

  const run = async () => {
    setError(null);
    const spec = buildSpec(kind, serials, { apkPath, localPath, remoteDir, packageName, command });
    const missing = validate(spec);
    if (missing) {
      setError(missing);
      return;
    }
    await window.api.tasks.enqueue(spec);
  };

  const disabled = serials.length === 0;
  const active = tasks.filter((t) => t.status === "pending" || t.status === "running").length;

  return (
    <div className="batch">
      <div className="batch-head">
        <h2>批量任务</h2>
        <span className="muted small">应用于已选 {serials.length} 台设备</span>
      </div>

      <div className="batch-form">
        <div className="seg">
          {KINDS.map((k) => (
            <button
              key={k.id}
              className={`seg-btn ${kind === k.id ? "on" : ""}`}
              onClick={() => setKind(k.id)}
            >
              {k.label}
            </button>
          ))}
        </div>

        {kind === "install" && (
          <input
            className="path-input"
            placeholder="本地 APK 路径,如 /Users/me/app.apk"
            value={apkPath}
            onChange={(e) => setApkPath(e.target.value)}
          />
        )}
        {kind === "push" && (
          <>
            <input
              className="path-input"
              placeholder="本地文件/目录路径"
              value={localPath}
              onChange={(e) => setLocalPath(e.target.value)}
            />
            <input
              className="path-input"
              placeholder="设备目标目录"
              value={remoteDir}
              onChange={(e) => setRemoteDir(e.target.value)}
            />
          </>
        )}
        {kind === "uninstall" && (
          <input
            className="path-input"
            placeholder="包名,如 com.example.app"
            value={packageName}
            onChange={(e) => setPackageName(e.target.value)}
          />
        )}
        {kind === "shell" && (
          <input
            className="path-input"
            placeholder="shell 命令,如 input keyevent 26"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
          />
        )}

        <button className="btn primary" onClick={() => void run()} disabled={disabled}>
          下发到 {serials.length} 台
        </button>
      </div>

      {error && <div className="notice error">{error}</div>}

      {tasks.length > 0 && (
        <div className="batch-tasks">
          <div className="batch-tasks-head">
            <span className="muted small">
              任务 {tasks.length} · 进行中 {active}
            </span>
            <div className="spacer" />
            <button className="btn" onClick={() => void window.api.tasks.clearFinished()}>
              清除已完成
            </button>
          </div>
          <ul className="task-list">
            {tasks.map((t) => (
              <li key={t.id} className="task-row">
                <span className={`task-dot task-${t.status}`} />
                <span className="task-label">{t.label}</span>
                <span className="task-serial muted small">{labelOf(devices, t.serial)}</span>
                <span className={`task-status task-${t.status}`}>{STATUS_LABEL[t.status]}</span>
                {t.message && t.status === "error" && (
                  <span className="task-msg" title={t.message}>
                    {t.message}
                  </span>
                )}
                {t.status === "pending" && (
                  <button className="link" onClick={() => void window.api.tasks.cancel(t.id)}>
                    取消
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function buildSpec(
  kind: BatchTaskKind,
  serials: string[],
  v: { apkPath: string; localPath: string; remoteDir: string; packageName: string; command: string },
): BatchTaskSpec {
  switch (kind) {
    case "install":
      return { kind, serials, apkPath: v.apkPath.trim() };
    case "push":
      return { kind, serials, localPath: v.localPath.trim(), remoteDir: v.remoteDir.trim() };
    case "uninstall":
      return { kind, serials, packageName: v.packageName.trim() };
    case "shell":
      return { kind, serials, command: v.command.trim() };
  }
}

function validate(spec: BatchTaskSpec): string | null {
  if (spec.serials.length === 0) return "请先选择至少一台设备。";
  switch (spec.kind) {
    case "install":
      return spec.apkPath ? null : "请填写本地 APK 路径。";
    case "push":
      return spec.localPath && spec.remoteDir ? null : "请填写本地路径与设备目标目录。";
    case "uninstall":
      return spec.packageName ? null : "请填写包名。";
    case "shell":
      return spec.command ? null : "请填写命令。";
  }
}

function labelOf(devices: DeviceSummary[], serial: string): string {
  return devices.find((d) => d.serial === serial)?.model || serial;
}

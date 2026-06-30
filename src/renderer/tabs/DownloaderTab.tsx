import { useCallback, useEffect, useRef, useState } from "react";

import type { DeviceInfo, DownloadDone, DownloadProgress } from "../../shared/types.js";
import { formatBytes } from "../format.js";

/**
 * 下载器 + ROM 固件库. The downloader is a thin UI over the resumable HTTP
 * downloader (断点续传 + 实时进度 + 取消). The "固件库" half is honest about
 * scope: there is no bundled catalog, so we point at each brand's official
 * firmware portal (prefilled with the connected device's codename) and let the
 * user paste a direct link to download here.
 */

interface OfficialSource {
  label: string;
  url: (codename: string) => string;
}

const OFFICIAL_SOURCES: OfficialSource[] = [
  { label: "Google 官方工厂镜像", url: () => "https://developers.google.com/android/images" },
  { label: "Google 官方 OTA", url: () => "https://developers.google.com/android/ota" },
  { label: "小米固件 (XiaomiFirmwareUpdater)", url: (c) => `https://xmfirmwareupdater.com/?s=${encodeURIComponent(c)}` },
  { label: "OnePlus 官方支持", url: () => "https://www.oneplus.com/support/softwareupgrade" },
  { label: "Realme 官方更新", url: () => "https://www.realme.com/support/software-update" },
];

interface Job {
  id: string;
  url: string;
  path: string;
  received: number;
  total?: number;
  status: "running" | "done" | "error" | "canceled";
  error?: string;
  startedAt: number;
}

export function DownloaderTab({ serial }: { serial: string }) {
  const [url, setUrl] = useState("");
  const [codename, setCodename] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  // Prefill the device codename for the firmware portal links.
  useEffect(() => {
    let alive = true;
    window.api.devices
      .info(serial)
      .then((i: DeviceInfo) => alive && setCodename(i.device ?? ""))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [serial]);

  useEffect(() => {
    const offP = window.api.download.onProgress((p: DownloadProgress) =>
      setJobs((js) => js.map((j) => (j.id === p.id ? { ...j, received: p.received, total: p.total } : j))),
    );
    const offD = window.api.download.onDone((d: DownloadDone) =>
      setJobs((js) =>
        js.map((j) =>
          j.id === d.id
            ? { ...j, status: d.ok ? "done" : j.status === "canceled" ? "canceled" : "error", error: d.error, received: d.size ?? j.received }
            : j,
        ),
      ),
    );
    return () => {
      offP();
      offD();
    };
  }, []);

  const startDownload = useCallback(async () => {
    const link = url.trim();
    if (!/^https?:\/\//i.test(link)) return;
    const suggested = decodeURIComponent(link.split("/").pop()?.split("?")[0] || "download.bin");
    const dest = await window.api.dialog.saveFile({ title: "保存下载文件", defaultName: suggested });
    if (!dest) return;
    const id = await window.api.download.start(link, dest);
    setJobs((js) => [
      { id, url: link, path: dest, received: 0, status: "running", startedAt: Date.now() },
      ...js,
    ]);
  }, [url]);

  const cancel = useCallback((id: string) => {
    window.api.download.cancel(id);
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, status: "canceled" } : j)));
  }, []);

  return (
    <div className="downloader">
      <section className="panel">
        <h3 className="panel-title">分片下载器 (断点续传)</h3>
        <p className="muted small">
          粘贴直链 URL 下载到本地,支持断点续传(对已存在的部分文件自动 Range 续传)。
        </p>
        <div className="debug-row">
          <input
            className="debug-input wide"
            placeholder="https://… 直链地址"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void startDownload()}
          />
          <button
            className="btn primary"
            disabled={!/^https?:\/\//i.test(url.trim())}
            onClick={() => void startDownload()}
          >
            选择保存位置并下载
          </button>
        </div>

        <div className="dl-list">
          {jobs.map((j) => (
            <DownloadRow key={j.id} job={j} onCancel={() => cancel(j.id)} />
          ))}
          {jobs.length === 0 && <p className="muted small">暂无下载任务。</p>}
        </div>
      </section>

      <section className="panel">
        <h3 className="panel-title">ROM 固件库</h3>
        <p className="muted small">
          本工具不内置固件目录。请从以下官方/权威来源下载对应机型固件,再把直链粘贴到上方下载器。
          当前机型代号:<code>{codename || "未知"}</code>
        </p>
        <div className="src-list">
          {OFFICIAL_SOURCES.map((s) => (
            <button
              key={s.label}
              className="btn src-btn"
              onClick={() => window.open(s.url(codename || ""), "_blank")}
            >
              {s.label} ↗
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function DownloadRow({ job, onCancel }: { job: Job; onCancel: () => void }) {
  const pct = job.total ? Math.min(100, Math.round((job.received / job.total) * 100)) : undefined;
  const secs = Math.max(0.001, (Date.now() - job.startedAt) / 1000);
  const speed = job.status === "running" ? job.received / secs : 0;
  const name = job.path.split(/[\\/]/).pop();
  return (
    <div className="dl-row">
      <div className="dl-head">
        <span className="dl-name" title={job.url}>{name}</span>
        <span className={`dl-status ${job.status}`}>
          {job.status === "running" && (pct !== undefined ? `${pct}%` : formatBytes(job.received))}
          {job.status === "done" && "完成"}
          {job.status === "error" && "失败"}
          {job.status === "canceled" && "已取消"}
        </span>
      </div>
      <div className="dl-bar">
        <div
          className={`dl-fill ${job.status}`}
          style={{ width: pct !== undefined ? `${pct}%` : job.status === "done" ? "100%" : "30%" }}
        />
      </div>
      <div className="dl-meta muted small">
        {formatBytes(job.received)}
        {job.total ? ` / ${formatBytes(job.total)}` : ""}
        {job.status === "running" && speed > 0 ? ` · ${formatBytes(speed)}/s` : ""}
        {job.error ? ` · ${job.error}` : ""}
        <span className="spacer" />
        {job.status === "running" && (
          <button className="link danger" onClick={onCancel}>
            取消
          </button>
        )}
      </div>
    </div>
  );
}

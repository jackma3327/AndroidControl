import { useEffect, useState } from "react";

import type { AdbStatus, DeviceSummary } from "../shared/types.js";
import { InfoTab } from "./tabs/InfoTab.js";
import { FilesTab } from "./tabs/FilesTab.js";
import { AppsTab } from "./tabs/AppsTab.js";
import { MirrorTab } from "./tabs/MirrorTab.js";
import { DebugTab } from "./tabs/DebugTab.js";
import { ModulesTab } from "./tabs/ModulesTab.js";
import { DownloaderTab } from "./tabs/DownloaderTab.js";
import { FlashTab } from "./tabs/FlashTab.js";
import { AdvancedTab } from "./tabs/AdvancedTab.js";
import { GroupTab } from "./tabs/GroupTab.js";
import { TermuxTab } from "./tabs/TermuxTab.js";
import { FarmTab } from "./tabs/FarmTab.js";
import { SettingsModal } from "./SettingsModal.js";

type TabId =
  | "info"
  | "mirror"
  | "files"
  | "apps"
  | "debug"
  | "modules"
  | "downloader"
  | "flash"
  | "termux"
  | "advanced";

const TABS: { id: TabId; label: string }[] = [
  { id: "info", label: "信息" },
  { id: "mirror", label: "镜像" },
  { id: "files", label: "文件" },
  { id: "apps", label: "应用" },
  { id: "debug", label: "设备调试" },
  { id: "modules", label: "模块管理" },
  { id: "downloader", label: "下载器" },
  { id: "flash", label: "刷写" },
  { id: "termux", label: "Termux" },
  { id: "advanced", label: "高级 / Root" },
];

export function App() {
  const [adb, setAdb] = useState<AdbStatus | null>(null);
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("info");
  const [view, setView] = useState<"device" | "group" | "farm">("device");
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    void window.api.adb.status().then(setAdb);
    void window.api.devices.list().then(setDevices);
    const off = window.api.devices.onChanged(setDevices);
    return off;
  }, []);

  // Auto-select the first usable device; clear selection if it disappears.
  useEffect(() => {
    if (selected && !devices.some((d) => d.serial === selected)) {
      setSelected(null);
    }
    if (!selected) {
      const first = devices.find((d) => d.state === "device");
      if (first) setSelected(first.serial);
    }
  }, [devices, selected]);

  const selectedDevice = devices.find((d) => d.serial === selected) ?? null;

  return (
    <div className="app">
      <Sidebar
        adb={adb}
        devices={devices}
        selected={selected}
        onSelect={(s) => {
          setSelected(s);
          setView("device");
        }}
        view={view}
        onView={setView}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      <main className="content">
        {!adb?.available && <AdbWarning adb={adb} />}
        {view === "group" ? (
          <GroupPane devices={devices} />
        ) : view === "farm" ? (
          <FarmPane devices={devices} />
        ) : selectedDevice ? (
          <DevicePane device={selectedDevice} tab={tab} onTab={setTab} />
        ) : (
          <EmptyState hasDevices={devices.length > 0} />
        )}
      </main>
    </div>
  );
}

function Sidebar({
  adb,
  devices,
  selected,
  onSelect,
  view,
  onView,
  onOpenSettings,
}: {
  adb: AdbStatus | null;
  devices: DeviceSummary[];
  selected: string | null;
  onSelect: (s: string) => void;
  view: "device" | "group" | "farm";
  onView: (v: "device" | "group" | "farm") => void;
  onOpenSettings: () => void;
}) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-dot" /> AndroidControl
      </div>
      <button
        className={`group-entry ${view === "group" ? "active" : ""}`}
        onClick={() => onView("group")}
      >
        🎛 群控网格
      </button>
      <button
        className={`group-entry ${view === "farm" ? "active" : ""}`}
        onClick={() => onView("farm")}
      >
        🚜 设备农场
      </button>
      <div className="sidebar-section-title">
        设备 ({devices.length})
        <span className={`adb-pill ${adb?.available ? "ok" : "bad"}`}>
          adb {adb?.available ? "在线" : "离线"}
        </span>
      </div>
      <ul className="device-list">
        {devices.map((d) => (
          <li
            key={d.serial}
            className={`device-item ${d.serial === selected && view === "device" ? "active" : ""}`}
            onClick={() => onSelect(d.serial)}
          >
            <div className="device-name">{d.model || d.serial}</div>
            <div className="device-meta">
              <span className={`state state-${d.state}`}>{d.state}</span>
              <span className="conn">{d.connection.toUpperCase()}</span>
            </div>
          </li>
        ))}
        {devices.length === 0 && <li className="device-empty">未检测到设备</li>}
      </ul>
      <div className="sidebar-footer">
        <button className="settings-btn" onClick={onOpenSettings}>
          ⚙ 设置
        </button>
      </div>
    </aside>
  );
}

function DevicePane({
  device,
  tab,
  onTab,
}: {
  device: DeviceSummary;
  tab: TabId;
  onTab: (t: TabId) => void;
}) {
  const usable = device.state === "device";
  return (
    <>
      <header className="device-header">
        <h1>{device.model || device.serial}</h1>
        <code>{device.serial}</code>
      </header>
      <nav className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`tab ${t.id === tab ? "active" : ""}`}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <section className="tab-body">
        {!usable && device.state === "unauthorized" && (
          <div className="notice warn">
            设备未授权:请在手机上勾选「始终允许此电脑调试」。
          </div>
        )}
        {tab === "info" && <InfoTab device={device} />}
        {tab === "mirror" && <MirrorTab serial={device.serial} enabled={usable} />}
        {tab === "files" && <FilesTab serial={device.serial} enabled={usable} />}
        {tab === "apps" && <AppsTab serial={device.serial} enabled={usable} />}
        {tab === "debug" && <DebugTab serial={device.serial} enabled={usable} />}
        {tab === "modules" && <ModulesTab serial={device.serial} enabled={usable} />}
        {tab === "downloader" && <DownloaderTab serial={device.serial} />}
        {tab === "flash" && <FlashTab serial={device.serial} />}
        {tab === "termux" && <TermuxTab serial={device.serial} enabled={usable} />}
        {tab === "advanced" && <AdvancedTab serial={device.serial} />}
      </section>
    </>
  );
}

function GroupPane({ devices }: { devices: DeviceSummary[] }) {
  return (
    <>
      <header className="device-header">
        <h1>群控网格</h1>
        <code>{devices.filter((d) => d.state === "device").length} 台可用</code>
      </header>
      <section className="tab-body">
        <GroupTab devices={devices} />
      </section>
    </>
  );
}

function FarmPane({ devices }: { devices: DeviceSummary[] }) {
  return (
    <>
      <header className="device-header">
        <h1>设备农场</h1>
        <code>{devices.filter((d) => d.state === "device").length} 台在线</code>
      </header>
      <section className="tab-body">
        <FarmTab devices={devices} />
      </section>
    </>
  );
}

function AdbWarning({ adb }: { adb: AdbStatus | null }) {
  return (
    <div className="notice error">
      <strong>未找到 adb。</strong>{" "}
      请安装 Android platform-tools,或设置环境变量{" "}
      <code>ANDROIDCONTROL_ADB</code> 指向 adb 路径。
      {adb?.error && <div className="mono small">{adb.error}</div>}
    </div>
  );
}

function EmptyState({ hasDevices }: { hasDevices: boolean }) {
  return (
    <div className="empty">
      <div className="empty-icon">📱</div>
      <p>{hasDevices ? "请选择一台设备" : "请用 USB 连接安卓设备并开启 USB 调试"}</p>
    </div>
  );
}

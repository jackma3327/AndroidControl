import { useCallback, useEffect, useState } from "react";

import type { AiConfig, DependencyReport, DependencyStatus, OsKey } from "../shared/types.js";

const OS_LABEL: Record<OsKey, string> = {
  mac: "macOS",
  win: "Windows",
  linux: "Linux",
  other: "当前系统",
};

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const [report, setReport] = useState<DependencyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    setLoading(true);
    setError(null);
    window.api.deps
      .check()
      .then(setReport)
      .catch((e: unknown) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  // Close on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2>设置</h2>
          <button className="modal-close" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </header>

        <div className="modal-body">
          <section className="panel">
            <div className="toolbar" style={{ justifyContent: "space-between" }}>
              <h3 style={{ margin: 0 }}>外部依赖检测</h3>
              <button onClick={check} disabled={loading}>
                {loading ? "检测中…" : "重新检测"}
              </button>
            </div>
            <p className="muted small">
              本工具通过这些外部命令工作:adb(核心)、fastboot(刷机)、scrcpy-server(镜像)。
              解析顺序:环境变量覆盖 → 随包/仓库 <code>resources/bin</code> → PATH。
            </p>

            {error && <div className="notice error">{error}</div>}

            {report?.deps.map((d) => (
              <DepRow key={d.id} dep={d} os={report.os} />
            ))}
          </section>

          <section className="panel">
            <h3>环境变量覆盖(高级)</h3>
            <p className="muted small">
              想用自定义路径/版本时,可在启动前设置以下环境变量,优先级最高:
            </p>
            <ul className="env-list mono small">
              <li>
                <code>ANDROIDCONTROL_ADB</code> — adb 可执行文件路径
              </li>
              <li>
                <code>ANDROIDCONTROL_FASTBOOT</code> — fastboot 可执行文件路径
              </li>
              <li>
                <code>SCRCPY_SERVER_JAR</code> — scrcpy-server 二进制路径
              </li>
              <li>
                <code>SCRCPY_SERVER_VERSION</code> — 与上面二进制严格一致的版本(默认 2.4)
              </li>
            </ul>
          </section>

          <AiSettings />

          <section className="panel">
            <h3>关于</h3>
            <p className="muted small">
              AndroidControl — 面向 PC 的 Android 设备管理与群控工作台。
              检测到的系统:{OS_LABEL[report?.os ?? "other"]}。
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

function AiSettings() {
  const [cfg, setCfg] = useState<AiConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void window.api.ai.getConfig().then(setCfg);
  }, []);

  const update = (patch: Partial<AiConfig>) => {
    setSaved(false);
    setCfg((c) => (c ? { ...c, ...patch } : c));
  };

  const save = async () => {
    if (!cfg) return;
    setSaving(true);
    try {
      setCfg(await window.api.ai.setConfig(cfg));
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  if (!cfg) return null;
  return (
    <section className="panel">
      <h3>AI 自动化(自主目标循环)</h3>
      <p className="muted small">
        在「镜像」标签里输入目标,AI 会反复截图 → 决策 → 点击/滑动/输入,直到完成。
        兼容任意 OpenAI 格式的视觉模型(官方、自建或中转)。Key 以明文保存在本机配置中。
      </p>
      <div className="form-grid">
        <label className="form-row">
          <span>接口地址(baseUrl)</span>
          <input
            value={cfg.baseUrl}
            placeholder="https://api.openai.com/v1"
            spellCheck={false}
            onChange={(e) => update({ baseUrl: e.target.value })}
          />
        </label>
        <label className="form-row">
          <span>API Key</span>
          <input
            type="password"
            value={cfg.apiKey}
            placeholder="sk-…"
            spellCheck={false}
            onChange={(e) => update({ apiKey: e.target.value })}
          />
        </label>
        <label className="form-row">
          <span>模型(需支持图片)</span>
          <input
            value={cfg.model}
            placeholder="gpt-4o"
            spellCheck={false}
            onChange={(e) => update({ model: e.target.value })}
          />
        </label>
        <label className="form-row">
          <span>最大步数</span>
          <input
            type="number"
            min={1}
            max={100}
            value={cfg.maxSteps}
            onChange={(e) => update({ maxSteps: Number(e.target.value) })}
          />
        </label>
      </div>
      <div className="toolbar">
        <button className="primary" onClick={() => void save()} disabled={saving}>
          {saving ? "保存中…" : "保存"}
        </button>
        {saved && <span className="muted small">已保存 ✓</span>}
      </div>
    </section>
  );
}

function DepRow({ dep, os }: { dep: DependencyStatus; os: OsKey }) {
  const cmd = os === "other" ? dep.install.mac : dep.install[os];
  return (
    <div className={`dep-row ${dep.found ? "ok" : dep.required ? "bad" : "warn"}`}>
      <div className="dep-head">
        <span className="dep-name">{dep.label}</span>
        <span className={`badge ${dep.found ? "ok" : "bad"}`}>
          {dep.found ? "已就绪" : dep.required ? "缺失(必需)" : "未配置(可选)"}
        </span>
      </div>
      {dep.version && <div className="dep-line mono small">版本:{dep.version}</div>}
      {dep.path && <div className="dep-line mono small">路径:{dep.path}</div>}
      {dep.detail && <div className="dep-line muted small">{dep.detail}</div>}
      {!dep.found && (
        <div className="dep-install">
          <span className="muted small">安装指导:</span>
          <code className="dep-cmd mono small">{cmd}</code>
          <button className="link" onClick={() => void navigator.clipboard.writeText(cmd)}>
            复制
          </button>
        </div>
      )}
    </div>
  );
}

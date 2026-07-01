import { useCallback, useEffect, useState } from "react";

import type { AiConfig, AiConnectionTestResult, DependencyReport, DependencyStatus, OsKey } from "../shared/types.js";

const OS_LABEL: Record<OsKey, string> = {
  mac: "macOS",
  win: "Windows",
  linux: "Linux",
  other: "当前系统",
};

type SettingsTab = "deps" | "ai" | "about";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "deps", label: "依赖检测" },
  { id: "ai", label: "AI 设置" },
  { id: "about", label: "关于" },
];

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<SettingsTab>("deps");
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
          <nav className="tabs">
            {TABS.map((t) => (
              <button key={t.id} className={`tab ${t.id === tab ? "active" : ""}`} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>

          <div className="tab-body">
            {tab === "deps" && <DepsTab report={report} loading={loading} error={error} onRecheck={check} />}
            {tab === "ai" && <AiSettingsTab />}
            {tab === "about" && <AboutTab os={report?.os ?? "other"} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function DepsTab({
  report,
  loading,
  error,
  onRecheck,
}: {
  report: DependencyReport | null;
  loading: boolean;
  error: string | null;
  onRecheck: () => void;
}) {
  return (
    <>
      <section className="panel">
        <div className="toolbar" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>外部依赖检测</h3>
          <button onClick={onRecheck} disabled={loading}>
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
        <p className="muted small">想用自定义路径/版本时,可在启动前设置以下环境变量,优先级最高:</p>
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
    </>
  );
}

function AboutTab({ os }: { os: OsKey }) {
  return (
    <section className="panel">
      <h3>关于</h3>
      <p className="muted small">
        AndroidControl — 面向 PC 的 Android 设备管理与群控工作台。检测到的系统:{OS_LABEL[os]}。
      </p>
    </section>
  );
}

// --- AI 设置 ----------------------------------------------------------------

interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  visionCapable: boolean;
  /** Shown under the picker when this preset is selected. */
  note?: string;
}

const PROVIDERS: ProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    visionCapable: false,
    note:
      "DeepSeek 官方 API 目前是纯文本模型,不支持图片输入——已自动关闭截图,agent 完全依靠下方 Portal 无障碍树" +
      "来判断界面。某个页面读不到树(游戏/WebView/自绘界面)时,这个 provider 在那一页就没法操作。" +
      "「测试连接」拿到的模型列表里如果有带推理/思考能力的变体,不建议在这里选——推理模型会把 token 大量花在看不见的" +
      "思考过程上,容易把 JSON 答案截断,选朴素的 deepseek-chat 更稳。",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o",
    visionCapable: true,
  },
  {
    id: "custom",
    label: "自定义(OpenAI 兼容)",
    baseUrl: "",
    defaultModel: "",
    visionCapable: true,
  },
];

/** Infer which preset a saved config matches, by baseUrl; anything else is "custom". */
function inferProviderId(baseUrl: string): string {
  return PROVIDERS.find((p) => p.id !== "custom" && p.baseUrl === baseUrl)?.id ?? "custom";
}

function AiSettingsTab() {
  const [cfg, setCfg] = useState<AiConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(null);
  const [models, setModels] = useState<string[]>([]);

  useEffect(() => {
    void window.api.ai.getConfig().then(setCfg);
  }, []);

  const update = (patch: Partial<AiConfig>) => {
    setSaved(false);
    setTestResult(null);
    setCfg((c) => (c ? { ...c, ...patch } : c));
  };

  const providerId = cfg ? inferProviderId(cfg.baseUrl) : "custom";
  const preset = PROVIDERS.find((p) => p.id === providerId);

  // For a NAMED preset, visionCapable is a fact about the endpoint, not a
  // per-user setting — never trust whatever happens to be sitting in `cfg`
  // for it (e.g. a stale value from before this field existed, or from
  // switching providers by editing baseUrl by hand instead of clicking a
  // preset button). Only "custom" lets the stored/edited value stand.
  const effectiveCfg: AiConfig | null =
    cfg && preset && preset.id !== "custom" ? { ...cfg, visionCapable: preset.visionCapable } : cfg;

  const selectProvider = (id: string) => {
    const next = PROVIDERS.find((p) => p.id === id);
    if (!next || next.id === "custom") return; // "custom" = leave whatever is already filled in alone.
    update({ baseUrl: next.baseUrl, model: next.defaultModel, visionCapable: next.visionCapable });
    setModels([]);
  };

  const test = async () => {
    if (!effectiveCfg) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.api.ai.testConnection(effectiveCfg);
      setTestResult(result);
      if (result.ok && result.models?.length) setModels(result.models);
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!effectiveCfg) return;
    setSaving(true);
    try {
      setCfg(await window.api.ai.setConfig(effectiveCfg));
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
        在「镜像」标签里输入目标,AI 会反复读取界面(截图和/或 Portal 无障碍树)→ 决策 → 点击/滑动/输入,直到完成。
        兼容任意 OpenAI 格式接口(官方、自建或中转)。Key 以明文保存在本机配置中。
      </p>

      <div className="seg">
        {PROVIDERS.map((p) => (
          <button
            key={p.id}
            className={`seg-btn ${providerId === p.id ? "on" : ""}`}
            onClick={() => selectProvider(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>
      {preset?.note && <p className="notice info small">{preset.note}</p>}

      <div className="form-grid">
        <label className="form-row">
          <span>接口地址(baseUrl)</span>
          <input
            value={cfg.baseUrl}
            placeholder="https://api.deepseek.com/v1"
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
          <span>模型{models.length > 0 ? "(测试连接后可选,来自接口的真实列表)" : ""}</span>
          {models.length > 0 ? (
            <select value={cfg.model} onChange={(e) => update({ model: e.target.value })}>
              {!models.includes(cfg.model) && <option value={cfg.model}>{cfg.model}</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={cfg.model}
              placeholder="deepseek-chat"
              spellCheck={false}
              onChange={(e) => update({ model: e.target.value })}
            />
          )}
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
        {providerId === "custom" && (
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={cfg.visionCapable}
              onChange={(e) => update({ visionCapable: e.target.checked })}
            />
            模型支持图片输入(视觉模型)——关闭则完全依赖 Portal 无障碍树,不发送截图
          </label>
        )}
      </div>

      <div className="toolbar">
        <button onClick={() => void test()} disabled={testing || !cfg.baseUrl || !cfg.apiKey}>
          {testing ? "测试中…" : "测试连接"}
        </button>
        <button className="primary" onClick={() => void save()} disabled={saving}>
          {saving ? "保存中…" : "保存"}
        </button>
        {saved && <span className="muted small">已保存 ✓</span>}
      </div>

      {testResult && <div className={`notice ${testResult.ok ? "info" : "error"}`}>{testResult.message}</div>}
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

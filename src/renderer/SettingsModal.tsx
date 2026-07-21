import { useCallback, useEffect, useState } from "react";

import type {
  AiConfig,
  AiConnectionTestResult,
  AiModelConfig,
  DependencyReport,
  DependencyStatus,
  OsKey,
} from "../shared/types.js";

const OS_LABEL: Record<OsKey, string> = {
  mac: "macOS",
  win: "Windows",
  linux: "Linux",
  other: "当前系统",
};

type SettingsTab = "deps" | "ai" | "links" | "about";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "deps", label: "依赖检测" },
  { id: "ai", label: "AI 设置" },
  { id: "links", label: "常用链接" },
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
            {tab === "links" && <LinksTab />}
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

// --- 常用链接 ----------------------------------------------------------------

interface LinkItem {
  label: string;
  url: string;
  desc: string;
}

interface LinkGroup {
  title: string;
  items: LinkItem[];
}

const LINK_GROUPS: LinkGroup[] = [
  {
    title: "刷机 / Root 论坛",
    items: [
      { label: "XDA Developers", url: "https://xda-developers.com", desc: "全球最大的 Android 开发与刷机社区" },
      { label: "小米社区(MIUI 论坛)", url: "https://www.miui.com/forum.php", desc: "官方 ROM、解锁与 Root 讨论" },
      { label: "一加社区", url: "https://www.oneplus.com/cn/community", desc: "一加官方 ROM 与刷机专区" },
      { label: "花粉俱乐部", url: "https://www.huawei.com/cn/", desc: "华为官方社区(EMUI/HarmonyOS 讨论)" },
      { label: "酷安", url: "https://www.coolapk.com", desc: "国内活跃的 Android 玩机与应用分享社区" },
    ],
  },
  {
    title: "APK 免费下载站",
    items: [
      { label: "APKMirror", url: "https://www.apkmirror.com", desc: "官方 APK 镜像,校验签名,无广告捆绑" },
      { label: "APKPure", url: "https://apkpure.com", desc: "多版本 APK 与 XAPK 下载" },
      { label: "F-Droid", url: "https://f-droid.org", desc: "开源应用仓库,全部开源可审计" },
      { label: "Aptoide", url: "https://aptoide.com", desc: "第三方应用商店,多语言应用较全" },
    ],
  },
];

function LinksTab() {
  return (
    <section className="panel">
      <h3>常用链接</h3>
      <p className="muted small">点击在系统默认浏览器中打开。仅作为常用资源导航,内容由对应网站自行负责。</p>
      {LINK_GROUPS.map((group) => (
        <div className="link-group" key={group.title}>
          <h4>{group.title}</h4>
          {group.items.map((item) => (
            <div className="link-row" key={item.url}>
              <a href={item.url} target="_blank" rel="noreferrer">
                {item.label}
              </a>
              <span className="link-desc small">{item.desc}</span>
            </div>
          ))}
        </div>
      ))}
    </section>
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
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "Qwen/Qwen2.5-VL-72B-Instruct",
    visionCapable: true,
    note:
      "默认填入 Qwen2.5-VL-72B 视觉模型,可在硅基流动控制台生成 API Key。「测试连接」后可从下拉列表换成其他视觉模型" +
      "(名称含 VL/vision 的才支持图片输入,纯文本模型选了会和 DeepSeek 一样报错)。",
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

/** One endpoint's fields: provider picker, baseUrl/key/model, test-connection. Reused for both pipeline stages. */
function ModelFieldsPanel({
  title,
  value,
  onChange,
}: {
  title?: string;
  value: AiModelConfig;
  onChange: (patch: Partial<AiModelConfig>) => void;
}) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(null);
  const [models, setModels] = useState<string[]>([]);

  const providerId = inferProviderId(value.baseUrl);
  const preset = PROVIDERS.find((p) => p.id === providerId);

  // For a NAMED preset, visionCapable is a fact about the endpoint, not a
  // per-user setting — never trust whatever happens to be sitting in `value`
  // for it (e.g. a stale value from before this field existed, or from
  // switching providers by editing baseUrl by hand instead of clicking a
  // preset button). Only "custom" lets the stored/edited value stand.
  const effectiveValue: AiModelConfig =
    preset && preset.id !== "custom" ? { ...value, visionCapable: preset.visionCapable } : value;

  const change = (patch: Partial<AiModelConfig>) => {
    setTestResult(null);
    onChange(patch);
  };

  const selectProvider = (id: string) => {
    const next = PROVIDERS.find((p) => p.id === id);
    if (!next || next.id === "custom") return; // "custom" = leave whatever is already filled in alone.
    change({ baseUrl: next.baseUrl, model: next.defaultModel, visionCapable: next.visionCapable });
    setModels([]);
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.api.ai.testConnection(effectiveValue);
      setTestResult(result);
      if (result.ok && result.models?.length) setModels(result.models);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="ai-model-fields">
      {title && <h4>{title}</h4>}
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
            value={value.baseUrl}
            placeholder="https://api.deepseek.com/v1"
            spellCheck={false}
            onChange={(e) => change({ baseUrl: e.target.value })}
          />
        </label>
        <label className="form-row">
          <span>API Key</span>
          <input
            type="password"
            value={value.apiKey}
            placeholder="sk-…"
            spellCheck={false}
            onChange={(e) => change({ apiKey: e.target.value })}
          />
        </label>
        <label className="form-row">
          <span>模型{models.length > 0 ? "(测试连接后可选,来自接口的真实列表)" : ""}</span>
          {models.length > 0 ? (
            <select value={value.model} onChange={(e) => change({ model: e.target.value })}>
              {!models.includes(value.model) && <option value={value.model}>{value.model}</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={value.model}
              placeholder="deepseek-chat"
              spellCheck={false}
              onChange={(e) => change({ model: e.target.value })}
            />
          )}
        </label>
        {providerId === "custom" && (
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={value.visionCapable}
              onChange={(e) => change({ visionCapable: e.target.checked })}
            />
            模型支持图片输入(视觉模型)——关闭则完全依赖 Portal 无障碍树,不发送截图
          </label>
        )}
      </div>

      <div className="toolbar">
        <button onClick={() => void test()} disabled={testing || !value.baseUrl || !value.apiKey}>
          {testing ? "测试中…" : "测试连接"}
        </button>
      </div>
      {testResult && <div className={`notice ${testResult.ok ? "info" : "error"}`}>{testResult.message}</div>}
    </div>
  );
}

function AiSettingsTab() {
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

  const twoStage = cfg.mode === "twoStage";

  return (
    <section className="panel">
      <h3>AI 自动化(自主目标循环)</h3>
      <p className="muted small">
        在「镜像」标签里输入目标,AI 会反复读取界面(截图和/或 Portal 无障碍树)→ 决策 → 点击/滑动/输入,直到完成。
        兼容任意 OpenAI 格式接口(官方、自建或中转)。Key 以明文保存在本机配置中。
      </p>

      <div className="seg">
        <button className={`seg-btn ${!twoStage ? "on" : ""}`} onClick={() => update({ mode: "single" })}>
          单模型
        </button>
        <button className={`seg-btn ${twoStage ? "on" : ""}`} onClick={() => update({ mode: "twoStage" })}>
          双模型(视觉描述 + 决策)
        </button>
      </div>
      {twoStage && (
        <p className="notice info small">
          每一步先由下面「视觉描述模型」把截图翻译成文字描述棋盘/界面状态,再交给「决策模型」结合目标和历史决定下一步动作——
          决策模型完全不接收截图,即使它本身是纯文本模型(如 DeepSeek)也能操作没有无障碍树的自绘界面(游戏、WebView 等)。
          代价是每一步会多发一次网络请求,单步耗时会变长。
        </p>
      )}

      <ModelFieldsPanel
        title={twoStage ? "阶段一:视觉描述模型" : undefined}
        value={cfg}
        onChange={(patch) => update(patch)}
      />

      {twoStage && (
        <ModelFieldsPanel
          title="阶段二:决策模型"
          value={cfg.decision}
          onChange={(patch) => update({ decision: { ...cfg.decision, ...patch } })}
        />
      )}

      <div className="form-grid">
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

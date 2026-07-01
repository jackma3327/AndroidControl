import { useCallback, useEffect, useState } from "react";

import type { TermuxScriptSummary, TermuxStep } from "../../shared/types.js";
import { buildHermesDeepSeekConfigScript, buildHermesInstallScript } from "../termuxInstallers.js";
import { useStickyState } from "../useStickyState.js";

const DEFAULT_SCRIPT = [
  "# 这段会作为脚本推送到设备,并在 Termux 中用 bash 整体执行。",
  "# 前提:Termux 已安装(可在「高级 / Root」里一键部署)。",
  "# 运行前请把 Termux 停在一个空白命令行提示符上。",
  "pkg update -y",
  "# pkg install -y openssh",
].join("\n");

function stepIcon(status: TermuxStep["status"]): string {
  switch (status) {
    case "success":
      return "✓";
    case "error":
      return "✗";
    case "running":
      return "…";
    case "skipped":
      return "–";
    default:
      return "○";
  }
}

export function TermuxTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const [script, setScript] = useStickyState("termuxTab.script", DEFAULT_SCRIPT);
  const [waitSec, setWaitSec] = useStickyState("termuxTab.waitSec", 5);
  const [name, setName] = useStickyState("termuxTab.name", "");
  const [deepSeekKey, setDeepSeekKey] = useStickyState("termuxTab.deepSeekKey", "");
  const [deepSeekModel, setDeepSeekModel] = useStickyState("termuxTab.deepSeekModel", "deepseek-chat");
  const [deepSeekBaseUrl, setDeepSeekBaseUrl] = useStickyState(
    "termuxTab.deepSeekBaseUrl",
    "https://api.deepseek.com/v1",
  );
  const [saved, setSaved] = useState<TermuxScriptSummary[]>([]);
  const [steps, setSteps] = useState<TermuxStep[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // Stream per-step progress while a run is in flight.
  useEffect(() => window.api.termux.onRunProgress(setSteps), []);

  const refreshSaved = useCallback(() => {
    window.api.termux.scripts
      .list()
      .then(setSaved)
      .catch((e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => {
    refreshSaved();
  }, [refreshSaved]);

  if (!enabled) return <div className="muted">设备不可用,无法控制 Termux。</div>;

  const runScript = async (body: string, done?: string) => {
    setBusy(true);
    setError(null);
    setStatus(null);
    setSteps([]);
    try {
      const final = await window.api.termux.run({ serial, script: body, launchWaitSec: waitSec });
      setSteps(final);
      if (done) setStatus(done);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    await runScript(script);
  };

  const loadHermesInstaller = () => {
    setScript(buildHermesInstallScript());
    setName("hermes-agent-install");
    setStatus("已填入 Hermes Agent 自动安装脚本。");
  };

  const installHermes = async () => {
    const installer = buildHermesInstallScript();
    setScript(installer);
    setName("hermes-agent-install");
    await runScript(installer, "Hermes Agent 安装脚本已启动。请查看 Termux 输出确认 doctor 结果。");
  };

  const configureDeepSeek = async () => {
    const apiKey = deepSeekKey.trim();
    if (!apiKey) {
      setError("请先填写 DeepSeek API key。");
      return;
    }
    const body = buildHermesDeepSeekConfigScript({
      apiKey,
      model: deepSeekModel,
      baseUrl: deepSeekBaseUrl,
    });
    await runScript(body, "DeepSeek 配置脚本已启动。请查看 Termux 输出确认 doctor 结果。");
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("请先填写脚本名称再保存。");
      return;
    }
    setError(null);
    try {
      const s = await window.api.termux.scripts.save(trimmed, script);
      setStatus(`已保存脚本「${s.name}」`);
      refreshSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const loadScript = async (n: string) => {
    setError(null);
    try {
      setScript(await window.api.termux.scripts.load(n));
      setName(n);
      setStatus(`已加载脚本「${n}」`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeScript = async (n: string) => {
    if (!window.confirm(`删除已保存的脚本「${n}」?`)) return;
    setError(null);
    try {
      await window.api.termux.scripts.remove(n);
      setStatus(`已删除脚本「${n}」`);
      refreshSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="termux-tab">
      <section className="panel">
        <h3>Hermes Agent 自动安装</h3>
        <p className="muted small">
          复用下方 Termux 执行管道,自动切换可用源、下载 Hermes 源码包、安装 Android
          版 psutil 补丁并运行 <code>hermes doctor</code>。
        </p>
        <div className="toolbar">
          <button onClick={loadHermesInstaller} disabled={busy}>
            填入安装脚本
          </button>
          <button onClick={installHermes} disabled={busy}>
            {busy ? "执行中…" : "安装 Hermes Agent"}
          </button>
        </div>
      </section>

      <section className="panel">
        <h3>Hermes DeepSeek 配置</h3>
        <p className="muted small">
          将 key 写入 Hermes 的 <code>DEEPSEEK_API_KEY</code>,并把默认模型切到 DeepSeek。
        </p>
        <div className="toolbar">
          <input
            className="path-input"
            type="password"
            placeholder="DeepSeek API key"
            value={deepSeekKey}
            onChange={(e) => setDeepSeekKey(e.target.value)}
          />
          <input
            className="path-input"
            placeholder="模型"
            value={deepSeekModel}
            onChange={(e) => setDeepSeekModel(e.target.value)}
          />
          <input
            className="path-input"
            placeholder="Base URL"
            value={deepSeekBaseUrl}
            onChange={(e) => setDeepSeekBaseUrl(e.target.value)}
          />
          <button onClick={configureDeepSeek} disabled={busy || !deepSeekKey.trim()}>
            {busy ? "执行中…" : "配置 DeepSeek"}
          </button>
        </div>
      </section>

      <section className="panel">
        <h3>Termux 命令执行</h3>
        <p className="muted small">
          把下面的脚本推送到设备并在 Termux 中用 <code>bash</code> 整体执行(免 root)。
          通过模拟键入实现,所以运行前请确保 <strong>Termux 已安装、停在空白命令行</strong>。
          若命令没生效,通常是 Termux 还没就绪——加大下方「就绪等待」秒数后重试。
        </p>

        <textarea
          className="script-text termux-script"
          spellCheck={false}
          value={script}
          onChange={(e) => setScript(e.target.value)}
        />

        <div className="toolbar">
          <input
            className="path-input"
            placeholder="脚本名称(用于保存)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button onClick={save} disabled={!name.trim()}>
            保存脚本
          </button>
          <label className="termux-wait">
            就绪等待
            <input
              type="number"
              min={0}
              max={300}
              value={waitSec}
              onChange={(e) => setWaitSec(Number(e.target.value) || 0)}
            />
            秒
          </label>
          <button onClick={run} disabled={busy}>
            {busy ? "执行中…" : "在 Termux 运行"}
          </button>
        </div>

        {error && <div className="notice error">{error}</div>}
        {status && <div className="notice info">{status}</div>}

        {steps.length > 0 && (
          <ol className="termux-steps">
            {steps.map((s) => (
              <li key={s.id} className={`termux-step ${s.status}`}>
                <span className="termux-step-icon">{stepIcon(s.status)}</span>
                <span className="termux-step-label">{s.label}</span>
                {s.detail && <span className="termux-step-detail mono small">{s.detail}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="panel">
        <h3>已保存脚本 <span className="muted small">{saved.length} 个</span></h3>
        {saved.length === 0 ? (
          <div className="muted small">还没有保存的脚本。在上方填写名称后点「保存脚本」。</div>
        ) : (
          <ul className="app-list">
            {saved.map((s) => (
              <li key={s.name} className="app-row">
                <span className="pkg">{s.name}</span>
                <span className="toolbar">
                  <button className="link" onClick={() => loadScript(s.name)}>
                    加载
                  </button>
                  <button className="link danger" onClick={() => removeScript(s.name)}>
                    删除
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

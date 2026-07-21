import { useCallback, useEffect, useState } from "react";

import type { TermuxArtifactSpec, TermuxScriptSummary, TermuxStep } from "../../shared/types.js";
import type { TermuxBubbleCompanionStatus } from "../termuxBubbleStatus.js";
import { TERMUX_BUBBLE_COMPANIONS, getTermuxBubbleCompanionStatus } from "../termuxBubbleStatus.js";
import {
  HERMES_AGENT_TARBALL_URL,
  HERMES_REMOTE_TARBALL,
  TERMUX_BUBBLE_REMOTE_STAGED,
  TERMUX_BUBBLE_SCRIPT_URL,
  TERMUX_GUI_PACKAGE,
  buildHermesDeepSeekConfigScript,
  buildHermesBubbleInstallScript,
  buildHermesBubbleLaunchScript,
  buildHermesBubbleStopScript,
  buildHermesInstallScript,
  buildTermuxBubbleInstallScript,
  buildTermuxBubbleLaunchScript,
  buildTermuxBubbleStopScript,
} from "../termuxInstallers.js";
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
  const [hermesBubbleModel, setHermesBubbleModel] = useStickyState("termuxTab.hermesBubbleModel", "");
  const [bubbleApiKey, setBubbleApiKey] = useStickyState("termuxTab.bubbleApiKey", "");
  const [bubbleModel, setBubbleModel] = useStickyState("termuxTab.bubbleModel", "deepseek-chat");
  const [saved, setSaved] = useState<TermuxScriptSummary[]>([]);
  const [steps, setSteps] = useState<TermuxStep[]>([]);
  const [bubbleCompanions, setBubbleCompanions] = useState<TermuxBubbleCompanionStatus[] | null>(null);
  const [bubbleCheckBusy, setBubbleCheckBusy] = useState(false);
  const [bubbleCheckError, setBubbleCheckError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [permBusy, setPermBusy] = useState(false);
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

  const refreshBubbleCompanions = useCallback(async () => {
    if (!enabled) return;
    setBubbleCheckBusy(true);
    setBubbleCheckError(null);
    try {
      const apps = await window.api.apps.list(serial, false);
      setBubbleCompanions(getTermuxBubbleCompanionStatus(apps));
    } catch (e: unknown) {
      setBubbleCheckError(e instanceof Error ? e.message : String(e));
    } finally {
      setBubbleCheckBusy(false);
    }
  }, [enabled, serial]);

  useEffect(() => {
    void refreshBubbleCompanions();
  }, [refreshBubbleCompanions]);

  if (!enabled) return <div className="muted">设备不可用,无法控制 Termux。</div>;

  const runScript = async (
    body: string,
    done?: string,
    artifacts?: TermuxArtifactSpec[],
  ) => {
    setBusy(true);
    setError(null);
    setStatus(null);
    setSteps([]);
    try {
      const final = await window.api.termux.run({
        serial,
        script: body,
        launchWaitSec: waitSec,
        artifacts,
      });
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
    await runScript(installer, "Hermes Agent 安装脚本已启动。请查看 Termux 输出确认 doctor 结果。", [
      {
        url: HERMES_AGENT_TARBALL_URL,
        remotePath: HERMES_REMOTE_TARBALL,
      },
    ]);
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

  const loadHermesBubbleInstaller = () => {
    setScript(buildHermesBubbleInstallScript());
    setName("hermes-bubble-install");
    setStatus("已填入 Hermes Agent 浮窗安装脚本。");
  };

  const installHermesBubble = async () => {
    const installer = buildHermesBubbleInstallScript();
    setScript(installer);
    setName("hermes-bubble-install");
    await runScript(installer, "Hermes Agent 浮窗安装脚本已启动。完成后可直接启动 Hermes 浮窗。");
  };

  const launchHermesBubble = async () => {
    const body = buildHermesBubbleLaunchScript({ model: hermesBubbleModel });
    await runScript(body, "已请求在后台启动 Hermes Agent 浮窗。");
  };

  const stopHermesBubble = async () => {
    await runScript(buildHermesBubbleStopScript(), "已发送停止 Hermes Agent 浮窗的请求。");
  };

  const loadBubbleInstaller = () => {
    setScript(buildTermuxBubbleInstallScript());
    setName("termux-bubble-install");
    setStatus("已填入 Termux Bubble 安装脚本。");
  };

  const installBubble = async () => {
    const installer = buildTermuxBubbleInstallScript();
    setScript(installer);
    setName("termux-bubble-install");
    await runScript(
      installer,
      "Termux Bubble 安装脚本已启动。完成后记得安装 Termux:GUI / Termux:API 并授予悬浮窗权限。",
      [{ url: TERMUX_BUBBLE_SCRIPT_URL, remotePath: TERMUX_BUBBLE_REMOTE_STAGED }],
    );
  };

  const grantBubbleOverlayPermission = async () => {
    setPermBusy(true);
    setError(null);
    setStatus(null);
    try {
      const r = await window.api.shell.exec(serial, `appops set ${TERMUX_GUI_PACKAGE} SYSTEM_ALERT_WINDOW allow`);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `appops exit ${r.code}`);
      setStatus("已通过 adb 授予 Termux:GUI 悬浮窗权限(若 Termux:GUI 还没装,先完成安装再试一次)。");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPermBusy(false);
    }
  };

  const launchBubble = async () => {
    const apiKey = bubbleApiKey.trim();
    if (!apiKey) {
      setError("请先填写 DeepSeek API key。");
      return;
    }
    const body = buildTermuxBubbleLaunchScript({ apiKey, model: bubbleModel });
    await runScript(body, "已写入配置并请求在后台启动 Termux Bubble。查看手机上是否出现悬浮球 ⚡。");
  };

  const stopBubble = async () => {
    await runScript(buildTermuxBubbleStopScript(), "已发送停止 Termux Bubble 的请求。");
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
        <h3>Hermes Agent 浮窗</h3>
        <p className="muted small">
          使用同一套 Termux:GUI 悬浮窗,但输入会交给 <code>hermes --oneshot</code>;留空模型时使用 Hermes
          当前默认模型。
        </p>
        <div className="toolbar">
          <button onClick={loadHermesBubbleInstaller} disabled={busy}>
            填入安装脚本
          </button>
          <button onClick={installHermesBubble} disabled={busy}>
            {busy ? "执行中…" : "安装 Hermes 浮窗"}
          </button>
          <button onClick={grantBubbleOverlayPermission} disabled={permBusy}>
            {permBusy ? "授权中…" : "自动授予悬浮窗权限(ADB)"}
          </button>
        </div>
        <div className="toolbar">
          <input
            className="path-input"
            placeholder="模型(可选,留空使用 Hermes 默认)"
            value={hermesBubbleModel}
            onChange={(e) => setHermesBubbleModel(e.target.value)}
          />
          <button onClick={launchHermesBubble} disabled={busy}>
            {busy ? "执行中…" : "启动 Hermes 浮窗"}
          </button>
          <button onClick={stopHermesBubble} disabled={busy}>
            停止 Hermes 浮窗
          </button>
        </div>
      </section>

      <section className="panel">
        <h3>Termux Bubble 悬浮 AI 助手</h3>
        <p className="muted small">
          仿照{" "}
          <a href="https://github.com/ExTV/termux-bubble" target="_blank" rel="noreferrer">
            ExTV/termux-bubble
          </a>{" "}
          :在手机每个 App 上方悬浮一个可拖动的小球,点开后有剪贴板快捷动作(翻译/摘要/解释/纠错/回复)和一个
          <strong>可执行 shell 命令的 agentic 对话</strong>。纯 Termux + Termux:GUI 实现,不需要 root。
        </p>
        <p className="muted small">
          还需要手动安装 <strong>Termux:GUI</strong> 和 <strong>Termux:API</strong> 两个配套 App(GitHub release
          版,非 Play 商店版),并给 Termux:GUI 授予「显示在其他应用上层」权限——下面的按钮可以尝试通过 adb
          自动授权。
        </p>
        <div className="bubble-companion-row">
          <span className="muted small">配套 App</span>
          {(bubbleCompanions ??
            TERMUX_BUBBLE_COMPANIONS.map((app) => ({ ...app, installed: false }))).map((app) => (
            <span key={app.packageName} className={`badge ${app.installed ? "ok" : "bad"}`}>
              {app.installed ? "已安装" : "未安装"} {app.label}
            </span>
          ))}
          <button className="link" onClick={refreshBubbleCompanions} disabled={bubbleCheckBusy}>
            {bubbleCheckBusy ? "检测中…" : "重新检测"}
          </button>
        </div>
        {bubbleCheckError && <div className="notice warn">配套 App 检测失败:{bubbleCheckError}</div>}
        <div className="toolbar">
          <button onClick={loadBubbleInstaller} disabled={busy}>
            填入安装脚本
          </button>
          <button onClick={installBubble} disabled={busy}>
            {busy ? "执行中…" : "安装 Termux Bubble"}
          </button>
          <button onClick={grantBubbleOverlayPermission} disabled={permBusy}>
            {permBusy ? "授权中…" : "自动授予悬浮窗权限(ADB)"}
          </button>
        </div>
        <div className="toolbar">
          <input
            className="path-input"
            type="password"
            placeholder="DeepSeek API key"
            value={bubbleApiKey}
            onChange={(e) => setBubbleApiKey(e.target.value)}
          />
          <input
            className="path-input"
            placeholder="模型"
            value={bubbleModel}
            onChange={(e) => setBubbleModel(e.target.value)}
          />
          <button onClick={launchBubble} disabled={busy || !bubbleApiKey.trim()}>
            {busy ? "执行中…" : "配置并启动 Bubble"}
          </button>
          <button onClick={stopBubble} disabled={busy}>
            停止 Bubble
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

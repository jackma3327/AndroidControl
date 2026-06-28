import { useEffect, useState } from "react";

import type { PayloadManifest } from "../../main/services/payload/types.js";
import type { RootPhaseState, RootPlan, TermuxStep } from "../../shared/types.js";
import { formatBytes } from "../format.js";

export function AdvancedTab({ serial }: { serial: string }) {
  return (
    <div className="advanced">
      <div className="notice warn">
        ⚠️ 高级功能涉及刷机/Root,可能清空数据、失去保修甚至变砖。每个破坏性阶段都需逐步确认,
        本工具绝不自动锁回 Bootloader。
      </div>
      <RootWizard serial={serial} />
      <TermuxDeployPanel serial={serial} />
      <PayloadInspector />
      <ShellRunner serial={serial} />
    </div>
  );
}

function RootWizard({ serial }: { serial: string }) {
  const [plan, setPlan] = useState<RootPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const assess = async () => {
    setBusy(true);
    setError(null);
    setPlan(null);
    try {
      setPlan(await window.api.root.plan(serial));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const p = plan?.profile;

  return (
    <section className="panel">
      <h3>Root 向导(评估)</h3>
      <p className="muted small">
        检测机型/分区/锁状态并匹配配方,列出分阶段计划与风险。<strong>当前为只读评估</strong>:
        破坏性执行(解锁/刷写)的能力原语与 boot 镜像流水线将在后续里程碑接入后开放。
      </p>
      <div className="toolbar">
        <button onClick={assess} disabled={busy}>
          {busy ? "检测中…" : "检测设备并生成计划"}
        </button>
        {plan?.recipe && <span className="badge ok">配方:{plan.recipe.label}</span>}
        {plan && !plan.recipe && <span className="badge bad">无匹配配方</span>}
      </div>

      {error && <div className="notice error">{error}</div>}

      {p && (
        <>
          <div className="root-facts mono small">
            <span>{p.brand} · {p.model || p.device}</span>
            <span>Android {p.androidVersion} (SDK {p.sdk})</span>
            <span>分区 {p.bootPartition}{p.slotSuffix ? ` · A/B ${p.slotSuffix}` : ""}</span>
            <span>
              Bootloader{" "}
              {p.bootloaderLocked === undefined ? "未知" : p.bootloaderLocked ? "已锁" : "已解锁"}
            </span>
          </div>

          {plan!.warnings.length > 0 && (
            <ul className="root-warnings">
              {plan!.warnings.map((w, i) => (
                <li key={i}>⚠️ {w}</li>
              ))}
            </ul>
          )}

          <ol className="root-phases">
            {plan!.phases.map((ph) => (
              <RootPhaseRow key={ph.phase} phase={ph} />
            ))}
          </ol>

          {plan!.recipe && (
            <div className="root-notes">
              <div className="root-notes-title">{plan!.recipe.label} · 操作要点</div>
              <ol>
                {plan!.recipe.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function RootPhaseRow({ phase }: { phase: RootPhaseState }) {
  return (
    <li className="root-phase">
      <span className="root-phase-idx">{phaseIndex(phase.phase)}</span>
      <span className="root-phase-label">{phase.label}</span>
      {phase.destructive && <span className="badge bad">破坏性</span>}
    </li>
  );
}

const PHASE_ORDER = ["preflight", "unlock", "acquire", "patch", "backup", "flash", "verify"];
function phaseIndex(phase: string): number {
  return PHASE_ORDER.indexOf(phase) + 1;
}

const DEFAULT_TERMUX_SCRIPT = [
  "# 这段会作为脚本推送到设备,并在 Termux 中用 bash 整体执行。",
  "# 首次安装 Termux 后需等待 bootstrap 完成(下方可调等待秒数)。",
  "# 例:安装 openclaw —— 请替换为你的确切命令。",
  "pkg update -y && pkg upgrade -y",
  "# pkg install -y openclaw",
  "",
].join("\n");

function TermuxDeployPanel({ serial }: { serial: string }) {
  const [apkPath, setApkPath] = useState("");
  const [waitSec, setWaitSec] = useState(40);
  const [script, setScript] = useState(DEFAULT_TERMUX_SCRIPT);
  const [steps, setSteps] = useState<TermuxStep[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Stream per-step progress while a deploy is in flight.
  useEffect(() => window.api.termux.onProgress(setSteps), []);

  const deploy = async () => {
    setBusy(true);
    setError(null);
    setSteps([]);
    try {
      const final = await window.api.termux.deploy({
        serial,
        apkPath: apkPath.trim(),
        script,
        launchWaitSec: waitSec,
      });
      setSteps(final);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h3>一键部署 Termux + 执行脚本</h3>
      <p className="muted small">
        安装 Termux(请用 F-Droid/GitHub 版 APK,非 Play 商店)→ 推送脚本 → 启动 →
        等待首启 → 模拟键入 <code>bash</code> 运行。免 root 方案,首启等待为定时估计,
        命令丢失时可加大等待秒数后重试。
      </p>
      <div className="toolbar">
        <input
          className="path-input"
          placeholder="Termux APK 的本地绝对路径"
          value={apkPath}
          onChange={(e) => setApkPath(e.target.value)}
        />
        <label className="termux-wait">
          首启等待
          <input
            type="number"
            min={5}
            max={300}
            value={waitSec}
            onChange={(e) => setWaitSec(Number(e.target.value) || 0)}
          />
          秒
        </label>
        <button onClick={deploy} disabled={!apkPath.trim() || busy}>
          {busy ? "部署中…" : "开始部署"}
        </button>
      </div>
      <textarea
        className="script-text termux-script"
        spellCheck={false}
        value={script}
        onChange={(e) => setScript(e.target.value)}
      />

      {error && <div className="notice error">{error}</div>}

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
  );
}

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

function PayloadInspector() {
  const [path, setPath] = useState("");
  const [manifest, setManifest] = useState<PayloadManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const inspect = async () => {
    setBusy(true);
    setError(null);
    setManifest(null);
    try {
      setManifest(await window.api.payload.inspect(path.trim()));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h3>payload.bin 检查器</h3>
      <p className="muted small">
        判定全量 / 增量并列出分区(仅读取文件头与 manifest,不读取数据块)。
      </p>
      <div className="toolbar">
        <input
          className="path-input"
          placeholder="payload.bin 的绝对路径"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && inspect()}
        />
        <button onClick={inspect} disabled={!path.trim() || busy}>
          {busy ? "解析中…" : "检查"}
        </button>
      </div>

      {error && <div className="notice error">{error}</div>}

      {manifest && (
        <>
          <div className="payload-summary">
            <span className={`badge ${manifest.type === "full" ? "ok" : "bad"}`}>
              {manifest.type === "full" ? "全量 FULL" : "增量 INCREMENTAL"}
            </span>
            <span>block {manifest.blockSize}</span>
            {manifest.partialUpdate && <span className="tag">partial</span>}
            {manifest.legacyMonolithic && <span className="tag">legacy</span>}
          </div>
          <table className="file-table">
            <thead>
              <tr>
                <th>分区</th>
                <th className="num">大小</th>
                <th className="num">操作数</th>
                <th>类型</th>
                <th>类别</th>
              </tr>
            </thead>
            <tbody>
              {manifest.partitions.map((p) => (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td className="num">{formatBytes(p.sizeBytes)}</td>
                  <td className="num">{p.operationCount}</td>
                  <td className="mono small">{p.opTypes.join(", ")}</td>
                  <td>
                    <span className={`badge ${p.incremental ? "bad" : "ok"}`}>
                      {p.incremental ? "增量" : "全量"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function ShellRunner({ serial }: { serial: string }) {
  const [cmd, setCmd] = useState("getprop ro.product.model");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const r = await window.api.shell.exec(serial, cmd);
      setOutput((r.stdout || "") + (r.stderr ? `\n[stderr]\n${r.stderr}` : ""));
    } catch (e: unknown) {
      setOutput(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h3>ADB Shell</h3>
      <div className="toolbar">
        <input
          className="path-input mono"
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && run()}
        />
        <button onClick={run} disabled={busy}>
          运行
        </button>
      </div>
      {output && <pre className="shell-output">{output}</pre>}
    </section>
  );
}

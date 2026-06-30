import { useEffect, useState } from "react";

import type { PayloadManifest } from "../../main/services/payload/types.js";
import type { BootInspection, RootPhaseState, RootPlan, TermuxStep } from "../../shared/types.js";
import { formatBytes } from "../format.js";
import { useStickyState } from "../useStickyState.js";

export function AdvancedTab({ serial }: { serial: string }) {
  return (
    <div className="advanced">
      <div className="notice warn">
        ⚠️ 高级功能涉及刷机/Root,可能清空数据、失去保修甚至变砖。每个破坏性阶段都需逐步确认,
        本工具绝不自动锁回 Bootloader。
      </div>
      <RootWizard serial={serial} />
      <VisionPanel serial={serial} />
      <TermuxDeployPanel serial={serial} />
      <BootInspector />
      <PayloadInspector />
      <ShellRunner serial={serial} />
    </div>
  );
}

/** Parse "#rrggbb" or "r,g,b" into a ColorSpec channel triple. */
function parseColor(input: string): { r: number; g: number; b: number } | null {
  const hex = /^#?([0-9a-f]{6})$/i.exec(input.trim());
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  const parts = input.split(",").map((s) => Number(s.trim()));
  if (parts.length === 3 && parts.every((v) => Number.isFinite(v) && v >= 0 && v <= 255)) {
    return { r: parts[0]!, g: parts[1]!, b: parts[2]! };
  }
  return null;
}

function VisionPanel({ serial }: { serial: string }) {
  const [color, setColor] = useStickyState("vision.color", "#ff0000");
  const [tolerance, setTolerance] = useStickyState("vision.tolerance", 16);
  const [template, setTemplate] = useStickyState("vision.template", "");
  const [threshold, setThreshold] = useStickyState("vision.threshold", 0.9);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await fn());
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const findColor = () =>
    run(async () => {
      const c = parseColor(color);
      if (!c) throw new Error("颜色格式应为 #rrggbb 或 r,g,b");
      const p = await window.api.vision.findColor(serial, { ...c, tolerance });
      return p ? `找到颜色 @ (${p.x}, ${p.y})` : "未找到该颜色";
    });

  const findImage = () =>
    run(async () => {
      const m = await window.api.vision.findImage(serial, template.trim(), threshold);
      return m
        ? `找到图像 @ (${m.x}, ${m.y}) 中心 (${m.x + Math.round(m.width / 2)}, ${
            m.y + Math.round(m.height / 2)
          }) 相似度 ${m.score.toFixed(3)}`
        : "未达到阈值,未找到图像";
    });

  return (
    <section className="panel">
      <h3>找图找色</h3>
      <p className="muted small">
        对设备当前屏幕(原始 <code>screencap</code> RGBA)做纯像素匹配:按容差找色、
        按 SAD 相似度找 PNG 模板。返回的坐标为设备像素,可配合脚本点按。
      </p>
      <div className="toolbar">
        <input
          className="path-input vision-color"
          placeholder="#rrggbb 或 r,g,b"
          value={color}
          onChange={(e) => setColor(e.target.value)}
        />
        <label className="termux-wait">
          容差
          <input type="number" min={0} max={255} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value) || 0)} />
        </label>
        <button onClick={findColor} disabled={busy}>
          找色
        </button>
      </div>
      <div className="toolbar">
        <input
          className="path-input"
          placeholder="模板 PNG 的本地绝对路径"
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
        />
        <label className="termux-wait">
          阈值
          <input type="number" min={0} max={1} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value) || 0)} />
        </label>
        <button onClick={findImage} disabled={!template.trim() || busy}>
          找图
        </button>
      </div>

      {error && <div className="notice error">{error}</div>}
      {result && <div className="notice">{result}</div>}
    </section>
  );
}

const KIND_LABEL: Record<string, string> = {
  zip: "ZIP / 工厂包",
  payload: "OTA payload.bin",
  gzip: "gzip",
  xz: "xz",
  lz4: "lz4",
  tar: "tar",
  sparse: "Android sparse",
  bootimg: "boot 镜像",
  unknown: "未知",
};

function BootInspector() {
  const [path, setPath] = useStickyState("boot.path", "");
  const [info, setInfo] = useState<BootInspection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inspect = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      setInfo(await window.api.boot.inspect(path.trim()));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h3>Boot 镜像检查</h3>
      <p className="muted small">
        识别本地固件/镜像文件的容器类型(ZIP / payload / lz4…)、是否为原始 boot 镜像
        (ANDROID! 魔数),并计算 SHA-256 用于与固件源核对。
      </p>
      <div className="toolbar">
        <input
          className="path-input"
          placeholder="固件或 boot 镜像的本地绝对路径"
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
        <button onClick={inspect} disabled={!path.trim() || busy}>
          {busy ? "检查中…" : "检查"}
        </button>
      </div>

      {error && <div className="notice error">{error}</div>}

      {info && (
        <div className="root-facts mono small">
          <span>类型:{KIND_LABEL[info.kind] ?? info.kind}</span>
          <span>boot 镜像:{info.isBootImage ? "是" : "否"}</span>
          <span>大小:{formatBytes(info.size)}</span>
          <span>SHA-256:{info.sha256}</span>
        </div>
      )}
    </section>
  );
}

const CONFIRM_TEXT: Partial<Record<string, string>> = {
  unlock: "解锁 Bootloader 会清空设备全部数据(恢复出厂)。确定继续?",
  flash: "即将刷入修补后的 boot 镜像。确定继续?",
};

function RootWizard({ serial }: { serial: string }) {
  const [plan, setPlan] = useState<RootPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const [execPhases, setExecPhases] = useState<RootPhaseState[] | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);

  // Stream live phase progress + answer destructive-phase confirm prompts.
  useEffect(() => {
    const offProgress = window.api.root.onProgress(setExecPhases);
    const offConfirm = window.api.root.onConfirm((req) => {
      const msg = CONFIRM_TEXT[req.phase] ?? `确定执行阶段「${req.phase}」?`;
      window.api.root.respondConfirm(req.id, window.confirm(msg));
    });
    return () => {
      offProgress();
      offConfirm();
    };
  }, []);

  const assess = async () => {
    setBusy(true);
    setError(null);
    setPlan(null);
    setExecPhases(null);
    setOutcome(null);
    try {
      setPlan(await window.api.root.plan(serial));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const execute = async () => {
    if (!window.confirm("Root 为高风险操作,可能变砖、清空数据、失去保修。确认开始?")) return;
    setExecuting(true);
    setError(null);
    setOutcome(null);
    setExecPhases(null);
    try {
      const res = await window.api.root.execute(serial);
      setExecPhases(res.phases);
      setOutcome(
        res.outcome === "done"
          ? "✅ 完成:设备已 Root"
          : res.outcome === "recovered"
            ? "↩️ 失败已回滚:已刷回原始 boot"
            : "❌ 失败(详见各阶段)",
      );
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExecuting(false);
    }
  };

  const p = plan?.profile;
  const phases = execPhases ?? plan?.phases ?? [];

  return (
    <section className="panel">
      <h3>Root 向导</h3>
      <p className="muted small">
        检测机型/分区/锁状态并匹配配方,列出分阶段计划与风险。执行为<strong>分阶段确认</strong>的状态机,
        破坏性步骤逐步弹窗确认,失败自动回滚原始 boot。<strong>注意</strong>:Magisk 修补与固件源尚未配置时,
        流程会在「获取镜像/修补」阶段安全中止(不会刷写)。
      </p>
      <div className="toolbar">
        <button onClick={assess} disabled={busy || executing}>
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
            {phases.map((ph) => (
              <RootPhaseRow key={ph.phase} phase={ph} />
            ))}
          </ol>

          {plan!.recipe && (
            <div className="toolbar">
              <button className="root-exec-btn" onClick={execute} disabled={executing}>
                {executing ? "执行中…" : "执行 Root(高风险)"}
              </button>
              {outcome && <span className="root-outcome">{outcome}</span>}
            </div>
          )}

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

const STATUS_ICON: Record<RootPhaseState["status"], string> = {
  pending: "",
  running: "⏳",
  success: "✓",
  error: "✗",
  skipped: "—",
  "awaiting-confirm": "❓",
};

function RootPhaseRow({ phase }: { phase: RootPhaseState }) {
  return (
    <li className={`root-phase ${phase.status}`}>
      <span className="root-phase-idx">{phaseIndex(phase.phase)}</span>
      <span className="root-phase-label">{phase.label}</span>
      {phase.detail && <span className="root-phase-detail mono small">{phase.detail}</span>}
      {phase.destructive && <span className="badge bad">破坏性</span>}
      <span className="root-phase-status">{STATUS_ICON[phase.status]}</span>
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
  const [apkPath, setApkPath] = useStickyState("termux.apkPath", "");
  const [waitSec, setWaitSec] = useStickyState("termux.waitSec", 40);
  const [script, setScript] = useStickyState("termux.deployScript", DEFAULT_TERMUX_SCRIPT);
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
  const [path, setPath] = useStickyState("payload.path", "");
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
  const [cmd, setCmd] = useStickyState(`shell.cmd:${serial}`, "getprop ro.product.model");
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

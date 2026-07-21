import { useEffect, useRef } from "react";

import type { AiConfigStatus } from "../../shared/types.js";
import type { AiBeforeExecuteResult, AiLogEntry } from "../automation/aiAgent.js";

export type AiPortalStatus = { state: "unknown" | "ok" | "warn" | "bad"; text: string };

export type AiPendingConfirm = {
  step: number;
  actionText: string;
  riskText: string | null;
  resolve: (result: AiBeforeExecuteResult) => void;
};

export interface AiRunRecord {
  id: number;
  title: string;
  provider: string;
  model: string;
  entries: AiLogEntry[];
}

export function DeviceLogPanel({
  running,
  pid,
  packageName,
  filter,
  onlyHttp,
  lines,
  error,
  onPackageNameChange,
  onFilterChange,
  onOnlyHttpChange,
  onStart,
  onStop,
  onClear,
}: {
  running: boolean;
  pid: number | null;
  packageName: string;
  filter: string;
  onlyHttp: boolean;
  lines: string[];
  error: string | null;
  onPackageNameChange: (value: string) => void;
  onFilterChange: (value: string) => void;
  onOnlyHttpChange: (value: boolean) => void;
  onStart: () => void | Promise<void>;
  onStop: () => void;
  onClear: () => void;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const needle = filter.trim().toLowerCase();
  const visible = lines.filter((line) => {
    if (onlyHttp && !line.includes("[TireApi]")) return false;
    return !needle || line.toLowerCase().includes(needle);
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [visible.length]);

  return (
    <div className="mirror-side device-log-panel">
      <div className="device-log-controls">
        <input
          className="device-log-package"
          value={packageName}
          onChange={(e) => onPackageNameChange(e.target.value)}
          disabled={running}
          spellCheck={false}
          aria-label="应用包名"
          title="只采集该应用当前进程的日志"
        />
        {running ? (
          <button className="btn rec on" onClick={onStop}>■ 停止</button>
        ) : (
          <button className="btn primary" onClick={() => void onStart()}>▶ 开始</button>
        )}
        <button className="btn" onClick={onClear} disabled={lines.length === 0}>清空</button>
      </div>
      <div className="device-log-filter-row">
        <span className={`ai-status-pill ${running ? "ok" : "warn"}`}>
          {running ? `实时采集中 · PID ${pid ?? "-"}` : "未采集"}
        </span>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={onlyHttp}
            onChange={(e) => onOnlyHttpChange(e.target.checked)}
          />
          仅请求/响应
        </label>
        <input
          className="device-log-filter"
          value={filter}
          onChange={(e) => onFilterChange(e.target.value)}
          placeholder="筛选 URL、状态码或异常"
          spellCheck={false}
        />
      </div>
      {error && <div className="device-log-error">{error}</div>}
      <div className="device-log-output">
        {visible.length === 0 ? (
          <div className="muted small">
            {running
              ? onlyHttp
                ? "等待 APK 发出请求。旧版本 APK 没有 [TireApi] 埋点时，请关闭“仅请求/响应”查看原始日志。"
                : "等待应用日志…"
              : "先打开手机应用，再点击“开始”。"}
          </div>
        ) : (
          visible.map((line, index) => (
            <div
              key={`${index}-${line}`}
              className={`device-log-line ${
                /\[TireApi\].*(ERROR|TIMEOUT)|Exception|error/i.test(line)
                  ? "error"
                  : /\[TireApi\].*RESPONSE.*\s2\d\d\s/.test(line)
                    ? "success"
                    : /\[TireApi\].*REQUEST/.test(line)
                      ? "request"
                      : ""
              }`}
            >
              {line}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}

const ORIENTATION_OPTIONS: { value: number; label: string }[] = [
  { value: -1, label: "自动(不锁定)" },
  { value: 0, label: "锁定 0°" },
  { value: 1, label: "锁定 90°" },
  { value: 2, label: "锁定 180°" },
  { value: 3, label: "锁定 270°" },
];

export function MirrorSettingsPanel({
  maxSize,
  maxFps,
  bitrateM,
  lockOrientation,
  stayAwake,
  live,
  onMaxSizeChange,
  onMaxFpsChange,
  onBitrateChange,
  onLockOrientationChange,
  onStayAwakeChange,
  onApplyRestart,
}: {
  maxSize: number;
  maxFps: number;
  bitrateM: number;
  lockOrientation: number;
  stayAwake: boolean;
  live: boolean;
  onMaxSizeChange: (value: number) => void;
  onMaxFpsChange: (value: number) => void;
  onBitrateChange: (value: number) => void;
  onLockOrientationChange: (value: number) => void;
  onStayAwakeChange: (value: boolean) => void;
  onApplyRestart: () => void;
}) {
  return (
    <div className="mirror-settings">
      <SliderRow
        label="分辨率"
        min={0}
        max={2560}
        step={80}
        value={maxSize}
        onChange={onMaxSizeChange}
        fmt={(v) => (v === 0 ? "原始" : `${v}px`)}
        hint="0 为原始分辨率,降低可减少延迟"
      />
      <SliderRow
        label="帧率"
        min={0}
        max={120}
        step={5}
        value={maxFps}
        onChange={onMaxFpsChange}
        fmt={(v) => (v === 0 ? "不限" : `${v} fps`)}
        hint="0 为不限制,降低可减少 CPU 占用"
      />
      <SliderRow
        label="视频码率"
        min={1}
        max={20}
        step={1}
        value={bitrateM}
        onChange={onBitrateChange}
        fmt={(v) => `${v} Mbps`}
        hint="越高画面越清晰,但延迟越大"
      />
      <div className="settings-row">
        <span className="settings-label">初始旋转</span>
        <select
          className="macro-select"
          value={lockOrientation}
          onChange={(e) => onLockOrientationChange(Number(e.target.value))}
        >
          {ORIENTATION_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <label className="settings-check">
          <input type="checkbox" checked={stayAwake} onChange={(e) => onStayAwakeChange(e.target.checked)} />
          保持唤醒
        </label>
        <div className="spacer" />
        <span className="muted small">改动在下次「开始镜像」生效</span>
        {live && (
          <button className="btn primary" onClick={onApplyRestart}>
            应用并重启
          </button>
        )}
      </div>
    </div>
  );
}

export function AiPanel({
  live,
  aiGoal,
  aiRunning,
  aiLog,
  aiRuns,
  activeRunId,
  aiConfigStatus,
  aiPortalStatus,
  aiConfirmEachStep,
  aiConfirmPermissionRisk,
  aiPendingConfirm,
  onGoalChange,
  onRun,
  onStop,
  onSelectRun,
  onConfirmEachStepChange,
  onConfirmPermissionRiskChange,
  onResolveConfirm,
  providerLabel,
  formatLogEntry,
}: {
  live: boolean;
  aiGoal: string;
  aiRunning: boolean;
  aiLog: AiLogEntry[];
  aiRuns: AiRunRecord[];
  activeRunId: number | null;
  aiConfigStatus: AiConfigStatus | null;
  aiPortalStatus: AiPortalStatus;
  aiConfirmEachStep: boolean;
  aiConfirmPermissionRisk: boolean;
  aiPendingConfirm: AiPendingConfirm | null;
  onGoalChange: (value: string) => void;
  onRun: () => void | Promise<void>;
  onStop: () => void;
  onSelectRun: (id: number) => void;
  onConfirmEachStepChange: (value: boolean) => void;
  onConfirmPermissionRiskChange: (value: boolean) => void;
  onResolveConfirm: (result: AiBeforeExecuteResult) => void;
  providerLabel: (config: Pick<AiConfigStatus, "baseUrl">) => string;
  formatLogEntry: (entry: AiLogEntry) => string;
}) {
  return (
    <div className="mirror-side">
      <div className="ai-status-row">
        <span className={`ai-status-pill ${aiConfigStatus?.hasApiKey ? "ok" : "warn"}`}>
          {aiConfigStatus ? `${providerLabel(aiConfigStatus)} · ${aiConfigStatus.model || "未填写模型"}` : "模型读取中"}
        </span>
        <span className={`ai-status-pill ${aiConfigStatus?.visionCapable ? "ok" : "warn"}`}>
          {aiConfigStatus ? (aiConfigStatus.visionCapable ? "视觉模型" : "文本模型") : "能力读取中"}
        </span>
        {aiConfigStatus?.mode === "twoStage" && (
          <span className={`ai-status-pill ${aiConfigStatus.decision.hasApiKey ? "ok" : "warn"}`}>
            双模型 · 决策:{providerLabel(aiConfigStatus.decision)} · {aiConfigStatus.decision.model || "未填写模型"}
          </span>
        )}
        <span className={`ai-status-pill ${aiPortalStatus.state}`}>{aiPortalStatus.text}</span>
        <label className="settings-check ai-step-check" title="每一步执行前都弹出确认">
          <input
            type="checkbox"
            checked={aiConfirmEachStep}
            onChange={(e) => onConfirmEachStepChange(e.target.checked)}
            disabled={aiRunning}
          />
          单步确认
        </label>
        <label className="settings-check ai-step-check" title="授权/允许类风险是否需要确认">
          <input
            type="checkbox"
            checked={aiConfirmPermissionRisk}
            onChange={(e) => onConfirmPermissionRiskChange(e.target.checked)}
            disabled={aiRunning}
          />
          授权确认
        </label>
      </div>
      <div className="ai-input-row">
        <input
          className="ai-goal"
          placeholder="描述目标,如:打开设置并关闭蓝牙"
          value={aiGoal}
          spellCheck={false}
          onChange={(e) => onGoalChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !aiRunning && live && aiGoal.trim()) void onRun();
          }}
          disabled={aiRunning}
        />
        {aiRunning ? (
          <button className="btn rec on" onClick={onStop}>
            ■ 停止
          </button>
        ) : (
          <button className="btn primary" onClick={() => void onRun()} disabled={!live || !aiGoal.trim()}>
            ▶ 执行
          </button>
        )}
      </div>
      {aiRuns.length > 0 && (
        <div className="ai-history-row">
          <span className="muted small">最近运行</span>
          <select
            className="macro-select"
            value={activeRunId ?? aiRuns[0]?.id ?? ""}
            disabled={aiRunning}
            onChange={(e) => onSelectRun(Number(e.target.value))}
          >
            {aiRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {run.title} · {run.provider}/{run.model}
              </option>
            ))}
          </select>
        </div>
      )}
      {aiPendingConfirm && (
        <div className="ai-confirm">
          <div className="ai-confirm-text">
            {aiPendingConfirm.riskText && <strong>{aiPendingConfirm.riskText}</strong>}
            <span>
              第 {aiPendingConfirm.step} 步将执行:{aiPendingConfirm.actionText}
            </span>
          </div>
          <div className="toolbar">
            <button className="btn" onClick={() => onResolveConfirm("stop")}>
              停止
            </button>
            <button className="btn primary" onClick={() => onResolveConfirm("execute")}>
              继续
            </button>
          </div>
        </div>
      )}
      <div className="ai-log">
        {aiLog.length === 0 ? (
          <div className="muted small">还没有执行记录。填写目标后点「▶ 执行」。</div>
        ) : (
          aiLog.map((entry, i) => (
            <div key={i} className={`ai-log-line ${entry.kind}`}>
              {formatLogEntry(entry)}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function ExportPanel({
  live,
  exportKeyword,
  exportMaxScrolls,
  exportStopAfter,
  exportRunning,
  exportLog,
  exportPreviewText,
  onKeywordChange,
  onMaxScrollsChange,
  onStopAfterChange,
  onRun,
  onStop,
  onCopyPreview,
}: {
  live: boolean;
  exportKeyword: string;
  exportMaxScrolls: number;
  exportStopAfter: number;
  exportRunning: boolean;
  exportLog: string[];
  exportPreviewText: string;
  onKeywordChange: (value: string) => void;
  onMaxScrollsChange: (value: number) => void;
  onStopAfterChange: (value: number) => void;
  onRun: () => void | Promise<void>;
  onStop: () => void;
  onCopyPreview: () => void | Promise<void>;
}) {
  return (
    <div className="mirror-side">
      <div className="export-input-row">
        <input
          className="ai-goal"
          placeholder="关键词过滤(可选,留空收集全部文字)"
          value={exportKeyword}
          spellCheck={false}
          onChange={(e) => onKeywordChange(e.target.value)}
          disabled={exportRunning}
        />
        <label className="termux-wait">
          最多滚动
          <input
            type="number"
            min={1}
            max={200}
            value={exportMaxScrolls}
            onChange={(e) => onMaxScrollsChange(Number(e.target.value) || 1)}
            disabled={exportRunning}
          />
          屏
        </label>
        <label className="termux-wait">
          连续
          <input
            type="number"
            min={1}
            max={20}
            value={exportStopAfter}
            onChange={(e) => onStopAfterChange(Number(e.target.value) || 1)}
            disabled={exportRunning}
          />
          屏无新内容则停
        </label>
        {exportRunning ? (
          <button className="btn rec on" onClick={onStop}>
            ■ 停止
          </button>
        ) : (
          <button className="btn primary" onClick={() => void onRun()} disabled={!live}>
            ▶ 开始
          </button>
        )}
      </div>
      <div className="ai-log">
        {exportLog.length === 0 ? (
          <div className="muted small">
            还没有开始。会持续向下滚动、收集屏幕上的文字(不经过大模型),完成后弹出保存对话框导出为文件。
          </div>
        ) : (
          exportLog.map((line, i) => (
            <div key={i} className="ai-log-line info">
              {line}
            </div>
          ))
        )}
      </div>
      {exportPreviewText && (
        <div className="export-preview-block">
          <div className="export-preview-head">
            <span className="muted small">采集预览</span>
            <button className="btn" onClick={() => void onCopyPreview()}>
              复制
            </button>
          </div>
          <pre className="export-preview">{exportPreviewText}</pre>
        </div>
      )}
    </div>
  );
}

function SliderRow({
  label,
  min,
  max,
  step,
  value,
  onChange,
  fmt,
  hint,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  fmt: (v: number) => string;
  hint?: string;
}) {
  return (
    <div className="settings-row">
      <span className="settings-label">{label}</span>
      <input
        className="settings-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="settings-value">{fmt(value)}</span>
      {hint && <span className="muted small settings-hint">{hint}</span>}
    </div>
  );
}

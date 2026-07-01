/**
 * Device farm scheduler (M7.1-M7.3): register owned devices into tagged
 * groups, define reusable task templates, schedule/dispatch jobs against a
 * tag group, and watch the run board. All dispatch reuses the existing
 * batch-task / Termux execution paths in main — this tab only decides who
 * runs what and when. See docs/DEVICE_FARM_SCHEDULER.md.
 */

import { useCallback, useEffect, useState } from "react";

import type {
  DeviceSummary,
  FarmDevice,
  FarmJob,
  FarmRun,
  FarmTemplate,
  FarmTemplateKind,
} from "../../shared/types.js";
import { guardTemplateBody } from "../../shared/farm.js";

const KIND_LABEL: Record<FarmTemplateKind, string> = {
  shell: "Shell 命令",
  termuxScript: "Termux 脚本",
  batchInstall: "批量装包(本地 APK 路径)",
  batchPush: "批量推送(本地路径 → 设备目录)",
};

const RUN_STATUS_LABEL: Record<FarmRun["status"], string> = {
  pending: "等待",
  running: "执行中",
  success: "成功",
  partial: "部分成功",
  error: "失败",
};

export function FarmTab({ devices }: { devices: DeviceSummary[] }) {
  const [pool, setPool] = useState<FarmDevice[]>([]);
  const [templates, setTemplates] = useState<FarmTemplate[]>([]);
  const [jobs, setJobs] = useState<FarmJob[]>([]);
  const [runs, setRuns] = useState<FarmRun[]>([]);

  const refreshPool = useCallback(() => void window.api.farm.devices.list().then(setPool), []);
  const refreshTemplates = useCallback(() => void window.api.farm.templates.list().then(setTemplates), []);
  const refreshJobs = useCallback(() => void window.api.farm.jobs.list().then(setJobs), []);
  const refreshRuns = useCallback(() => void window.api.farm.runs.list().then(setRuns), []);

  useEffect(() => {
    refreshPool();
    refreshTemplates();
    refreshJobs();
    refreshRuns();
  }, [refreshPool, refreshTemplates, refreshJobs, refreshRuns]);

  // Runs stream live; a run finishing also moves the owning job's lastRun/nextRun.
  useEffect(
    () =>
      window.api.farm.runs.onChanged((run) => {
        setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)].sort((a, b) => b.startedAt - a.startedAt));
        refreshJobs();
      }),
    [refreshJobs],
  );

  return (
    <div className="farm-tab">
      <DevicePoolSection devices={devices} pool={pool} onChanged={refreshPool} />
      <TemplateSection templates={templates} onChanged={refreshTemplates} />
      <JobSection
        pool={pool}
        templates={templates}
        jobs={jobs}
        onChanged={() => {
          refreshJobs();
          refreshRuns();
        }}
      />
      <RunBoardSection devices={devices} pool={pool} runs={runs} />
    </div>
  );
}

// --- 设备池 -------------------------------------------------------------

function DevicePoolSection({
  devices,
  pool,
  onChanged,
}: {
  devices: DeviceSummary[];
  pool: FarmDevice[];
  onChanged: () => void;
}) {
  const [serial, setSerial] = useState("");
  const [tags, setTags] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const usable = devices.filter((d) => d.state === "device");
  const poolSerials = new Set(pool.map((d) => d.serial));

  const add = async () => {
    if (!serial) return;
    setBusy(true);
    setError(null);
    try {
      await window.api.farm.devices.add({ serial, tags: splitList(tags), note: note.trim() || undefined });
      setTags("");
      setNote("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s: string) => {
    if (!window.confirm(`将设备 ${s} 移出农场?`)) return;
    await window.api.farm.devices.remove(s);
    onChanged();
  };

  return (
    <section className="panel">
      <h3>
        设备池 <span className="muted small">{pool.length} 台</span>
      </h3>
      <p className="muted small">
        只能加入当前在线且已授权(adb 状态 device)的设备。标签用于任务下发时按组选择目标机。
      </p>
      <div className="toolbar">
        <select className="path-input" value={serial} onChange={(e) => setSerial(e.target.value)}>
          <option value="">选择在线设备…</option>
          {usable.map((d) => (
            <option key={d.serial} value={d.serial}>
              {(d.model || d.serial) + (poolSerials.has(d.serial) ? "(已登记,可更新标签)" : "")}
            </option>
          ))}
        </select>
        <input
          className="path-input"
          placeholder="标签,逗号分隔,如 rpa,test-pool-a"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
        <input className="path-input" placeholder="备注(可选)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn primary" onClick={() => void add()} disabled={!serial || busy}>
          加入 / 更新
        </button>
      </div>
      {error && <div className="notice error">{error}</div>}
      {pool.length === 0 ? (
        <div className="muted small">还没有登记设备。从上方选择一台在线设备加入农场。</div>
      ) : (
        <ul className="app-list">
          {pool.map((d) => {
            const online = devices.some((x) => x.serial === d.serial && x.state === "device");
            return (
              <li key={d.serial} className="app-row">
                <span className="pkg">
                  <span className={`state ${online ? "state-device" : "state-offline"}`}>
                    {online ? "在线" : "离线"}
                  </span>
                  {labelOf(devices, d.serial)}
                  {d.tags.map((t) => (
                    <span key={t} className="chip">
                      {t}
                    </span>
                  ))}
                </span>
                <span className="toolbar" style={{ marginBottom: 0 }}>
                  {d.note && <span className="muted small">{d.note}</span>}
                  <button className="link danger" onClick={() => void remove(d.serial)}>
                    移除
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// --- 任务模板库 ------------------------------------------------------------

const EMPTY_TEMPLATE = { id: undefined as string | undefined, name: "", kind: "shell" as FarmTemplateKind, body: "", remoteDir: "" };

function TemplateSection({ templates, onChanged }: { templates: FarmTemplate[]; onChanged: () => void }) {
  const [form, setForm] = useState(EMPTY_TEMPLATE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const guard = form.body.trim() ? guardTemplateBody(form.body) : { ok: true as const };

  const save = async () => {
    if (!form.name.trim() || !form.body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await window.api.farm.templates.save({
        id: form.id,
        name: form.name,
        kind: form.kind,
        body: form.body,
        remoteDir: form.kind === "batchPush" ? form.remoteDir : undefined,
      });
      setForm(EMPTY_TEMPLATE);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const edit = (t: FarmTemplate) => setForm({ id: t.id, name: t.name, kind: t.kind, body: t.body, remoteDir: t.remoteDir ?? "" });

  const remove = async (id: string) => {
    if (!window.confirm("删除该模板?引用它的排期任务会在下次执行时找不到模板而失败。")) return;
    await window.api.farm.templates.remove(id);
    onChanged();
  };

  return (
    <section className="panel">
      <h3>
        任务模板库 <span className="muted small">{templates.length} 个</span>
      </h3>
      <div className="toolbar">
        <div className="seg">
          {(Object.keys(KIND_LABEL) as FarmTemplateKind[]).map((k) => (
            <button
              key={k}
              className={`seg-btn ${form.kind === k ? "on" : ""}`}
              onClick={() => setForm((f) => ({ ...f, kind: k }))}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="toolbar">
        <input
          className="path-input"
          placeholder="模板名称"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
        />
        {form.kind === "batchPush" && (
          <input
            className="path-input"
            placeholder="设备目标目录,如 /sdcard/Download"
            value={form.remoteDir}
            onChange={(e) => setForm((f) => ({ ...f, remoteDir: e.target.value }))}
          />
        )}
      </div>
      <textarea
        className="script-text"
        spellCheck={false}
        rows={4}
        placeholder={
          form.kind === "batchInstall"
            ? "本地 APK 路径,如 /Users/me/app.apk(可用 {{var}} 占位符,由排期任务填入)"
            : form.kind === "batchPush"
              ? "本地文件/目录路径(可用 {{var}} 占位符)"
              : "命令 / 脚本正文(可用 {{var}} 占位符,由排期任务填入)"
        }
        value={form.body}
        onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
      />
      {!guard.ok && <div className="notice error">保存会被拒绝:{guard.reason}</div>}
      {error && <div className="notice error">{error}</div>}
      <div className="toolbar">
        <button className="btn primary" onClick={() => void save()} disabled={busy || !form.name.trim() || !form.body.trim() || !guard.ok}>
          {form.id ? "保存修改" : "新建模板"}
        </button>
        {form.id && (
          <button className="btn" onClick={() => setForm(EMPTY_TEMPLATE)}>
            取消编辑
          </button>
        )}
      </div>

      {templates.length === 0 ? (
        <div className="muted small">还没有模板。填写上方表单创建一个。</div>
      ) : (
        <ul className="app-list">
          {templates.map((t) => (
            <li key={t.id} className="app-row">
              <span className="pkg">
                <span className="chip">{KIND_LABEL[t.kind]}</span>
                {t.name}
                <code className="small muted">{truncate(t.body, 60)}</code>
              </span>
              <span className="toolbar" style={{ marginBottom: 0 }}>
                <button className="link" onClick={() => edit(t)}>
                  编辑
                </button>
                <button className="link danger" onClick={() => void remove(t.id)}>
                  删除
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- 排期任务 ------------------------------------------------------------

interface JobForm {
  id?: string;
  name: string;
  templateId: string;
  deviceTags: string;
  params: string;
  scheduled: boolean;
  everyMinutes: number;
  concurrency: number;
  enabled: boolean;
}

const EMPTY_JOB: JobForm = {
  name: "",
  templateId: "",
  deviceTags: "",
  params: "",
  scheduled: false,
  everyMinutes: 60,
  concurrency: 3,
  enabled: true,
};

function JobSection({
  pool,
  templates,
  jobs,
  onChanged,
}: {
  pool: FarmDevice[];
  templates: FarmTemplate[];
  jobs: FarmJob[];
  onChanged: () => void;
}) {
  const [form, setForm] = useState<JobForm>(EMPTY_JOB);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // job id currently running, for the "运行中" label

  const allTags = [...new Set(pool.flatMap((d) => d.tags))];

  const save = async () => {
    if (!form.name.trim() || !form.templateId) return;
    setError(null);
    try {
      await window.api.farm.jobs.save({
        id: form.id,
        name: form.name,
        templateId: form.templateId,
        params: parseParams(form.params),
        deviceTags: splitList(form.deviceTags),
        trigger: form.scheduled ? { kind: "interval", everyMs: Math.max(1, form.everyMinutes) * 60_000 } : { kind: "manual" },
        concurrency: form.concurrency,
        enabled: form.enabled,
      });
      setForm(EMPTY_JOB);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const edit = (j: FarmJob) =>
    setForm({
      id: j.id,
      name: j.name,
      templateId: j.templateId,
      deviceTags: j.deviceTags.join(", "),
      params: Object.entries(j.params).map(([k, v]) => `${k}=${v}`).join("\n"),
      scheduled: j.trigger.kind === "interval",
      everyMinutes: j.trigger.kind === "interval" ? Math.round(j.trigger.everyMs / 60_000) : 60,
      concurrency: j.concurrency,
      enabled: j.enabled,
    });

  const remove = async (id: string) => {
    if (!window.confirm("删除该排期任务?")) return;
    await window.api.farm.jobs.remove(id);
    onChanged();
  };

  const toggleEnabled = async (j: FarmJob) => {
    await window.api.farm.jobs.save({
      id: j.id,
      name: j.name,
      templateId: j.templateId,
      params: j.params,
      deviceTags: j.deviceTags,
      trigger: j.trigger,
      concurrency: j.concurrency,
      enabled: !j.enabled,
    });
    onChanged();
  };

  const runNow = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await window.api.farm.jobs.runNow(id);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="panel">
      <h3>
        排期任务 <span className="muted small">{jobs.length} 个</span>
      </h3>
      {templates.length === 0 ? (
        <div className="notice warn">先在上方「任务模板库」创建至少一个模板,才能新建排期任务。</div>
      ) : (
        <>
          <div className="toolbar">
            <input
              className="path-input"
              placeholder="任务名称"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
            <select
              className="path-input"
              value={form.templateId}
              onChange={(e) => setForm((f) => ({ ...f, templateId: e.target.value }))}
            >
              <option value="">选择模板…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <input
              className="path-input"
              placeholder={`目标标签,逗号分隔,留空=全部设备${allTags.length ? `(现有:${allTags.join(",")})` : ""}`}
              value={form.deviceTags}
              onChange={(e) => setForm((f) => ({ ...f, deviceTags: e.target.value }))}
            />
          </div>
          <div className="toolbar">
            <textarea
              className="script-text"
              spellCheck={false}
              rows={2}
              placeholder="模板变量(可选),一行一个,如 msg=hello"
              value={form.params}
              onChange={(e) => setForm((f) => ({ ...f, params: e.target.value }))}
            />
          </div>
          <div className="toolbar">
            <div className="seg">
              <button className={`seg-btn ${!form.scheduled ? "on" : ""}`} onClick={() => setForm((f) => ({ ...f, scheduled: false }))}>
                手动触发
              </button>
              <button className={`seg-btn ${form.scheduled ? "on" : ""}`} onClick={() => setForm((f) => ({ ...f, scheduled: true }))}>
                定时间隔
              </button>
            </div>
            {form.scheduled && (
              <label className="termux-wait">
                每
                <input
                  type="number"
                  min={1}
                  value={form.everyMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, everyMinutes: Number(e.target.value) || 1 }))}
                />
                分钟
              </label>
            )}
            <label className="termux-wait">
              并发
              <input
                type="number"
                min={1}
                max={10}
                value={form.concurrency}
                onChange={(e) => setForm((f) => ({ ...f, concurrency: Number(e.target.value) || 1 }))}
              />
            </label>
            <label>
              <input type="checkbox" checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} />{" "}
              启用
            </label>
            <button className="btn primary" onClick={() => void save()} disabled={!form.name.trim() || !form.templateId}>
              {form.id ? "保存修改" : "新建任务"}
            </button>
            {form.id && (
              <button className="btn" onClick={() => setForm(EMPTY_JOB)}>
                取消编辑
              </button>
            )}
          </div>
        </>
      )}
      {error && <div className="notice error">{error}</div>}

      {jobs.length === 0 ? (
        <div className="muted small">还没有排期任务。</div>
      ) : (
        <ul className="app-list">
          {jobs.map((j) => (
            <li key={j.id} className="app-row">
              <span className="pkg">
                <span className={`state ${j.enabled ? "state-device" : "state-offline"}`}>{j.enabled ? "启用" : "暂停"}</span>
                {j.name}
                <span className="chip">{templates.find((t) => t.id === j.templateId)?.name ?? "(模板已删除)"}</span>
                {j.deviceTags.map((t) => (
                  <span key={t} className="chip">
                    {t}
                  </span>
                ))}
                <span className="muted small">
                  {j.trigger.kind === "interval" ? `每 ${Math.round(j.trigger.everyMs / 60_000)} 分钟` : "手动"}
                  {j.nextRunAt ? ` · 下次 ${new Date(j.nextRunAt).toLocaleString()}` : ""}
                </span>
              </span>
              <span className="toolbar" style={{ marginBottom: 0 }}>
                <button className="link" onClick={() => void runNow(j.id)} disabled={busy === j.id}>
                  {busy === j.id ? "执行中…" : "立即执行"}
                </button>
                <button className="link" onClick={() => void toggleEnabled(j)}>
                  {j.enabled ? "暂停" : "启用"}
                </button>
                <button className="link" onClick={() => edit(j)}>
                  编辑
                </button>
                <button className="link danger" onClick={() => void remove(j.id)}>
                  删除
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- 执行看板 ------------------------------------------------------------

function RunBoardSection({ devices, pool, runs }: { devices: DeviceSummary[]; pool: FarmDevice[]; runs: FarmRun[] }) {
  return (
    <section className="panel">
      <h3>
        执行看板 <span className="muted small">最近 {runs.length} 次</span>
      </h3>
      {runs.length === 0 ? (
        <div className="muted small">还没有执行记录。新建排期任务后点「立即执行」,或等待定时任务触发。</div>
      ) : (
        <ul className="task-list">
          {runs.map((r) => (
            <li key={r.id} className="farm-run">
              <div className="task-row">
                <span className={`task-dot task-${r.status}`} />
                <span className="task-label">{r.jobName}</span>
                <span className="muted small">{new Date(r.startedAt).toLocaleString()}</span>
                <span className="muted small">
                  {r.tasks.filter((t) => t.status === "success").length}/{r.tasks.length} 成功
                  {r.skipped.length > 0 ? ` · 跳过 ${r.skipped.length}` : ""}
                </span>
                <span className={`task-status task-${r.status}`}>{RUN_STATUS_LABEL[r.status]}</span>
              </div>
              {(r.tasks.length > 0 || r.skipped.length > 0) && (
                <ul className="task-list farm-run-detail">
                  {r.tasks.map((t) => (
                    <li key={t.id} className="task-row">
                      <span className={`task-dot task-${t.status}`} />
                      <span className="task-serial muted small">{labelOf(devices, t.serial)}</span>
                      {t.message && <span className="task-msg" title={t.message}>{t.message}</span>}
                    </li>
                  ))}
                  {r.skipped.map((s) => (
                    <li key={s.serial} className="task-row">
                      <span className="task-dot" />
                      <span className="task-serial muted small">{labelOf(devices, s.serial, pool)}</span>
                      <span className="muted small">跳过:{s.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- helpers ---------------------------------------------------------------

function splitList(text: string): string[] {
  return [...new Set(text.split(",").map((s) => s.trim()).filter(Boolean))];
}

function parseParams(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    if (key) out[key] = line.slice(idx + 1).trim();
  }
  return out;
}

function truncate(s: string, n: number): string {
  const oneLine = s.replace(/\s+/g, " ").trim();
  return oneLine.length > n ? `${oneLine.slice(0, n)}…` : oneLine;
}

function labelOf(devices: DeviceSummary[], serial: string, pool?: FarmDevice[]): string {
  return devices.find((d) => d.serial === serial)?.model || pool?.find((d) => d.serial === serial)?.note || serial;
}

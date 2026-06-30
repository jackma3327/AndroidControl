import { useCallback, useEffect, useState } from "react";

import type { RootModule, RootModuleList, RootSolution } from "../../shared/types.js";

const SOLUTION_LABEL: Record<RootSolution, string> = {
  magisk: "Magisk",
  kernelsu: "KernelSU",
  apatch: "APatch",
  none: "未检测到 Root",
};

/**
 * 模块管理 — list Magisk/KernelSU/APatch modules and toggle/remove/install
 * them. Everything requires root; when none is detected we say so plainly.
 * Enable/disable and removal take effect after a reboot (manager semantics).
 */
export function ModulesTab({ serial, enabled }: { serial: string; enabled: boolean }) {
  const [data, setData] = useState<RootModuleList | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setMsg(null);
    try {
      setData(await window.api.modules.list(serial));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [serial, enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggle = useCallback(
    async (mod: RootModule) => {
      setBusyId(mod.id);
      setMsg(null);
      try {
        await window.api.modules.setEnabled(serial, mod.id, mod.disabled);
        await refresh();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyId(null);
      }
    },
    [serial, refresh],
  );

  const toggleRemoval = useCallback(
    async (mod: RootModule) => {
      setBusyId(mod.id);
      setMsg(null);
      try {
        await window.api.modules.setRemoval(serial, mod.id, !mod.willRemove);
        await refresh();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyId(null);
      }
    },
    [serial, refresh],
  );

  const install = useCallback(async () => {
    if (!data || data.solution === "none") return;
    const zip = await window.api.dialog.openFile({ title: "选择模块 zip", extensions: ["zip"] });
    if (!zip) return;
    setInstalling(true);
    setMsg(null);
    try {
      const out = await window.api.modules.install(serial, data.solution, zip);
      setMsg(`安装完成:${out.split("\n").slice(-1)[0] || "成功"}。重启后生效。`);
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setInstalling(false);
    }
  }, [serial, data, refresh]);

  if (!enabled) return <div className="notice warn">设备不可用,无法管理模块。</div>;
  if (loading && !data) return <div className="muted">检测 Root 与模块…</div>;

  const solution = data?.solution ?? "none";
  const noRoot = solution === "none";

  return (
    <div className="modules">
      <section className="panel">
        <div className="panel-head">
          <h3 className="panel-title">
            Root 状态:{SOLUTION_LABEL[solution]}
            {data?.version ? ` · ${data.version}` : ""}
          </h3>
          <div className="row-gap">
            <button className="btn" onClick={() => void refresh()} disabled={loading}>
              ↻ 刷新
            </button>
            <button className="btn primary" onClick={() => void install()} disabled={noRoot || installing}>
              {installing ? "安装中…" : "刷入模块 (zip)"}
            </button>
          </div>
        </div>
        {noRoot && (
          <p className="muted small">
            未检测到 Magisk / KernelSU / APatch,或未授予本机 <code>shell</code> 超级用户权限。
            请在 root 管理器中给予 Shell 权限后刷新。
          </p>
        )}
      </section>

      {!noRoot && (
        <section className="panel">
          <h3 className="panel-title">已安装模块 ({data?.modules.length ?? 0})</h3>
          {data && data.modules.length === 0 && <p className="muted small">暂无模块。</p>}
          <div className="mod-list">
            {data?.modules.map((m) => (
              <div key={m.id} className={`mod-row ${m.disabled ? "off" : ""} ${m.willRemove ? "removing" : ""}`}>
                <div className="mod-main">
                  <div className="mod-name">
                    {m.name}
                    {m.hasWebui && <span className="mod-badge" title="带 WebUI">🌐</span>}
                    {m.disabled && <span className="mod-tag">已禁用</span>}
                    {m.willRemove && <span className="mod-tag warn">待移除</span>}
                  </div>
                  <div className="mod-meta muted small">
                    {m.id}
                    {m.version ? ` · v${m.version}` : ""}
                    {m.author ? ` · ${m.author}` : ""}
                  </div>
                  {m.description && <div className="mod-desc muted small">{m.description}</div>}
                </div>
                <div className="mod-actions">
                  <button className="btn" disabled={busyId === m.id} onClick={() => void toggle(m)}>
                    {m.disabled ? "启用" : "禁用"}
                  </button>
                  <button
                    className={`btn ${m.willRemove ? "" : "danger"}`}
                    disabled={busyId === m.id}
                    onClick={() => void toggleRemoval(m)}
                  >
                    {m.willRemove ? "撤销移除" : "删除"}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <p className="muted small">启用/禁用、删除均在重启后生效。</p>
        </section>
      )}

      {msg && <div className="notice">{msg}</div>}
    </div>
  );
}

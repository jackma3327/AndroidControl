import { useCallback, useEffect, useState } from "react";

import type { ShellResult } from "../../shared/types.js";

/**
 * 镜像刷写 / 格式化分区 — the destructive fastboot/sideload surface. Wrong
 * images or partitions can brick a device, so every action is behind an
 * explicit confirm and the device's own output is shown verbatim. fastboot
 * actions need the device in bootloader/fastbootd; sideload needs recovery.
 */

const COMMON_PARTITIONS = [
  "boot",
  "init_boot",
  "vendor_boot",
  "recovery",
  "dtbo",
  "vbmeta",
  "vbmeta_system",
  "system",
  "vendor",
  "super",
];

export function FlashTab({ serial }: { serial: string }) {
  const [fbDevices, setFbDevices] = useState<string[]>([]);
  const [partition, setPartition] = useState("boot");
  const [imagePath, setImagePath] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string>("");

  const refreshFb = useCallback(() => {
    window.api.flash
      .fastbootDevices()
      .then(setFbDevices)
      .catch(() => setFbDevices([]));
  }, []);

  useEffect(() => {
    refreshFb();
    const id = window.setInterval(refreshFb, 4000);
    return () => window.clearInterval(id);
  }, [refreshFb]);

  const inFastboot = fbDevices.includes(serial) || fbDevices.length > 0;

  const append = (title: string, r: ShellResult) => {
    const out = `${r.stdout}\n${r.stderr}`.trim();
    setLog((l) => `$ ${title}\n${out || (r.code === 0 ? "(成功)" : "(无输出)")}\n\n${l}`);
  };

  const guarded = useCallback(
    async (confirmText: string, title: string, fn: () => Promise<ShellResult>) => {
      if (!window.confirm(confirmText)) return;
      setBusy(true);
      try {
        append(title, await fn());
      } catch (e) {
        setLog((l) => `$ ${title}\n${e instanceof Error ? e.message : String(e)}\n\n${l}`);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const pickImage = useCallback(async (exts: string[]) => {
    const p = await window.api.dialog.openFile({ title: "选择镜像文件", extensions: exts });
    if (p) setImagePath(p);
  }, []);

  const doFlash = () =>
    guarded(
      `确认刷写镜像到分区「${partition}」?\n\n刷错分区或镜像可能导致无法开机(变砖)。请确认设备已解锁 Bootloader 且镜像与机型匹配。`,
      `fastboot flash ${partition}`,
      () => window.api.flash.flash(serial, partition, imagePath),
    );

  const doErase = () =>
    guarded(
      `确认擦除分区「${partition}」?此操作不可恢复。`,
      `fastboot erase ${partition}`,
      () => window.api.flash.erase(serial, partition),
    );

  const doFormat = () =>
    guarded(
      `确认格式化分区「${partition}」?此操作会清空该分区数据。`,
      `fastboot format ${partition}`,
      () => window.api.flash.format(serial, partition),
    );

  const doExtract = useCallback(async () => {
    const dest = await window.api.dialog.saveFile({
      title: "保存分区镜像",
      defaultName: `${partition}.img`,
    });
    if (!dest) return;
    setBusy(true);
    try {
      const r = await window.api.flash.extract(serial, partition, dest);
      setLog((l) => `$ 提取分区 ${partition}\n${r.message}\n\n${l}`);
    } finally {
      setBusy(false);
    }
  }, [serial, partition]);

  const doSideload = useCallback(async () => {
    const zip = await window.api.dialog.openFile({ title: "选择 OTA / 卡刷 zip", extensions: ["zip"] });
    if (!zip) return;
    if (!window.confirm("确认 Sideload 此 zip?请确保设备已进入 Recovery 的 sideload 模式。")) return;
    setBusy(true);
    try {
      append("adb sideload", await window.api.flash.sideload(serial, zip));
    } finally {
      setBusy(false);
    }
  }, [serial]);

  const reboot = (target: "system" | "bootloader" | "fastbootd", label: string) =>
    guarded(`确认重启到 ${label}?`, `fastboot reboot ${target}`, () =>
      window.api.flash.reboot(serial, target),
    );

  return (
    <div className="flash">
      <div className="notice warn">
        ⚠️ 刷机有风险:刷错分区/镜像可能导致设备变砖或丢失数据。操作前请确认机型匹配、已解锁
        Bootloader,并已备份重要数据。本工具只是执行 fastboot/adb 命令,后果自负。
      </div>

      <section className="panel">
        <div className="panel-head">
          <h3 className="panel-title">
            Fastboot 设备:{fbDevices.length > 0 ? fbDevices.join(", ") : "未检测到"}
          </h3>
          <button className="btn" onClick={refreshFb} disabled={busy}>
            ↻ 刷新
          </button>
        </div>
        <div className="row-gap">
          <button className="btn" disabled={busy} onClick={() => reboot("bootloader", "Bootloader")}>
            进入 Bootloader
          </button>
          <button className="btn" disabled={busy} onClick={() => reboot("fastbootd", "FastbootD")}>
            进入 FastbootD
          </button>
          <button className="btn" disabled={busy} onClick={() => reboot("system", "系统")}>
            重启系统
          </button>
        </div>
        {!inFastboot && (
          <p className="muted small">
            提示:fastboot 刷写/擦除/格式化需要设备处于 Bootloader 或 FastbootD 模式。可用「信息」页电源菜单进入。
          </p>
        )}
      </section>

      <section className="panel">
        <h3 className="panel-title">分区</h3>
        <div className="debug-row">
          <span className="debug-label">分区名</span>
          <input
            className="debug-input"
            list="partition-list"
            value={partition}
            onChange={(e) => setPartition(e.target.value)}
          />
          <datalist id="partition-list">
            {COMMON_PARTITIONS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <button className="btn" disabled={busy || !partition} onClick={() => void doExtract()}>
            提取分区镜像 (需 root)
          </button>
        </div>

        <div className="debug-row">
          <span className="debug-label">镜像文件</span>
          <input
            className="debug-input wide"
            placeholder="选择 .img 文件"
            value={imagePath}
            onChange={(e) => setImagePath(e.target.value)}
          />
          <button className="btn" onClick={() => void pickImage(["img", "bin"])}>
            选择
          </button>
        </div>

        <div className="row-gap" style={{ marginTop: 10 }}>
          <button className="btn primary" disabled={busy || !partition || !imagePath} onClick={doFlash}>
            刷写镜像
          </button>
          <button className="btn danger" disabled={busy || !partition} onClick={doErase}>
            擦除分区
          </button>
          <button className="btn danger" disabled={busy || !partition} onClick={doFormat}>
            格式化分区
          </button>
        </div>
      </section>

      <section className="panel">
        <h3 className="panel-title">Sideload(Recovery 卡刷)</h3>
        <p className="muted small">设备进入 Recovery → 选择「从 ADB 安装/sideload」后,选 zip 推送安装。</p>
        <button className="btn" disabled={busy} onClick={() => void doSideload()}>
          选择 zip 并 Sideload
        </button>
      </section>

      {log && (
        <section className="panel">
          <div className="panel-head">
            <h3 className="panel-title">输出日志</h3>
            <button className="btn" onClick={() => setLog("")}>
              清空
            </button>
          </div>
          <pre className="shell-output">{log}</pre>
        </section>
      )}
    </div>
  );
}

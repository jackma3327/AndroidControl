import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TermuxTab } from "./TermuxTab.js";

describe("TermuxTab", () => {
  it("renders Hermes Bubble controls alongside the Termux helpers", () => {
    const html = renderToStaticMarkup(<TermuxTab serial="device-1" enabled={true} />);

    expect(html).toContain("Hermes Agent 浮窗");
    expect(html).toContain("安装 Hermes 浮窗");
    expect(html).toContain("启动 Hermes 浮窗");
    expect(html).toContain("停止 Hermes 浮窗");
    expect(html).toContain("模型(可选,留空使用 Hermes 默认)");
  });
});

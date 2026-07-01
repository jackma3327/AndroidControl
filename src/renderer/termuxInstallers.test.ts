import { describe, expect, it } from "vitest";

import { buildHermesDeepSeekConfigScript, buildHermesInstallScript } from "./termuxInstallers.js";

describe("buildHermesInstallScript", () => {
  it("builds a Termux-safe Hermes installer with mirror fallback and Android psutil patching", () => {
    const script = buildHermesInstallScript();

    expect(script).toContain("https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main");
    expect(script).toContain("https://packages-cf.termux.dev/apt/termux-main");
    expect(script).toContain("pkg install -y -o Acquire::Retries=3 --fix-missing");
    expect(script).toContain("curl -L --retry 3");
    expect(script).toContain("https://github.com/NousResearch/hermes-agent/archive/refs/heads/main.tar.gz");
    expect(script).toContain("python scripts/install_psutil_android.py --pip \"python -m pip\"");
    expect(script).toContain("python -m pip install -e '.[termux]' -c constraints-termux.txt");
    expect(script).toContain("ln -sf \"$PWD/venv/bin/hermes\" \"$PREFIX/bin/hermes\"");
    expect(script).toContain("hermes version");
    expect(script).toContain("hermes doctor");
  });

  it("uses stable shell options and Android build environment settings", () => {
    const script = buildHermesInstallScript();

    expect(script).toContain("set -Eeuo pipefail");
    expect(script).toContain("export ANDROID_API_LEVEL=\"$(getprop ro.build.version.sdk");
    expect(script).toContain("export PIP_INDEX_URL=");
    expect(script).toMatch(/\n$/);
  });
});

describe("buildHermesDeepSeekConfigScript", () => {
  it("builds a Hermes DeepSeek configuration script without echoing the key command output", () => {
    const script = buildHermesDeepSeekConfigScript({
      apiKey: "sk-test",
      model: "deepseek-chat",
      baseUrl: "https://api.deepseek.com/v1",
    });

    expect(script).toContain("hermes config set DEEPSEEK_API_KEY \"$api_key\" >/dev/null");
    expect(script).toContain("hermes config set model.provider deepseek");
    expect(script).toContain("hermes config set model.default \"$model\"");
    expect(script).toContain("save_env_value(\"DEEPSEEK_BASE_URL\"");
    expect(script).toContain("hermes doctor || true");
    expect(script).toContain("deepseek_key_len=");
    expect(script).not.toContain("echo \"$api_key\"");
  });

  it("single-quotes shell values safely", () => {
    const script = buildHermesDeepSeekConfigScript({
      apiKey: "sk-test'quote",
      model: "deepseek-reasoner",
      baseUrl: "",
    });

    expect(script).toContain("api_key='sk-test'\"'\"'quote'");
    expect(script).toContain("model='deepseek-reasoner'");
    expect(script).toContain("base_url='https://api.deepseek.com/v1'");
  });
});

export function buildHermesInstallScript(): string {
  return [
    "#!/data/data/com.termux/files/usr/bin/bash",
    "set -Eeuo pipefail",
    "",
    "printf '\\n[AndroidControl] Hermes Agent install started at %s\\n' \"$(date)\"",
    "termux-wake-lock 2>/dev/null || true",
    "export DEBIAN_FRONTEND=noninteractive",
    "export ANDROID_API_LEVEL=\"$(getprop ro.build.version.sdk 2>/dev/null || echo 30)\"",
    "export PIP_INDEX_URL=\"https://pypi.tuna.tsinghua.edu.cn/simple\"",
    "export PIP_DEFAULT_TIMEOUT=120",
    "export PIP_RETRIES=5",
    "",
    "choose_source() {",
    "  local src",
    "  for src in \\",
    "    \"https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main\" \\",
    "    \"https://mirrors.ustc.edu.cn/termux/termux-main\" \\",
    "    \"https://mirrors.bfsu.edu.cn/termux/apt/termux-main\" \\",
    "    \"https://mirrors.aliyun.com/termux/termux-main\" \\",
    "    \"https://packages-cf.termux.dev/apt/termux-main\"; do",
    "    printf '\\n[AndroidControl] Trying Termux source: %s\\n' \"$src\"",
    "    printf 'deb %s stable main\\n' \"$src\" > \"$PREFIX/etc/apt/sources.list\"",
    "    if apt update -o Acquire::Retries=1; then",
    "      printf '[AndroidControl] Using Termux source: %s\\n' \"$src\"",
    "      return 0",
    "    fi",
    "  done",
    "  printf '[AndroidControl] ERROR: no Termux source worked.\\n' >&2",
    "  return 1",
    "}",
    "",
    "choose_source",
    "pkg install -y -o Acquire::Retries=3 --fix-missing curl git python clang rust make pkg-config libffi openssl nodejs ripgrep ffmpeg",
    "",
    "cd \"$HOME\"",
    "rm -rf hermes-agent hermes-agent-main hermes-agent-main.tar.gz",
    "curl -L --retry 3 --connect-timeout 20 -o hermes-agent-main.tar.gz https://github.com/NousResearch/hermes-agent/archive/refs/heads/main.tar.gz",
    "tar -xzf hermes-agent-main.tar.gz",
    "mv hermes-agent-main hermes-agent",
    "cd hermes-agent",
    "",
    "python -m venv venv",
    ". venv/bin/activate",
    "python -m pip install --upgrade pip setuptools wheel",
    "python scripts/install_psutil_android.py --pip \"python -m pip\"",
    "python -m pip install -e '.[termux]' -c constraints-termux.txt",
    "ln -sf \"$PWD/venv/bin/hermes\" \"$PREFIX/bin/hermes\"",
    "",
    "printf '\\n[AndroidControl] Verification\\n'",
    "hermes version",
    "hermes doctor || true",
    "printf '\\n[AndroidControl] Hermes Agent install finished at %s\\n' \"$(date)\"",
    "printf '[AndroidControl] Next: run `hermes model` or `hermes setup` in Termux.\\n'",
    "termux-wake-unlock 2>/dev/null || true",
    "",
  ].join("\n");
}

export interface HermesDeepSeekConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

export function buildHermesDeepSeekConfigScript(config: HermesDeepSeekConfig): string {
  const apiKey = config.apiKey.trim();
  const model = config.model.trim() || "deepseek-chat";
  const baseUrl = config.baseUrl.trim() || "https://api.deepseek.com/v1";

  return [
    "#!/data/data/com.termux/files/usr/bin/bash",
    "set -Eeuo pipefail",
    "set +x",
    "",
    "export HOME=\"${HOME:-/data/data/com.termux/files/home}\"",
    "export PREFIX=\"${PREFIX:-/data/data/com.termux/files/usr}\"",
    "export PATH=\"$PREFIX/bin:$PATH\"",
    "",
    `api_key=${shellSingleQuote(apiKey)}`,
    `model=${shellSingleQuote(model)}`,
    `base_url=${shellSingleQuote(baseUrl)}`,
    "",
    "if [ -z \"$api_key\" ]; then",
    "  printf '[AndroidControl] ERROR: DeepSeek API key is empty.\\n' >&2",
    "  exit 1",
    "fi",
    "",
    "printf '\\n[AndroidControl] Configuring Hermes DeepSeek model...\\n'",
    "hermes config set DEEPSEEK_API_KEY \"$api_key\" >/dev/null",
    "hermes config set model.provider deepseek",
    "hermes config set model.default \"$model\"",
    "ANDROIDCONTROL_DEEPSEEK_BASE_URL=\"$base_url\" \"$HOME/hermes-agent/venv/bin/python\" -c 'import os; from hermes_cli.config import save_env_value; save_env_value(\"DEEPSEEK_BASE_URL\", os.environ[\"ANDROIDCONTROL_DEEPSEEK_BASE_URL\"])'",
    "",
    "printf '\\n[AndroidControl] Verification\\n'",
    "printf 'provider=deepseek\\n'",
    "printf 'model=%s\\n' \"$model\"",
    "printf 'deepseek_base_url=%s\\n' \"$base_url\"",
    "printf 'deepseek_key_len=%s\\n' \"${#api_key}\"",
    "hermes doctor || true",
    "printf '\\n[AndroidControl] DeepSeek configuration finished.\\n'",
    "",
  ].join("\n");
}

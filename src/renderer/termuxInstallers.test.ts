import { describe, expect, it } from "vitest";

import {
  TERMUX_BUBBLE_REMOTE_STAGED,
  TERMUX_BUBBLE_SCRIPT_URL,
  buildHermesDeepSeekConfigScript,
  buildHermesBubbleInstallScript,
  buildHermesBubbleLaunchScript,
  buildHermesBubbleStopScript,
  buildHermesInstallScript,
  buildTermuxBubbleInstallScript,
  buildTermuxBubbleLaunchScript,
  buildTermuxBubbleStopScript,
} from "./termuxInstallers.js";

describe("buildHermesInstallScript", () => {
  it("builds a Termux-safe Hermes installer with mirror fallback and Android psutil patching", () => {
    const script = buildHermesInstallScript();

    expect(script).toContain("https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main");
    expect(script).toContain("https://packages-cf.termux.dev/apt/termux-main");
    expect(script).toContain("pkg upgrade -y -o Acquire::Retries=3");
    expect(script).toContain("pkg install -y -o Acquire::Retries=3 --fix-missing libc++");
    expect(script).toContain("pkg install -y -o Acquire::Retries=3 --fix-missing");
    expect(script).not.toContain(" ffmpeg");
    expect(script).toContain("HERMES_REMOTE_TARBALL=/data/local/tmp/hermes-agent-main.tar.gz");
    expect(script).toContain('if [ -r "$HERMES_REMOTE_TARBALL" ]; then');
    expect(script).toContain('cp "$HERMES_REMOTE_TARBALL" hermes-agent-main.tar.gz');
    expect(script).toContain("curl -L --fail --retry 5 --retry-all-errors");
    expect(script).toContain("https://github.com/NousResearch/hermes-agent/archive/refs/heads/main.tar.gz");
    expect(script).toContain("python scripts/install_psutil_android.py --pip \"python -m pip\"");
    expect(script).toContain("python -m pip install --no-deps -e .");
    expect(script).toContain("ln -sf \"$PWD/venv/bin/hermes\" \"$PREFIX/bin/hermes\"");
    expect(script).toContain("hermes version");
    expect(script).toContain("hermes doctor");
  });

  it("avoids Android source builds that stalled on Xiaomi Termux", () => {
    const script = buildHermesInstallScript();

    expect(script).toContain("python-cryptography");
    expect(script).toContain("python-pillow");
    expect(script).toContain("python -m venv --system-site-packages venv");
    expect(script).toContain("\"PyJWT==2.13.0\"");
    expect(script).toContain("\"uvicorn>=0.24.0,<1\"");
    expect(script).not.toContain("cryptography==46.0.7");
    expect(script).not.toContain("PyJWT[crypto]");
    expect(script).not.toContain("uvicorn[standard]");
    expect(script).not.toContain("python -m pip install -e '.[termux]' -c constraints-termux.txt");
  });

  it("runs Hermes verification with a clean Termux PATH", () => {
    const script = buildHermesInstallScript();

    expect(script).toContain('export CLEAN_TERMUX_PATH="$HOME/hermes-agent/venv/bin:$PREFIX/bin"');
    expect(script).toContain('PATH="$CLEAN_TERMUX_PATH" hermes version');
    expect(script).toContain('PATH="$CLEAN_TERMUX_PATH" hermes doctor || true');
  });

  it("uses stable shell options and Android build environment settings", () => {
    const script = buildHermesInstallScript();

    expect(script).toContain("set -Eeuo pipefail");
    expect(script).toContain("export ANDROID_API_LEVEL=\"$(getprop ro.build.version.sdk");
    expect(script).toContain("export PIP_INDEX_URL=");
    expect(script).toMatch(/\n$/);
  });

  it("upgrades Termux bootstrap packages before installing Hermes dependencies", () => {
    const script = buildHermesInstallScript();
    const chooseSourceCall = script.indexOf("\nchoose_source\n");

    expect(chooseSourceCall).toBeGreaterThan(-1);
    expect(chooseSourceCall).toBeLessThan(script.indexOf("pkg upgrade -y"));
    expect(script.indexOf("pkg upgrade -y")).toBeLessThan(script.indexOf("pkg install -y"));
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
    expect(script).toContain('rm -f "$0" 2>/dev/null || true');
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

describe("buildTermuxBubbleInstallScript", () => {
  it("installs the Termux:GUI/Termux:API dependencies and stages the bubble script", () => {
    const script = buildTermuxBubbleInstallScript();

    expect(script).toContain("pkg install -y -o Acquire::Retries=3 --fix-missing termux-gui-bash jq curl termux-api");
    expect(script).toContain(`export BUBBLE_STAGED=${TERMUX_BUBBLE_REMOTE_STAGED}`);
    expect(script).toContain(`export BUBBLE_SCRIPT_URL="${TERMUX_BUBBLE_SCRIPT_URL}"`);
    expect(script).toContain('if [ -r "$BUBBLE_STAGED" ]; then');
    expect(script).toContain('cp "$BUBBLE_STAGED" "$HOME/deepseek-bubble.sh"');
    expect(script).toContain("curl -L --fail --retry 5 --retry-all-errors");
    expect(script).toContain('chmod +x "$HOME/deepseek-bubble.sh"');
  });

  it("falls back across Termux mirrors before installing packages", () => {
    const script = buildTermuxBubbleInstallScript();
    const chooseSourceCall = script.indexOf("\nchoose_source\n");

    expect(script).toContain("https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main");
    expect(script).toContain("https://packages-cf.termux.dev/apt/termux-main");
    expect(chooseSourceCall).toBeGreaterThan(-1);
    expect(chooseSourceCall).toBeLessThan(script.indexOf("pkg install -y"));
  });

  it("documents the manual companion-app and overlay-permission requirements", () => {
    const script = buildTermuxBubbleInstallScript();

    expect(script).toContain("Termux:GUI and Termux:API companion apps");
    expect(script).toContain('Display over other apps');
  });

  it("patches the upstream prompt with a reliable foreground-app command", () => {
    const script = buildTermuxBubbleInstallScript();

    expect(script).toContain("patch_bubble_foreground_hint");
    expect(script).toContain("dumpsys activity activities");
    expect(script).toContain("mResumedActivity");
    expect(script).toContain("dumpsys window displays");
  });

  it("uses stable shell options and ends with a trailing newline", () => {
    const script = buildTermuxBubbleInstallScript();

    expect(script).toContain("set -Eeuo pipefail");
    expect(script).toMatch(/\n$/);
  });
});

describe("buildTermuxBubbleLaunchScript", () => {
  it("writes the config file and launches the bubble detached in the background", () => {
    const script = buildTermuxBubbleLaunchScript({ apiKey: "sk-test", model: "deepseek-chat" });

    expect(script).toContain("api_key='sk-test'");
    expect(script).toContain("model='deepseek-chat'");
    expect(script).toContain('mkdir -p "$HOME/.config/deepseek-bubble"');
    expect(script).toContain(
      "printf 'DEEPSEEK_API_KEY=%s\\nDEEPSEEK_MODEL=%s\\n' \"$api_key\" \"$model\" > \"$HOME/.config/deepseek-bubble/config\"",
    );
    expect(script).toContain("pkill -f deepseek-bubble.sh 2>/dev/null || true");
    expect(script).toContain('nohup ./deepseek-bubble.sh >"$HOME/deepseek-bubble.log" 2>&1 </dev/null &');
    expect(script).toContain("disown");
    expect(script).not.toContain("echo \"$api_key\"");
  });

  it("rejects an empty API key without launching", () => {
    const script = buildTermuxBubbleLaunchScript({ apiKey: "   ", model: "" });

    expect(script).toContain('if [ -z "$api_key" ]; then');
    expect(script).toContain("DeepSeek API key is empty");
    expect(script).toContain("model='deepseek-chat'");
  });

  it("checks the installer ran before trying to launch", () => {
    const script = buildTermuxBubbleLaunchScript({ apiKey: "sk-test", model: "deepseek-chat" });

    expect(script).toContain('if [ ! -f "$HOME/deepseek-bubble.sh" ]; then');
    expect(script).toContain("Run the installer first");
  });

  it("reapplies the foreground-app prompt patch before launch", () => {
    const script = buildTermuxBubbleLaunchScript({ apiKey: "sk-test", model: "deepseek-chat" });

    expect(script).toContain("patch_bubble_foreground_hint");
    expect(script).toContain("dumpsys activity activities");
    expect(script).toContain("mResumedActivity");
  });

  it("single-quotes shell values safely", () => {
    const script = buildTermuxBubbleLaunchScript({ apiKey: "sk-test'quote", model: "deepseek-reasoner" });

    expect(script).toContain("api_key='sk-test'\"'\"'quote'");
    expect(script).toContain("model='deepseek-reasoner'");
  });
});

describe("buildTermuxBubbleStopScript", () => {
  it("kills the background bubble process if running", () => {
    const script = buildTermuxBubbleStopScript();

    expect(script).toContain("pkill -f deepseek-bubble.sh 2>/dev/null");
    expect(script).toContain("Termux Bubble stopped");
    expect(script).toContain("was not running");
  });
});

describe("buildHermesBubbleInstallScript", () => {
  it("installs Termux:GUI helpers and writes an independent Hermes bubble script", () => {
    const script = buildHermesBubbleInstallScript();

    expect(script).toContain("#!/data/data/com.termux/files/usr/bin/sh");
    expect(script).toContain("install_hermes_bubble_packages");
    expect(script).toContain('[ -x "$PREFIX/bin/bash" ] && command -v pkg >/dev/null 2>&1');
    expect(script).toContain("pkg install -y -o Acquire::Retries=3 --fix-missing bash termux-gui-bash jq termux-api coreutils file");
    expect(script).toContain("apt install -y -o Acquire::Retries=3 --fix-missing bash termux-gui-bash jq termux-api coreutils file");
    expect(script).toContain('if [ ! -x "$PREFIX/bin/bash" ]; then');
    expect(script).toContain("apt install -y -o Acquire::Retries=3 --reinstall bash");
    expect(script).toContain('export HOME="/data/data/com.termux/files/home"');
    expect(script).toContain('export PREFIX="/data/data/com.termux/files/usr"');
    expect(script).toContain('export TMPDIR="$HOME/.tmp"');
    expect(script).toContain('mkdir -p "$TMPDIR"');
    expect(script).toContain(': > "$HOME/hermes-bubble.sh"');
    expect(script).toContain(
      "printf '%s\\n' '#!/data/data/com.termux/files/usr/bin/tgui-bash' >> \"$HOME/hermes-bubble.sh\"",
    );
    expect(script).not.toContain("<<'HERMES_BUBBLE_SCRIPT'");
    expect(script).toContain("#!/data/data/com.termux/files/usr/bin/tgui-bash");
    expect(script).toContain('export PATH="$HOME/hermes-agent/venv/bin:$PREFIX/bin:$PATH"');
    expect(script).toContain("command -v hermes >/dev/null");
    expect(script).toContain("hermes --model \"$MODEL_OVERRIDE\" --oneshot \"$payload\"");
    expect(script).toContain('tg_view_width "$aid" "$bubble" 46');
    expect(script).toContain('tg_view_height "$aid" "$bubble" 46');
    expect(script).toContain('titlep=([$tgc_create_text]="Hermes Agent")');
    expect(script).toContain('status_text="$(tg_create_text "$aid" statusp "$panel")"');
    expect(script).toContain('scroll_hint="$(tg_create_text "$aid" hintp "$panel")"');
    expect(script).toContain('message_box="$(tg_create_linear "$aid" message_boxp "$scroll")"');
    expect(script).toContain('format_markdown()');
    expect(script).toContain('append_message "user" "$q"');
    expect(script).toContain('append_message "ai" "$out"');
    expect(script).toContain('pick_text_file()');
    expect(script).toContain('pick_image_file()');
    expect(script).toContain('wait_for_storage_file()');
    expect(script).toContain('termux-storage-get "$dst"');
    expect(script).toContain('for _ in $(seq 1 300); do');
    expect(script).toContain('sleep 1');
    expect(script).toContain('is_text_mime "$mime"');
    expect(script).toContain('case "$mime" in');
    expect(script).toContain('image/*) ;;');
    expect(script).toContain('TEXT_ATTACHMENT="$');
    expect(script).toContain('IMAGE_ATTACHMENT="$dst"');
    expect(script).toContain('hermes chat -q "$payload" --image "$IMAGE_ATTACHMENT" -Q');
    expect(script).toContain('input="$(tg_create_edit "$aid" inputp "$panel")"');
    expect(script).toContain('tg_view_height "$aid" "$input" 44');
    expect(script).toContain('send_row="$(mkrow "$panel")"');
    expect(script).toContain('id="$(tg_create_text "$aid" p "$1")"');
    expect(script).toContain('tg_view_clickable "$aid" "$id" true');
    expect(script).toContain('tg_event_send_click "$aid" "$id" true');
    expect(script).toContain('tg_view_gravity "$aid" "$id" 17 17');
    expect(script).toContain('file_btn="$(mkicon "$send_row" "≡" 42 11)"');
    expect(script).toContain('image_btn="$(mkicon "$send_row" "▧" 42 11)"');
    expect(script).toContain('send_btn="$(mkicon "$send_row" "▶" 170 12)"');
    expect(script).toContain('front_btn="$(mkicon "$tool_row" "⌖" 36 8)"');
    expect(script).toContain('clip_btn="$(mkicon "$tool_row" "▣" 36 8)"');
    expect(script).toContain('copy_btn="$(mkicon "$tool_row" "⧉" 36 8)"');
    expect(script).toContain('clear_btn="$(mkicon "$tool_row" "⌫" 36 8)"');
    expect(script).toContain('close_btn="$(mkicon "$title_row" "−" 30 10)"');
    expect(script).toContain('quit_btn="$(mkicon "$title_row" "×" 30 10)"');
    expect(script).toContain('PANEL_X=38');
    expect(script).toContain('tg_activity_position "$aid" "$PANEL_X" "$PANEL_Y"');
    expect(script).toContain('status_set "正在处理..."');
    expect(script).toContain("dumpsys activity activities");
    expect(script).toContain("mResumedActivity");
    expect(script).toContain("termux-clipboard-get");
    expect(script).toContain('"$file_btn") pick_text_file ;;');
    expect(script).toContain('"$image_btn") pick_image_file ;;');
    expect(script).toContain('chmod +x "$HOME/hermes-bubble.sh"');
  });

  it("collapses the overlay while Android file and image pickers are open", () => {
    const script = buildHermesBubbleInstallScript();
    const textPicker = script.slice(script.indexOf("pick_text_file() {"), script.indexOf("pick_image_file() {"));
    const imagePicker = script.slice(script.indexOf("pick_image_file() {"), script.indexOf("build_payload() {"));

    expect(textPicker.indexOf("collapse")).toBeGreaterThan(-1);
    expect(textPicker.indexOf("collapse")).toBeLessThan(textPicker.indexOf('termux-storage-get "$dst"'));
    expect(textPicker.indexOf("expand")).toBeGreaterThan(textPicker.indexOf('wait_for_storage_file "$dst"'));

    expect(imagePicker.indexOf("collapse")).toBeGreaterThan(-1);
    expect(imagePicker.indexOf("collapse")).toBeLessThan(imagePicker.indexOf('termux-storage-get "$dst"'));
    expect(imagePicker.indexOf("expand")).toBeGreaterThan(imagePicker.indexOf('wait_for_storage_file "$dst"'));
  });

  it("does not depend on the DeepSeek Bubble script or a raw API key", () => {
    const script = buildHermesBubbleInstallScript();

    expect(script).not.toContain("deepseek-bubble.sh");
    expect(script).not.toContain("DEEPSEEK_API_KEY");
    expect(script).not.toContain("API key");
  });
});

describe("buildHermesBubbleLaunchScript", () => {
  it("writes launch config and starts Hermes bubble detached in the background", () => {
    const script = buildHermesBubbleLaunchScript({ model: "deepseek-chat" });

    expect(script).toContain("model='deepseek-chat'");
    expect(script).toContain('mkdir -p "$HOME/.config/hermes-bubble"');
    expect(script).toContain("printf 'HERMES_BUBBLE_MODEL=%s\\n' \"$model\" > \"$HOME/.config/hermes-bubble/config\"");
    expect(script).toContain("pkill -f hermes-bubble.sh 2>/dev/null || true");
    expect(script).toContain('nohup ./hermes-bubble.sh >"$HOME/hermes-bubble.log" 2>&1 </dev/null &');
    expect(script).toContain("disown 2>/dev/null || true");
  });

  it("uses the Hermes default model when no model override is supplied", () => {
    const script = buildHermesBubbleLaunchScript({ model: "   " });

    expect(script).toContain("model=''");
    expect(script).toContain("Hermes default model");
  });

  it("checks that Hermes and the bubble script exist before launch", () => {
    const script = buildHermesBubbleLaunchScript({ model: "" });

    expect(script).toContain("#!/data/data/com.termux/files/usr/bin/sh");
    expect(script).toContain('export HOME="/data/data/com.termux/files/home"');
    expect(script).toContain('export PREFIX="/data/data/com.termux/files/usr"');
    expect(script).toContain('if [ ! -f "$HOME/hermes-bubble.sh" ]; then');
    expect(script).toContain("Run the Hermes Bubble installer first");
    expect(script).toContain("command -v hermes >/dev/null");
  });

  it("single-quotes shell values safely", () => {
    const script = buildHermesBubbleLaunchScript({ model: "deepseek-chat'quote" });

    expect(script).toContain("model='deepseek-chat'\"'\"'quote'");
  });
});

describe("buildHermesBubbleStopScript", () => {
  it("kills the background Hermes bubble process if running", () => {
    const script = buildHermesBubbleStopScript();

    expect(script).toContain("#!/data/data/com.termux/files/usr/bin/sh");
    expect(script).toContain("pkill -f hermes-bubble.sh 2>/dev/null");
    expect(script).toContain("Hermes Bubble stopped");
    expect(script).toContain("was not running");
  });
});

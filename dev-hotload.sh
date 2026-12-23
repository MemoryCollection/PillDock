#!/usr/bin/env bash
# 在当前 GNOME Shell 会话中热加载/热重载 PillDock，无需注销重登。
# 前提：已在 Looking Glass 中执行过 global.context.unsafe_mode = true
#   （Alt+F2 输入 lg 回车，在顶部输入框执行后按 Esc 关闭）
# 原理：把代码复制到全新临时目录注入（所有 ES module URI 都是新的），
#   配合 tray/gtype.js 的动态 GObject 类型名，改任意文件都能免注销热重载。
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
UUID="pilldock@local"
TARGET="$HOME/.local/share/gnome-shell/extensions/$UUID"

# 同步项目文件/目录软链接到真实扩展目录（目录名须等于 UUID，供重登后自动加载）
mkdir -p "$TARGET"
for item in "$SRC"/*; do
  name="$(basename "$item")"
  [ -e "$TARGET/$name" ] || [ -L "$TARGET/$name" ] || ln -s "$item" "$TARGET/$name"
done

# 清理过旧的临时注入目录，只保留最近两个（无匹配时忽略）
ls -1dt /tmp/pilldock-dev.* 2>/dev/null | tail -n +3 | xargs -r rm -rf || true

# 每次复制到全新目录，保证所有模块的 import URI 都是新的，绕开 ES module 缓存
WORK="$(mktemp -d /tmp/pilldock-dev.XXXXXX)"
EXT_DIR="$WORK/$UUID"
mkdir -p "$EXT_DIR"
for item in "$SRC"/*; do
  name="$(basename "$item")"
  case "$name" in .git|.workbuddy) continue;; esac
  cp -r "$item" "$EXT_DIR/"
done

JS="(async () => {
  const em = Main.extensionManager;
  const uuid = \"$UUID\";
  const dir = Gio.File.new_for_path(\"$EXT_DIR\");
  em._enabledExtensions = em._getEnabledExtensions();
  em._unloadedExtensions.delete(uuid);
  const old = em.lookup(uuid);
  if (old && old.stateObj) {
    try {
      await old.stateObj.disable();
    } catch (e) {
      logError(e);
    }
  }
  const ext = em.createExtensionObject(uuid, dir, 2);
  const uri = \`\${dir.get_uri()}/extension.js?reload=\${Date.now()}\`;
  const mod = await import(uri);
  ext.error = \"\";
  ext.stateObj = new mod.default({...ext.metadata, dir, path: dir.get_path()});
  await ext.stateObj.enable();
  em._changeExtensionState(ext, 1);
  global['__pilldock_dev'] = ext.stateObj;
  return \"loaded\";
})()"

RESULT=$(gdbus call --session \
  --dest org.gnome.Shell \
  --object-path /org/gnome/Shell \
  --method org.gnome.Shell.Eval "$JS")

if [[ "$RESULT" == "(false"* ]]; then
  echo "热加载失败：$RESULT"
  echo "请先在 Looking Glass 中开启 unsafe_mode：Alt+F2 → lg → 输入 global.context.unsafe_mode = true → Esc"
  exit 1
fi

echo "已注入/重载：$RESULT"

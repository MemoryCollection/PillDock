#!/usr/bin/env bash
# 在当前 GNOME Shell 会话中热加载/热重载 PillDock，无需注销重登。
# 前提：已在 Looking Glass 中执行过 global.context.unsafe_mode = true
#   （Alt+F2 输入 lg 回车，在顶部输入框执行后按 Esc 关闭）
# 限制：GNOME 45+ 扩展是 ES module 且 GObject.registerClass 类型名在进程内唯一，
#   因此改 tray/ 下含 registerClass 的子模块后需注销重登；
#   仅改 pilldock.js（由 extension.js loader 按时间戳动态加载）可免注销热重载。
set -euo pipefail

# 同步项目文件/目录软链接到真实扩展目录（目录名须等于 UUID）
SRC="$(cd "$(dirname "$0")" && pwd)"
TARGET="$HOME/.local/share/gnome-shell/extensions/pilldock@local"
mkdir -p "$TARGET"
for item in "$SRC"/*; do
  name="$(basename "$item")"
  [ -e "$TARGET/$name" ] || [ -L "$TARGET/$name" ] || ln -s "$item" "$TARGET/$name"
done

JS='(async () => {
  const em = Main.extensionManager;
  const uuid = "pilldock@local";
  const dir = Gio.File.new_for_path(GLib.build_filenamev([
    GLib.get_user_data_dir(), "gnome-shell", "extensions", uuid]));
  em._enabledExtensions = em._getEnabledExtensions();
  let ext = em.lookup(uuid);
  if (ext && ext.stateObj) {
    try {
      await ext.stateObj.disable();
    } catch (e) {
      logError(e);
    }
  }
  if (!ext)
    ext = em.createExtensionObject(uuid, dir, 2);
  const uri = `${dir.get_uri()}/extension.js?reload=${Date.now()}`;
  const mod = await import(uri);
  ext.error = "";
  ext.stateObj = new mod.default({...ext.metadata, dir, path: dir.get_path()});
  await ext.stateObj.enable();
  em._changeExtensionState(ext, 1);
  return "loaded";
})()'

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

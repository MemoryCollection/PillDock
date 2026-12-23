#!/usr/bin/env bash
# 首次把 PillDock 注入当前 GNOME Shell 会话，无需注销重登。
# 前提：已在 Looking Glass 中执行过 global.context.unsafe_mode = true
#   （Alt+F2 输入 lg 回车，在顶部输入框执行后按 Esc 关闭）
# 注意：GNOME 45+ 扩展是 ES module 且按 URI 缓存，import 过一次后
#   再改 extension.js 无法真正重新加载代码（这也是 GNOME 50 废弃
#   ReloadExtension 的原因）；改代码后需注销重登验证。
set -euo pipefail

JS='(async () => {
  const em = Main.extensionManager;
  const uuid = "pilldock@local";
  em._enabledExtensions = em._getEnabledExtensions();
  let ext = em.lookup(uuid);
  if (ext) {
    await em.reloadExtension(ext);
  } else {
    ext = em.createExtensionObject(uuid, Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), "gnome-shell", "extensions", uuid])), 2);
    await em.loadExtension(ext);
  }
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

// 为开发期热重载生成唯一的 GObject 类型名。
// GNOME Shell 进程内 GObject.registerClass 注册的类型名无法注销，
// 因此每次以全新路径重新导入模块时用动态名避开冲突。
let seq = 0;

export function gtype(base) {
    return `PillDock_${base}_${Date.now()}_${++seq}_${Math.floor(Math.random() * 1e6)}`;
}

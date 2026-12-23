// PillDock 托盘宿主：把 AppIndicator / KStatusNotifierItem 图标挂到 Dock 的托盘区，
// 而不是 GNOME 顶栏（Main.panel.statusArea）。
import Clutter from 'gi://Clutter';
import St from 'gi://St';

let container = null;
let itemSize = 40;
const icons = new Map(); // statusIcon -> {wrapper, visibleId}
let onChange = null;

export function setContainer(actor, options = {}) {
    container = actor;
    if (options.itemSize)
        itemSize = options.itemSize;
}

export function getContainer() {
    return container;
}

// 托盘图标挂载/移除/可见性/PID 变化时通知 Dock 重算运行区（用于按 PID 去重）
export function setOnChange(callback) {
    onChange = callback;
}

export function notifyChange() {
    try {
        onChange?.();
    } catch (e) {
        logError(e, 'PillDock: tray change callback failed');
    }
}

export function addIcon(statusIcon) {
    if (!container)
        throw new Error('PillDock tray container is not set');

    if (icons.has(statusIcon))
        return;

    // 去掉顶栏主题附加的 padding，保证与运行中程序图标视觉一致
    statusIcon.set_style(
        '-natural-hpadding: 0px; -minimum-hpadding: 0px; padding: 0px;');

    // PanelMenu.Button 构造时会创建 this.container = new St.Bin({child: this})，
    // 把它放进与程序图标同尺寸的 wrapper 中（与 Main.panel.addToStatusArea 一致）
    const inner = statusIcon.container ?? statusIcon;
    const wrapper = new St.Bin({
        width: itemSize,
        height: itemSize,
        xAlign: Clutter.ActorAlign.CENTER,
        yAlign: Clutter.ActorAlign.CENTER,
    });
    wrapper.set_pivot_point(0.5, 1.0);
    wrapper.set_child(inner);

    // 图标就绪/状态切换会改变 visible，需同步刷新运行区去重
    const visibleId = statusIcon.connect('notify::visible', () => notifyChange());
    const destroyId = statusIcon.connect('destroy', () => {
        icons.delete(statusIcon);
        statusIcon.disconnect(destroyId);
        statusIcon.disconnect(visibleId);
        wrapper.destroy();
        notifyChange();
    });
    container.add_child(wrapper);
    icons.set(statusIcon, {wrapper, visibleId, destroyId});
    notifyChange();
}

export function removeIcon(statusIcon) {
    const rec = icons.get(statusIcon);
    if (!rec)
        return;
    icons.delete(statusIcon);
    if (statusIcon.disconnect) {
        statusIcon.disconnect(rec.visibleId);
        statusIcon.disconnect(rec.destroyId);
    }
    rec.wrapper.destroy();
    notifyChange();
}

export function getIcons() {
    return [...icons.keys()];
}

export function getIconActors() {
    return [...icons.values()].map(rec => rec.wrapper);
}

// 当前可见托盘图标对应的 PID 集合，仅用作运行区去重依据
export function getTrayPids() {
    const pids = new Set();
    for (const statusIcon of icons.keys()) {
        try {
            if (!statusIcon.visible)
                continue;
            const pid = statusIcon.pid;
            if (Number.isInteger(pid) && pid > 0)
                pids.add(pid);
        } catch (e) {
            // 忽略已销毁的图标
        }
    }
    return pids;
}

export function clear() {
    [...icons.keys()].forEach(i => i.destroy());
    icons.clear();
    notifyChange();
}

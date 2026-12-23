// PillDock 托盘宿主：把 AppIndicator / KStatusNotifierItem 图标挂到 Dock 的托盘区，
// 而不是 GNOME 顶栏（Main.panel.statusArea）。
import Clutter from 'gi://Clutter';
import St from 'gi://St';

let container = null;
let itemSize = 40;
const icons = new Map(); // statusIcon -> 统一尺寸的 wrapper actor

export function setContainer(actor, options = {}) {
    container = actor;
    if (options.itemSize)
        itemSize = options.itemSize;
}

export function getContainer() {
    return container;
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
    container.add_child(wrapper);

    const id = statusIcon.connect('destroy', () => {
        statusIcon.disconnect(id);
        icons.delete(statusIcon);
        wrapper.destroy();
    });
    icons.set(statusIcon, wrapper);
}

export function removeIcon(statusIcon) {
    const wrapper = icons.get(statusIcon);
    if (!wrapper)
        return;
    icons.delete(statusIcon);
    wrapper.destroy();
}

export function getIcons() {
    return [...icons.keys()];
}

export function getIconActors() {
    return [...icons.values()];
}

export function clear() {
    [...icons.keys()].forEach(i => i.destroy());
    icons.clear();
}

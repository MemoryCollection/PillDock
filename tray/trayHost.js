// PillDock 托盘宿主：把 AppIndicator / KStatusNotifierItem 图标挂到 Dock 的托盘区，
// 而不是 GNOME 顶栏（Main.panel.statusArea）。

let container = null;
const icons = new Set();

export function setContainer(actor) {
    container = actor;
}

export function getContainer() {
    return container;
}

export function addIcon(statusIcon) {
    if (!container)
        throw new Error('PillDock tray container is not set');

    if (icons.has(statusIcon))
        return;

    icons.add(statusIcon);

    // PanelMenu.Button 构造时会创建 this.container = new St.Bin({child: this})，
    // 因此应把外层 container 加入托盘（与 Main.panel.addToStatusArea 一致）
    const actor = statusIcon.container ?? statusIcon;
    container.add_child(actor);

    const id = statusIcon.connect('destroy', () => {
        statusIcon.disconnect(id);
        icons.delete(statusIcon);
    });
}

export function removeIcon(statusIcon) {
    icons.delete(statusIcon);
    const actor = statusIcon.container ?? statusIcon;
    if (container && actor.get_parent() === container)
        container.remove_child(actor);
}

export function getIcons() {
    return [...icons];
}

export function clear() {
    [...icons].forEach(i => i.destroy());
    icons.clear();
}

// 卷宗与设备区：参考 ubuntu/dash-to-dock 的 locations.js（Removables）精简实现。
// 通过 Gio.VolumeMonitor 跟踪可移动卷/挂载点，提供打开、挂载、卸载、弹出操作。
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FALLBACK_ICON = 'drive-harddisk-symbolic';

export class MountsProvider {
    constructor({showNetwork = true, onlyMounted = false, onChange = null} = {}) {
        this._showNetwork = showNetwork;
        this._onlyMounted = onlyMounted;
        this._onChange = onChange;
        this._monitor = Gio.VolumeMonitor.get();
        this._signals = [
            this._monitor.connect('volume-added', () => this._notify()),
            this._monitor.connect('volume-removed', () => this._notify()),
            this._monitor.connect('volume-changed', () => this._notify()),
            this._monitor.connect('mount-added', () => this._notify()),
            this._monitor.connect('mount-removed', () => this._notify()),
            this._monitor.connect('mount-changed', () => this._notify()),
        ];
    }

    destroy() {
        for (const id of this._signals)
            this._monitor.disconnect(id);
        this._signals = [];
        this._monitor = null;
        this._onChange = null;
    }

    setOptions({showNetwork, onlyMounted}) {
        this._showNetwork = showNetwork;
        this._onlyMounted = onlyMounted;
        this._notify();
    }

    _notify() {
        if (this._onChange)
            this._onChange(this.getEntries());
    }

    getEntries() {
        const entries = [];
        for (const volume of this._monitor.get_volumes()) {
            if (!this._showNetwork &&
                volume.get_identifier('class') === 'network')
                continue;

            const mount = volume.get_mount();
            if (mount) {
                if (mount.is_shadowed())
                    continue;
                if (!mount.can_eject() && !mount.can_unmount())
                    continue;
            } else {
                if (this._onlyMounted)
                    continue;
                if (!volume.can_mount() && !volume.can_eject())
                    continue;
            }

            const id = volume.get_uuid() || volume.get_name();
            entries.push({
                id,
                name: mount?.get_name() || volume.get_name(),
                gicon: mount?.get_icon() || volume.get_icon(),
                volume,
                mount,
            });
        }
        return entries;
    }
}

function makeOperation() {
    const op = new Gio.MountOperation();
    op.set_anonymous(false);
    return op;
}

function finishAsync(obj, result, method) {
    try {
        obj[method](result);
        return true;
    } catch (e) {
        logError(e, 'PillDock mount operation failed');
        Main.notifyError('PillDock', e.message);
        return false;
    }
}

export function openEntry(entry) {
    const openMount = mount => {
        const location = mount.get_default_location() ?? mount.get_root();
        if (!location) {
            Main.notifyError('PillDock', '设备没有可打开的挂载位置');
            return;
        }
        try {
            Gio.AppInfo.launch_default_for_uri(
                location.get_uri(), global.create_app_launch_context(0, -1));
        } catch (e) {
            logError(e, 'PillDock open mount failed');
            Main.notifyError('PillDock', e.message);
        }
    };

    if (entry.mount) {
        openMount(entry.mount);
        return;
    }
    const {volume} = entry;
    volume.mount(Gio.MountMountFlags.NONE, makeOperation(), null, (src, res) => {
        if (finishAsync(src, res, 'mount_finish'))
            openMount(src.get_mount());
    });
}

export function mountEntry(entry) {
    if (entry.mount || !entry.volume.can_mount())
        return;
    entry.volume.mount(Gio.MountMountFlags.NONE, makeOperation(), null, (src, res) =>
        finishAsync(src, res, 'mount_finish'));
}

export function unmountEntry(entry) {
    if (!entry.mount?.can_unmount())
        return;
    entry.mount.unmount_with_operation(
        Gio.MountUnmountFlags.NONE, makeOperation(), null, (src, res) =>
            finishAsync(src, res, 'unmount_with_operation_finish'));
}

export function ejectEntry(entry) {
    const removable = entry.volume.can_eject() ? entry.volume : entry.mount;
    if (!removable?.can_eject())
        return;
    removable.eject_with_operation(
        Gio.MountUnmountFlags.NONE, makeOperation(), null, (src, res) =>
            finishAsync(src, res, 'eject_with_operation_finish'));
}

export {FALLBACK_ICON};

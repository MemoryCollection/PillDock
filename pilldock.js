// PillDock 主扩展：底部悬浮 Dock（运行程序 + 托盘）+ 顶部悬浮胶囊占位。
// 托盘引擎移植自 ubuntu/gnome-shell-extension-appindicator（GPLv2+，见 tray/LICENSE）。
import St from 'gi://St';

import * as Extension from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as Interfaces from './tray/interfaces.js';
import {SettingsManager} from './tray/settingsManager.js';
import * as StatusNotifierWatcher from './tray/statusNotifierWatcher.js';
import * as TrayHost from './tray/trayHost.js';
import * as TrayIconsManager from './tray/trayIconsManager.js';
import * as Util from './tray/util.js';
import {Logger} from './tray/logger.js';

const DOCK_STYLE = `
    background-color: rgba(28, 28, 32, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 18px;
    padding: 6px 10px;
    spacing: 8px;
`;

const PILL_STYLE = `
    background-color: rgba(28, 28, 32, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 22px;
`;

export default class PillDockExtension extends Extension.Extension {
    constructor(...args) {
        super(...args);

        Logger.init(this);
        Interfaces.initialize(this);

        this._isEnabled = false;
        this._statusNotifierWatcher = null;
        this._watchDog = new Util.NameWatcher(StatusNotifierWatcher.WATCHER_BUS_NAME);
        this._watchDogId = this._watchDog.connect('vanished',
            () => this._maybeEnableTray());

        // 重载时清理旧看门狗，避免残留
        /* eslint-disable no-undef */
        if (typeof global['--pilldock-extension-on-reload'] === 'function')
            global['--pilldock-extension-on-reload']();

        global['--pilldock-extension-on-reload'] = () => {
            this._watchDog.disconnect(this._watchDogId);
            this._watchDog.destroy();
            this._watchDog = null;
        };
        /* eslint-enable no-undef */
    }

    enable() {
        this._isEnabled = true;
        SettingsManager.initialize(this);
        this._buildUI();
        TrayHost.setContainer(this._trayBox);

        Util.tryCleanupOldIndicators();
        this._maybeEnableTray();
        TrayIconsManager.TrayIconsManager.initialize();
    }

    disable() {
        this._isEnabled = false;
        TrayIconsManager.TrayIconsManager.destroy();

        if (this._statusNotifierWatcher !== null) {
            this._statusNotifierWatcher.destroy();
            this._statusNotifierWatcher = null;
        }

        TrayHost.clear();
        TrayHost.setContainer(null);
        this._destroyUI();
        SettingsManager.destroy();
    }

    _buildUI() {
        // 顶部悬浮胶囊占位
        this._pill = new St.Bin({
            reactive: true,
            width: 240,
            height: 44,
        });
        this._pill.set_style(PILL_STYLE);

        // 底部悬浮 Dock
        this._dock = new St.BoxLayout({
            reactive: true,
            height: 56,
        });
        this._dock.set_style(DOCK_STYLE);

        // 运行中程序区（后续实现）
        this._appsBox = new St.BoxLayout({xExpand: false});
        this._dock.add_child(this._appsBox);

        // 分隔线
        this._separator = new St.Bin({
            width: 1,
            height: 28,
            style: 'background-color: rgba(255, 255, 255, 0.18);',
        });
        this._dock.add_child(this._separator);

        // 系统托盘区
        this._trayBox = new St.BoxLayout({xExpand: false});
        this._dock.add_child(this._trayBox);

        Main.layoutManager.addChrome(this._pill);
        Main.layoutManager.addChrome(this._dock);

        this._monitorsChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._updatePositions());
        this._updatePositions();
    }

    _updatePositions() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        this._pill.set_position(
            monitor.x + Math.floor((monitor.width - this._pill.width) / 2),
            monitor.y + 12);

        // 先让 Dock 按内容自然宽度布局，再水平居中
        this._dock.set_position(monitor.x, monitor.y + monitor.height - 80);
        this._dock.set_position(
            monitor.x + Math.floor((monitor.width - this._dock.width) / 2),
            monitor.y + monitor.height - 12 - this._dock.height);
    }

    _destroyUI() {
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }

        for (const actor of [this._dock, this._pill]) {
            if (!actor)
                continue;
            Main.layoutManager.removeChrome(actor);
            actor.destroy();
        }
        this._dock = null;
        this._pill = null;
        this._appsBox = null;
        this._trayBox = null;
        this._separator = null;
    }

    _maybeEnableTray() {
        if (!this._isEnabled || this._statusNotifierWatcher)
            return;

        if (this._watchDog.nameAcquired && this._watchDog.nameOnBus)
            return;

        this._statusNotifierWatcher = new StatusNotifierWatcher.StatusNotifierWatcher(
            this, this._watchDog);
    }
}

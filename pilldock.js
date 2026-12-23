// PillDock 主扩展：底部悬浮 Dock（运行中程序 + 托盘）+ 顶部悬浮胶囊占位。
// 托盘引擎移植自 ubuntu/gnome-shell-extension-appindicator（GPLv2+，见 tray/LICENSE）。
// 运行区交互参考 ubuntu/dash-to-dock（GPLv2+，见其 LICENSE）。
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Extension from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as Interfaces from './tray/interfaces.js';
import {SettingsManager} from './tray/settingsManager.js';
import * as StatusNotifierWatcher from './tray/statusNotifierWatcher.js';
import * as TrayHost from './tray/trayHost.js';
import * as TrayIconsManager from './tray/trayIconsManager.js';
import * as Util from './tray/util.js';
import {Logger} from './tray/logger.js';

// 运行中程序区与托盘区共用的统一视觉规格
const ICON_SIZE = 34;
const ITEM_SIZE = 40;
const DOCK_HEIGHT = 56;
const MAGNIFY_MAX_SCALE = 1.35;
const MAGNIFY_RADIUS = 140;
const MAGNIFY_DURATION = 140;
const MAX_INDICATOR_DOTS = 3;

const DOCK_STYLE = `
    background-color: rgba(28, 28, 32, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 18px;
    padding: 4px 8px;
    spacing: 6px;
`;

const PILL_STYLE = `
    background-color: rgba(28, 28, 32, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 22px;
`;

const DOT_STYLE = 'background-color: rgba(255, 255, 255, 0.55); border-radius: 3px;';
const DOT_FOCUSED_STYLE = 'background-color: rgba(255, 255, 255, 0.95); border-radius: 3px;';

export default class PillDockExtension extends Extension.Extension {
    constructor(...args) {
        super(...args);

        Logger.init(this);
        Interfaces.initialize(this);

        this._isEnabled = false;
        this._statusNotifierWatcher = null;
        this._appIcons = new Map(); // appId -> {container, button, menu, indicator, dots, signals, app}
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
        this._favorites = AppFavorites.getAppFavorites();
        this._favoritesChangedId = this._favorites.connect(
            'changed', () => this._refreshApps());
        this._menuManager = new PopupMenu.PopupMenuManager(this);

        this._buildUI();
        TrayHost.setContainer(this._trayBox, {itemSize: ITEM_SIZE});

        this._appSystem = Shell.AppSystem.get_default();
        this._appStateChangedId = this._appSystem.connect(
            'app-state-changed', () => this._refreshApps());
        this._focusWindowId = global.display.connect(
            'notify::focus-window', () => this._refreshIndicators());
        this._refreshApps();

        this._stageMotionId = global.stage.connect('motion-event',
            (_stage, event) => {
                this._updateMagnification(event.get_coords());
                return Clutter.EVENT_PROPAGATE;
            });
        this._dockLeaveId = this._dock.connect('leave-event',
            () => this._resetMagnification());
        // Wayland 下鼠标移到应用窗口时 stage motion-event / dock leave-event 会丢失，
        // 轮询 Mutter 始终维护的真实指针位置兜底，保证离开 Dock 后放大必然复位。
        this._magnifyTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60,
            () => {
                this._updateMagnification(global.get_pointer());
                return GLib.SOURCE_CONTINUE;
            });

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

        if (this._appStateChangedId) {
            this._appSystem.disconnect(this._appStateChangedId);
            this._appStateChangedId = 0;
        }
        if (this._focusWindowId) {
            global.display.disconnect(this._focusWindowId);
            this._focusWindowId = 0;
        }
        if (this._favoritesChangedId) {
            this._favorites.disconnect(this._favoritesChangedId);
            this._favoritesChangedId = 0;
        }
        if (this._stageMotionId) {
            global.stage.disconnect(this._stageMotionId);
            this._stageMotionId = 0;
        }
        if (this._magnifyTimerId) {
            GLib.Source.remove(this._magnifyTimerId);
            this._magnifyTimerId = 0;
        }
        this._menuManager = null;
        for (const item of this._appIcons.values())
            this._destroyAppIcon(item);
        this._appIcons.clear();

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
            height: DOCK_HEIGHT,
        });
        this._dock.set_style(DOCK_STYLE);
        // 图标增减导致宽度变化时自动保持水平居中
        this._dockWidthId = this._dock.connect('notify::width',
            () => this._centerDock());

        // 运行中程序区（与托盘区图标规格完全一致）
        this._appsBox = new St.BoxLayout({
            xExpand: false,
            yAlign: Clutter.ActorAlign.END,
        });
        this._dock.add_child(this._appsBox);

        // 分隔线
        this._separator = new St.Bin({
            width: 1,
            height: 28,
            yAlign: Clutter.ActorAlign.CENTER,
            style: 'background-color: rgba(255, 255, 255, 0.18);',
        });
        this._dock.add_child(this._separator);

        // 系统托盘区
        this._trayBox = new St.BoxLayout({
            xExpand: false,
            yAlign: Clutter.ActorAlign.END,
        });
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

        this._centerDock();
    }

    _centerDock() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._dock)
            return;
        this._dock.set_position(
            monitor.x + Math.floor((monitor.width - this._dock.width) / 2),
            monitor.y + monitor.height - 12 - this._dock.height);
    }

    _refreshApps() {
        const running = this._appSystem.get_running();
        const runningMap = new Map(running.map(app => [app.get_id(), app]));
        const desired = new Map();

        // 固定应用优先，按 GNOME 原生收藏顺序（GNOME 50 的 getFavorites 返回 Shell.App 对象）
        for (const favApp of this._favorites.getFavorites()) {
            const id = favApp.get_id();
            const app = runningMap.get(id) ?? favApp;
            if (!desired.has(id))
                desired.set(id, app);
        }
        // 运行中但未固定的应用
        for (const [id, app] of runningMap) {
            if (!desired.has(id))
                desired.set(id, app);
        }

        for (const [id, item] of this._appIcons) {
            if (!desired.has(id)) {
                this._destroyAppIcon(item);
                this._appIcons.delete(id);
            }
        }

        for (const [id, app] of desired) {
            if (!this._appIcons.has(id)) {
                const item = this._createAppIcon(app);
                this._appIcons.set(id, item);
                this._appsBox.add_child(item.container);
            }
        }
        this._refreshIndicators();
    }

    _createAppIcon(app) {
        const icon = app.create_icon_texture(ICON_SIZE);
        icon.reactive = false;
        icon.xAlign = Clutter.ActorAlign.CENTER;
        icon.yAlign = Clutter.ActorAlign.CENTER;

        const button = new St.Button({
            width: ITEM_SIZE,
            height: ITEM_SIZE,
            child: icon,
            xAlign: Clutter.ActorAlign.CENTER,
            yAlign: Clutter.ActorAlign.CENTER,
            accessibleName: app.get_name(),
        });
        button.connect('button-press-event', (actor, event) =>
            this._onAppPress(app, event));

        // 运行指示器：叠在图标底部的小圆点，不占图标尺寸
        const indicator = new St.BoxLayout({
            xAlign: Clutter.ActorAlign.CENTER,
            yAlign: Clutter.ActorAlign.END,
            marginBottom: 3,
        });
        indicator.set_style('spacing: 2px;');
        const dots = [];
        for (let i = 0; i < MAX_INDICATOR_DOTS; i++) {
            const dot = new St.Widget({
                width: 3,
                height: 3,
                style: DOT_STYLE,
            });
            dot.hide();
            indicator.add_child(dot);
            dots.push(dot);
        }

        // 用 BinLayout 让按钮与指示器重叠，保持两区图标规格一致
        const container = new St.Widget({
            layoutManager: new Clutter.BinLayout(),
            width: ITEM_SIZE,
            height: ITEM_SIZE,
        });
        container.add_child(button);
        container.add_child(indicator);
        container.set_pivot_point(0.5, 1.0);

        const menu = new PopupMenu.PopupMenu(button, 0.5, St.Side.BOTTOM);
        // PopupMenu 的 BoxPointer 默认 visible，挂载到 uiGroup 会露在 (0,0) 成为空横条；
        // 创建后立即隐藏，open() 时 BoxPointer 会自行 show()
        menu.actor.hide();
        Main.layoutManager.uiGroup.add_child(menu.actor);
        this._menuManager.addMenu(menu);

        const signals = [
            app.connect('windows-changed', () => this._updateIndicator(item)),
            app.connect('notify::state', () => this._updateIndicator(item)),
        ];

        const item = {container, button, menu, indicator, dots, signals, app};
        this._updateIndicator(item);
        return item;
    }

    _destroyAppIcon(item) {
        for (const id of item.signals)
            item.app.disconnect(id);
        item.menu.destroy();
        item.container.destroy();
    }

    _refreshIndicators() {
        for (const item of this._appIcons.values())
            this._updateIndicator(item);
    }

    // 运行指示器：按窗口数与聚焦状态显示小圆点
    _updateIndicator(item) {
        const windows = item.app.get_windows().filter(w => !w.is_skip_taskbar());
        const focused = windows.some(w => w.has_focus());
        const count = windows.length;
        item.dots.forEach((dot, i) => {
            if (i < count) {
                dot.set_style(focused ? DOT_FOCUSED_STYLE : DOT_STYLE);
                dot.show();
            } else {
                dot.hide();
            }
        });
    }

    // 统一处理左键 / 中键 / 右键与修饰键
    _onAppPress(app, event) {
        const btn = event.get_button();
        const state = event.get_state();
        const ctrl = !!(state & Clutter.ModifierType.CONTROL_MASK);
        const shift = !!(state & Clutter.ModifierType.SHIFT_MASK);

        if (btn === 3) {
            this._showAppMenu(app);
        } else if (btn === 2) {
            this._launchNewWindow(app);
        } else if (btn === 1) {
            if (ctrl)
                this._launchNewWindow(app);
            else if (shift)
                this._minimizeApp(app);
            else
                this._onAppPrimary(app);
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        return Clutter.EVENT_STOP;
    }

    // 左键：无窗口启动 / 单窗口最小化与显示切换 / 多窗口弹出选择菜单
    _onAppPrimary(app) {
        const windows = app.get_windows().filter(w => !w.is_skip_taskbar());
        if (windows.length === 0) {
            app.activate(global.get_current_time());
            return;
        }
        if (windows.length === 1) {
            const win = windows[0];
            if (win.has_focus() && !win.minimized)
                win.minimize();
            else
                win.activate(global.get_current_time());
            return;
        }
        this._showAppMenu(app);
    }

    // Shift+左键：聚焦时最小化，否则激活
    _minimizeApp(app) {
        const windows = app.get_windows().filter(w => !w.is_skip_taskbar());
        if (windows.length === 0) {
            app.activate(global.get_current_time());
            return;
        }
        if (windows.some(w => w.has_focus())) {
            for (const win of windows)
                win.minimize();
        } else {
            for (const win of windows)
                win.activate(global.get_current_time());
        }
    }

    // Ctrl+左键 / 中键：新建窗口（对齐 dash-to-dock launchNewWindow）
    _launchNewWindow(app) {
        if (app.state === Shell.AppState.RUNNING && app.can_open_new_window()) {
            app.open_new_window(-1);
            return;
        }
        const windows = app.get_windows().filter(w => !w.is_skip_taskbar());
        if (windows.length > 0)
            windows[0].activate(global.get_current_time());
        else
            app.activate(global.get_current_time());
    }

    _closeAllWindows(app) {
        for (const win of app.get_windows())
            win.delete(global.get_current_time());
    }

    // 右键菜单：窗口列表、新窗口、应用自定义动作、Pin/Unpin、Quit
    _showAppMenu(app) {
        const menu = this._appIcons.get(app.get_id())?.menu;
        if (!menu)
            return;
        this._resetMagnification();
        if (menu.isOpen)
            menu.close(false);
        menu.removeAll();

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(app.get_name()));

        const windows = app.get_windows().filter(w => !w.is_skip_taskbar());
        for (const win of windows) {
            const title = win.get_title() || app.get_name();
            menu.addAction(title,
                () => win.activate(global.get_current_time()));
        }

        const appInfo = app.get_app_info();
        if (appInfo) {
            const actions = appInfo.list_actions();
            if (app.can_open_new_window() && !actions.includes('new-window')) {
                menu.addAction('新建窗口', () => app.open_new_window(-1));
            }
            for (const action of actions) {
                menu.addAction(appInfo.get_action_name(action),
                    (_, event) => app.launch_action(action, event.get_time(), -1));
            }
        }

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const pinned = this._favorites.isFavorite(app.get_id());
        menu.addAction(pinned ? '取消固定' : '固定到 Dock', () => {
            if (pinned)
                this._favorites.removeFavorite(app.get_id());
            else
                this._favorites.addFavorite(app.get_id());
        });

        if (windows.length > 0) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            const quitLabel = windows.length > 1
                ? `退出 ${windows.length} 个窗口` : '退出';
            menu.addAction(quitLabel, () => this._closeAllWindows(app));
        }

        menu.open(true);
    }

    // macOS 风格放大：靠近鼠标的图标按距离平滑放大，底部对齐向上生长
    _updateMagnification([mx, my]) {
        const dx = this._dock.x;
        const dy = this._dock.y;
        const dw = this._dock.width;
        const dh = this._dock.height;
        const inZone = mx >= dx - 24 && mx <= dx + dw + 24 &&
                       my >= dy - 30 && my <= dy + dh + 24;

        const actors = [
            ...this._appsBox.get_children(),
            ...TrayHost.getIconActors(),
        ];

        for (const actor of actors) {
            let scale = 1;
            if (inZone) {
                const [ax] = actor.get_transformed_position();
                const cx = ax + actor.width / 2;
                const dist = Math.abs(cx - mx);
                if (dist < MAGNIFY_RADIUS) {
                    const t = 1 - dist / MAGNIFY_RADIUS;
                    const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
                    scale = 1 + (MAGNIFY_MAX_SCALE - 1) * eased;
                }
            }

            if (Math.abs((actor._pilldockScale ?? 1) - scale) < 0.01)
                continue;
            actor._pilldockScale = scale;
            actor.ease({
                scaleX: scale,
                scaleY: scale,
                duration: MAGNIFY_DURATION,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    _resetMagnification() {
        const actors = [
            ...(this._appsBox?.get_children() ?? []),
            ...TrayHost.getIconActors(),
        ];
        for (const actor of actors) {
            if ((actor._pilldockScale ?? 1) === 1)
                continue;
            actor._pilldockScale = 1;
            actor.ease({
                scaleX: 1,
                scaleY: 1,
                duration: MAGNIFY_DURATION,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
    }

    _destroyUI() {
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        if (this._dockWidthId && this._dock) {
            this._dock.disconnect(this._dockWidthId);
            this._dockWidthId = 0;
        }
        if (this._dockLeaveId && this._dock) {
            this._dock.disconnect(this._dockLeaveId);
            this._dockLeaveId = 0;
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

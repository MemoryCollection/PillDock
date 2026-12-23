// PillDock 主扩展：底部悬浮 Dock（运行中程序 + 托盘）+ 顶部悬浮胶囊占位。
// 托盘引擎移植自 ubuntu/gnome-shell-extension-appindicator（GPLv2+，见 tray/LICENSE）。
// 运行区交互参考 ubuntu/dash-to-dock（GPLv2+，见其 LICENSE）。
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Extension from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as Mounts from './mounts.js';
import {Intellihide, IntellihideMode} from './intellihide.js';
import {PillStatusIndicators} from './pillStatus.js';
import * as Interfaces from './tray/interfaces.js';
import {gtype} from './tray/gtype.js';
import {SettingsManager} from './tray/settingsManager.js';
import * as StatusNotifierWatcher from './tray/statusNotifierWatcher.js';
import * as TrayHost from './tray/trayHost.js';
import * as TrayIconsManager from './tray/trayIconsManager.js';
import * as Util from './tray/util.js';
import {Logger} from './tray/logger.js';

// 运行中程序区与托盘区共用的统一视觉规格
const ICON_SIZE = 34;
const ITEM_SIZE = 40;
// 托盘图标降为次级层级：仍占 40px 槽位与基线对齐，但字形更小、不与应用图标抢重心
const TRAY_ICON_SIZE = 20;
const DOCK_HEIGHT = 56;
const PILL_HEIGHT = 44;
// 吸顶模式底板几何（在定版轮廓基础上压低高度，弧线与圆角等比收敛）
const DOCKED_PILL_HEIGHT = 36;
const DOCKED_TIP = 10;    // 顶边向左右挑出的尖角
const DOCKED_CUT = 10;    // 弧线内收到竖直段的高度
const DOCKED_RADIUS = 15; // 底部大圆角
const MAGNIFY_MAX_SCALE = 1.35;
const MAGNIFY_RADIUS = 140;
const MAGNIFY_DURATION = 140;
const MAX_INDICATOR_DOTS = 3;
const DRAG_THRESHOLD = 8;
// 名称气泡：位于 Dock 上方的偏移量与淡入淡出时长
const LABEL_BUBBLE_OFFSET = 46;
const LABEL_BUBBLE_FADE = 120;

// 胶囊内部排版方案：分组（带分隔线）/ 极简（无分隔线）
const PILL_LAYOUTS = {
    grouped: {
        height: 40, radius: '20px', pad: '0 12px', gap: '7px',
        separators: true, clockSize: 13,
    },
    minimal: {
        height: 38, radius: '19px', pad: '0 14px', gap: '10px',
        separators: false, clockSize: 14,
    },
};

// 内置样式表：每套含 dark / light 两套配色，几何参数共用。
// dock-style 选 classic / pill / matte，color-scheme 选 auto / dark / light。
const STYLE_PRESETS = {
    classic: {
        dockHeight: 56, pillHeight: 44,
        radiusDock: '18px', radiusPill: '22px',
        padDock: '4px 8px', padPill: '0 10px',
        gapDock: '6px', gapPill: '4px',
        sepPad: '0px',
        dark: {
            bg: 'rgba(28, 28, 32, 0.72)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            hi: 'rgba(255, 255, 255, 0.10)',
            shadow: '0 8px 30px rgba(0, 0, 0, 0.42)',
            fg: '#f2f2f2', sep: 'rgba(255, 255, 255, 0.18)',
        },
        light: {
            bg: 'rgba(246, 246, 248, 0.76)',
            border: '1px solid rgba(0, 0, 0, 0.10)',
            hi: 'rgba(255, 255, 255, 0.70)',
            shadow: '0 8px 28px rgba(30, 36, 60, 0.16)',
            fg: '#232326', sep: 'rgba(0, 0, 0, 0.14)',
        },
    },
    pill: {
        dockHeight: 52, pillHeight: 40,
        radiusDock: '999px', radiusPill: '999px',
        padDock: '4px 10px', padPill: '0 14px',
        gapDock: '4px', gapPill: '6px',
        sepPad: '0px',
        dark: {
            bg: 'rgba(24, 24, 27, 0.90)',
            border: '0px solid transparent',
            hi: 'rgba(255, 255, 255, 0.08)',
            shadow: '0 6px 26px rgba(0, 0, 0, 0.38)',
            fg: '#f4f4f5', sep: 'rgba(255, 255, 255, 0.16)',
        },
        light: {
            bg: 'rgba(255, 255, 255, 0.92)',
            border: '0px solid transparent',
            hi: 'rgba(255, 255, 255, 0.85)',
            shadow: '0 6px 24px rgba(30, 36, 60, 0.14)',
            fg: '#1f1f22', sep: 'rgba(0, 0, 0, 0.12)',
        },
    },
    matte: {
        dockHeight: 56, pillHeight: 44,
        radiusDock: '12px', radiusPill: '14px',
        padDock: '4px 8px', padPill: '0 10px',
        gapDock: '5px', gapPill: '3px',
        sepPad: '0px',
        dark: {
            bg: 'rgba(22, 22, 25, 0.98)',
            border: '1px solid rgba(255, 255, 255, 0.07)',
            hi: 'rgba(255, 255, 255, 0.05)',
            shadow: '0 4px 18px rgba(0, 0, 0, 0.30)',
            fg: '#e8e8ea', sep: 'rgba(255, 255, 255, 0.10)',
        },
        light: {
            bg: 'rgba(250, 250, 251, 0.98)',
            border: '1px solid rgba(0, 0, 0, 0.07)',
            hi: 'rgba(255, 255, 255, 0.60)',
            shadow: '0 4px 16px rgba(30, 36, 60, 0.10)',
            fg: '#2a2a2d', sep: 'rgba(0, 0, 0, 0.09)',
        },
    },
    // 精致分组：图标槽位留呼吸空间，分区细分隔线两侧留白，网格按钮独立成块
    refined: {
        dockHeight: 56, pillHeight: 40,
        radiusDock: '18px', radiusPill: '20px',
        padDock: '4px 8px', padPill: '0 12px',
        gapDock: '2px', gapPill: '7px',
        sepPad: '6px',
        dark: {
            bg: 'rgba(26, 28, 34, 0.86)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            hi: 'rgba(255, 255, 255, 0.10)',
            shadow: '0 10px 32px rgba(0, 0, 0, 0.46)',
            fg: '#f1f2f5', sep: 'rgba(255, 255, 255, 0.20)',
        },
        light: {
            bg: 'rgba(250, 250, 252, 0.90)',
            border: '1px solid rgba(0, 0, 0, 0.10)',
            hi: 'rgba(255, 255, 255, 0.70)',
            shadow: '0 10px 30px rgba(30, 36, 60, 0.18)',
            fg: '#1f2128', sep: 'rgba(0, 0, 0, 0.14)',
        },
    },
};

function buildSurfaceStyle(preset, c, radius, pad, gap, fg) {
    return `
        background-color: ${c.bg};
        border: ${c.border};
        border-radius: ${radius};
        box-shadow: ${c.shadow}, inset 0 1px 0 ${c.hi};
        padding: ${pad};
        spacing: ${gap};
        ${fg ? `color: ${fg};` : ''}
    `;
}

// 吸顶模式底板：清空 CSS 圆角背景，改由 St.DrawingArea 自绘异形轮廓
function buildDockedPillStyle(pad, gap, fg) {
    return `
        background-color: transparent;
        border: 0px solid transparent;
        border-radius: 0px;
        box-shadow: none;
        padding: ${pad};
        spacing: ${gap};
        ${fg ? `color: ${fg};` : ''}
    `;
}

// 解析 rgba(r, g, b, a) / rgb(...) 为 0..1 的浮点分量，供 Cairo 自绘使用
function parseCssRgba(css, fallback = [0, 0, 0, 1]) {
    const m = String(css).match(
        /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
    if (!m)
        return fallback;
    return [
        Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255,
        m[4] === undefined ? 1 : Number(m[4]),
    ];
}

// 吸顶胶囊底板轮廓：顶边挑出尖角 → 二次贝塞尔弧线内收 → 竖直段 → 底部大圆角
function traceDockedPill(cr, width, height, tip, cut, r) {
    const left = tip, right = width - tip;
    const yr = height - r;
    cr.moveTo(0, 0);
    cr.lineTo(width, 0);
    // 右上 Q(right, 0) (right, cut) 展开为三次贝塞尔
    cr.curveTo(width - (2 * tip) / 3, 0, right, cut / 3, right, cut);
    cr.lineTo(right, yr);
    cr.arc(right - r, yr, r, 0, Math.PI / 2);
    cr.lineTo(left + r, height);
    cr.arc(left + r, yr, r, Math.PI / 2, Math.PI);
    cr.lineTo(left, cut);
    // 左上 Q(left, 0) (0, 0)
    cr.curveTo(left, cut / 3, (2 * tip) / 3, 0, 0, 0);
    cr.closePath();
}

// 吸顶异形底板：GNOME 50 已移除 Clutter.Canvas，改用 St.DrawingArea
// 覆写 vfunc_repaint() 并用 Cairo 自绘轮廓；作为 _pill 下方的独立背景层。
const PillDockedBackdrop = GObject.registerClass({
    GTypeName: gtype('PillDockedBackdrop'),
}, class PillDockedBackdrop extends St.DrawingArea {
    _init(owner) {
        super._init({reactive: false, can_focus: false});
        this._owner = owner;
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        this._owner?._drawPillBackdrop(cr, width, height);
    }
});

// 构造期的默认样式，enable() 后由 _applyStyle() 按设置覆盖
const DOCK_STYLE = buildSurfaceStyle(
    STYLE_PRESETS.classic, STYLE_PRESETS.classic.dark,
    STYLE_PRESETS.classic.radiusDock, STYLE_PRESETS.classic.padDock,
    STYLE_PRESETS.classic.gapDock);
const PILL_STYLE = buildSurfaceStyle(
    STYLE_PRESETS.classic, STYLE_PRESETS.classic.dark,
    STYLE_PRESETS.classic.radiusPill, STYLE_PRESETS.classic.padPill,
    STYLE_PRESETS.classic.gapPill, STYLE_PRESETS.classic.dark.fg);

// GNOME 顶栏内置角色：排序时放在扩展指示器之后
const PANEL_INTERNAL_ROLES = new Set([
    'screenRecording', 'screenSharing', 'dwellClick', 'a11y',
]);

const DOT_STYLE = 'background-color: rgba(255, 255, 255, 0.55); border-radius: 3px;';
const DOT_FOCUSED_STYLE = 'background-color: rgba(255, 255, 255, 0.95); border-radius: 3px;';
const DRAG_PLACEHOLDER_STYLE = `
    background-color: rgba(255, 255, 255, 0.08);
    border: 1px dashed rgba(255, 255, 255, 0.35);
    border-radius: 10px;
`;

export default class PillDockExtension extends Extension.Extension {
    constructor(...args) {
        super(...args);

        Logger.init(this);
        Interfaces.initialize(this);

        this._isEnabled = false;
        this._statusNotifierWatcher = null;
        this._appIcons = new Map(); // appId -> {container, button, menu, indicator, dots, signals, app}
        this._mountIcons = new Map(); // volumeId -> {container, button, menu, icon, entry}
        this._drag = null; // 拖动排序状态
        this._suppressRefresh = false; // 批量重排收藏时抑制 changed 刷新
        this._stageReleaseId = 0;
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
        this._favoritesChangedId = this._favorites.connect('changed', () => {
            if (!this._suppressRefresh)
                this._refreshApps();
        });
        this._menuManager = new PopupMenu.PopupMenuManager(this);

        this._buildUI();
        TrayHost.setContainer(this._trayBox, {itemSize: ITEM_SIZE});

        this._appSystem = Shell.AppSystem.get_default();
        this._appStateChangedId = this._appSystem.connect(
            'app-state-changed', () => this._refreshApps());
        this._focusWindowId = global.display.connect(
            'notify::focus-window', () => this._refreshIndicators());
        // getSettings() 每次返回新实例，必须持有单一实例，否则临时实例被 GC 后
        // changed 信号处理器失效（设置界面切换开关不会触发刷新）。
        const settings = this._settings = this.getSettings();
        // 托盘与运行区统一配置：托盘图标尺寸/间距/效果锁定为与运行区一致，
        // 不单独暴露，避免调整后出现两套规格或触发托盘图标重建崩溃。
        if (settings.get_int('icon-size') !== ICON_SIZE)
            settings.set_int('icon-size', ICON_SIZE);
        // 托盘图标降为次级层级：仍在 40px 槽位内居中，但字形更小
        if (settings.get_int('tray-icon-size') !== TRAY_ICON_SIZE)
            settings.set_int('tray-icon-size', TRAY_ICON_SIZE);
        if (settings.get_boolean('compact-mode-enabled'))
            settings.set_boolean('compact-mode-enabled', false);
        for (const key of ['icon-saturation', 'icon-brightness', 'icon-contrast']) {
            if (settings.get_double(key) !== 0)
                settings.set_double(key, 0);
        }
        this._settingsChangedIds = [
            settings.connect('changed::show-mounts', () => this._syncMounts()),
            settings.connect('changed::show-mounts-only-mounted',
                () => this._syncMounts()),
            settings.connect('changed::show-mounts-network', () => this._syncMounts()),
            settings.connect('changed::show-apps-button',
                () => this._syncShowAppsButton()),
            settings.connect('changed::hide-overview-dash',
                () => this._syncOverviewDash()),
            settings.connect('changed::takeover-top-panel',
                () => this._syncTopPanel()),
            settings.connect('changed::takeover-system-menu',
                () => this._syncTopPanel()),
            settings.connect('changed::dock-style', () => this._applyStyle()),
            settings.connect('changed::color-scheme', () => this._applyStyle()),
            settings.connect('changed::pill-style', () => this._applyStyle()),
            settings.connect('changed::pill-dock-mode', () => this._applyStyle()),
            settings.connect('changed::pill-show-values', () => this._pillStatus?.sync()),
            settings.connect('changed::dock-show-labels',
                () => this._syncLabelBubbles()),
            settings.connect('changed::pill-show-power', () => this._pillStatus?.sync()),
            settings.connect('changed::pill-show-wifi', () => this._pillStatus?.sync()),
            settings.connect('changed::pill-show-bluetooth', () => this._pillStatus?.sync()),
            settings.connect('changed::pill-smart-mode', () => this._pillStatus?.sync()),
            settings.connect('changed::pill-wifi-threshold', () => this._pillStatus?.sync()),
            settings.connect('changed::dock-dedup-tray', () => this._refreshApps()),
            settings.connect('changed::always-on-top', () => {
                this._syncAlwaysOnTopVisibility();
                this._trackChrome();
                this._scheduleUnredirectUpdate();
            }),
            settings.connect('changed::hide-in-fullscreen',
                () => this._syncAlwaysOnTopVisibility()),
        ];
        // 托盘图标出现/消失/拿到 PID 时，重算运行区去重
        TrayHost.setOnChange?.(() => this._refreshApps());
        // auto 模式跟随 GNOME 系统明暗（org.gnome.desktop.interface color-scheme）
        this._interfaceSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        this._systemSchemeId = this._interfaceSettings.connect(
            'changed::color-scheme', () => {
                if (this._settings?.get_string('color-scheme') === 'auto')
                    this._applyStyle();
            });
        this._applyStyle();
        this._takeoverEnabled = false;
        this._adoptedIndicators = new Map();
        this._pillRoles = new Map();
        this._overviewDash = Main.overview._overview?.controls?.dash ?? null;
        this._overviewDashWasVisible = this._overviewDash?.visible ?? true;
        // 概览显示时兜底：隐藏内置 dash 与可能被 GNOME 重新显示的顶栏
        this._overviewShowingId = Main.overview.connect('showing', () => {
            this._syncOverviewDash();
            if (this._takeoverEnabled && Main.layoutManager.panelBox.visible)
                Main.layoutManager.panelBox.hide();
        });
        this._syncOverviewDash();
        this._mountsProvider = new Mounts.MountsProvider({
            showNetwork: settings.get_boolean('show-mounts-network'),
            onlyMounted: settings.get_boolean('show-mounts-only-mounted'),
            onChange: entries => this._refreshMounts(entries),
        });
        this._syncShowAppsButton();
        this._syncTopPanel();
        this._pillStatus = new PillStatusIndicators({
            container: this._pillGroups.status,
            settings,
            isActive: () => this._takeoverEnabled,
            onChanged: () => this._updatePositions(),
        });
        this._pillStatus.setStyle(this._sysMenuFg, this._sysMenuHover);
        this._pillStatus.sync();
        this._refreshMounts(this._mountsProvider.getEntries());
        this._refreshApps();

        this._stageMotionId = global.stage.connect('motion-event',
            (_stage, event) => {
                const coords = event.get_coords();
                this._updateMagnification(coords);
                this._updateDrag(coords);
                return Clutter.EVENT_PROPAGATE;
            });
        this._stageReleaseId = global.stage.connect('button-release-event',
            (_stage, event) => {
                if (this._drag)
                    this._finishDrag();
                return Clutter.EVENT_PROPAGATE;
            });
        this._dockLeaveId = this._dock.connect('leave-event',
            () => this._resetMagnification());
        // Wayland 下鼠标移到应用窗口时 stage motion-event / dock leave-event 会丢失，
        // 轮询 Mutter 始终维护的真实指针位置兜底，保证放大复位与拖动都可靠。
        this._magnifyTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60,
            () => {
                const [px, py, mask] = global.get_pointer();
                const coords = [px, py];
                this._updateMagnification(coords);
                this._updateDrag(coords);
                this._updateSeparators();
                // panelBox 被 GNOME 以 trackFullscreen 追踪，进概览/全屏切换会被重新显示
                if (this._takeoverEnabled && Main.layoutManager.panelBox.visible)
                    Main.layoutManager.panelBox.hide();
                // Wayland 下 button-release-event 可能丢失，用左键掩码兜底松手
                if (this._drag?.active) {
                    if (mask & Clutter.ModifierType.BUTTON1_MASK)
                        this._drag.sawButton1 = true;
                    else if (this._drag.sawButton1)
                        this._finishDrag();
                }
                return GLib.SOURCE_CONTINUE;
            });

        // 与 dash-to-dock 一致：全屏/铺满窗口时禁止 compositor bypass 直接渲染，
        // 保证作为 chrome 的 Dock 与胶囊能合成在窗口之上（置顶的关键一环）。
        // 除 in-fullscreen-changed/workareas-changed 外，还需像 intellihide 那样
        // 监听每个窗口 actor 的 notify::allocation：窗口最大化/铺满/还原时
        // 不会触发前两个信号，只有 allocation 变化才能让抑制状态及时同步。
        this._unredirectInhibited = false;
        this._unredirectTimeoutId = 0;
        this._unredirectWindowSignals = new Map();
        this._unredirectSignalIds = [
            [global.display, global.display.connect('in-fullscreen-changed',
                () => this._scheduleUnredirectUpdate())],
            [global.display, global.display.connect('workareas-changed',
                () => this._scheduleUnredirectUpdate())],
            // Alt+Tab 切换走 focus-window 变化：切到已最大化的窗口时 allocation
            // 不变、in-fullscreen/workareas 也不变，必须靠此信号触发重算。
            [global.display, global.display.connect('notify::focus-window',
                () => this._scheduleUnredirectUpdate())],
            [global.display, global.display.connect('window-created',
                (display, metaWindow) => {
                    this._trackUnredirectWindow(metaWindow.get_compositor_private());
                    this._scheduleUnredirectUpdate();
                })],
            // dash-to-dock intellihide 同样监听 restacked / monitors-changed：
            // 窗口层级重排或显示器插拔时重算铺满/全屏判定
            [global.display, global.display.connect('restacked',
                () => this._scheduleUnredirectUpdate())],
            [Main.layoutManager, Main.layoutManager.connect('monitors-changed',
                () => this._scheduleUnredirectUpdate())],
            [global.workspace_manager, global.workspace_manager.connect(
                'active-workspace-changed', () => this._scheduleUnredirectUpdate())],
            [this._dock, this._dock.connect('notify::visible',
                () => this._scheduleUnredirectUpdate())],
            [this._pill, this._pill.connect('notify::visible',
                () => this._scheduleUnredirectUpdate())],
        ];
        for (const wa of global.get_window_actors())
            this._trackUnredirectWindow(wa);
        this._updateUnredirect();

        // 完整复刻 dash-to-dock 的 Always on top 守护链（intellihide.js）：
        // 目标框取胶囊与 Dock 的并集，窗口重叠状态变化时联动 unredirect 抑制与显隐。
        this._staticBox = new Clutter.ActorBox();
        this._staticBoxGeometry = null;
        this._hiddenByAlwaysOnTop = false;
        this._intellihide = new Intellihide(
            Main.layoutManager.primaryIndex,
            () => IntellihideMode.ALWAYS_ON_TOP);
        this._intellihideSignalIds = [
            [this._intellihide, this._intellihide.connect('status-changed',
                () => {
                    this._scheduleUnredirectUpdate();
                    this._syncAlwaysOnTopVisibility();
                })],
            [this._dock, this._dock.connect('notify::allocation',
                () => this._updateStaticBox())],
            [this._pill, this._pill.connect('notify::allocation',
                () => this._updateStaticBox())],
        ];
        this._syncAlwaysOnTopVisibility();

        Util.tryCleanupOldIndicators();
        this._maybeEnableTray();
        TrayIconsManager.TrayIconsManager.initialize();
    }

    // 移植自 dash-to-dock docking.js: inhibitsUnredirection / _hasWindowCoveringMonitor /
    // _updateUnredirect。unredirect 由 compositor 引用计数，故只持有单一引用。
    get _inhibitsUnredirection() {
        if (!this._dock?.visible && !this._pill?.visible)
            return false;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return false;
        return monitor.inFullscreen || this._hasWindowCoveringMonitor();
    }

    _hasWindowCoveringMonitor() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return false;
        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        if (workArea.width !== monitor.width ||
            workArea.height !== monitor.height)
            return false;

        const activeWorkspace = global.workspace_manager.get_active_workspace();
        const topWindow = global.get_window_actors().findLast(actor => {
            const metaWindow = actor.get_meta_window();
            if (!metaWindow?.located_on_workspace(activeWorkspace) ||
                !metaWindow.showing_on_its_workspace() ||
                metaWindow.get_window_type() === Meta.WindowType.DESKTOP)
                return false;
            const rect = metaWindow.get_buffer_rect();
            return rect.width > 0 && rect.height > 0 && workArea.overlap(rect);
        })?.get_meta_window();

        return !!topWindow && workArea.equal(topWindow.get_buffer_rect());
    }

    _trackUnredirectWindow(wa) {
        if (!wa || this._unredirectWindowSignals?.has(wa))
            return;
        const ids = [
            wa.connect('notify::allocation', () => this._scheduleUnredirectUpdate()),
            wa.connect('destroy', () => this._untrackUnredirectWindow(wa)),
        ];
        this._unredirectWindowSignals.set(wa, ids);
    }

    _untrackUnredirectWindow(wa) {
        const ids = this._unredirectWindowSignals?.get(wa);
        if (!ids)
            return;
        for (const id of ids) {
            if (wa.disconnect)
                wa.disconnect(id);
        }
        this._unredirectWindowSignals.delete(wa);
    }

    // 窗口切换/最大化有动画，瞬间 buffer_rect 可能还没铺满导致误判为不抑制；
    // 立即算一次，再延时等动画与 modal 的 unredirect 计数稳定后重算兜底。
    _scheduleUnredirectUpdate() {
        this._updateUnredirect();
        if (this._unredirectTimeoutId)
            GLib.Source.remove(this._unredirectTimeoutId);
        this._unredirectTimeoutId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, 250, () => {
                this._unredirectTimeoutId = 0;
                this._updateUnredirect();
                return GLib.SOURCE_REMOVE;
            });
    }

    _updateUnredirect() {
        const inhibit = this._inhibitsUnredirection;
        if (inhibit === this._unredirectInhibited)
            return;
        if (inhibit) {
            Meta.disable_unredirect_for_display?.(global.display);
            global.compositor.disable_unredirect?.();
        } else {
            Meta.enable_unredirect_for_display?.(global.display);
            global.compositor.enable_unredirect?.();
        }
        this._unredirectInhibited = inhibit;
    }

    // 复刻 dash-to-dock docking.js: _updateStaticBox：
    // 目标框是 Dock 与胶囊完全展开时的矩形并集，不受滑动/显隐动画影响。
    _updateStaticBox() {
        if (!this._staticBox || !this._dock || !this._pill)
            return;
        const rects = [];
        for (const actor of [this._dock, this._pill]) {
            const [x, y] = actor.get_position();
            const [w, h] = actor.get_size();
            if (w > 0 && h > 0)
                rects.push({x1: x, y1: y, x2: x + w, y2: y + h});
        }
        if (rects.length === 0)
            return;
        const x1 = Math.min(...rects.map(r => r.x1));
        const y1 = Math.min(...rects.map(r => r.y1));
        const x2 = Math.max(...rects.map(r => r.x2));
        const y2 = Math.max(...rects.map(r => r.y2));
        const geometry = this._staticBoxGeometry;
        if (geometry &&
            geometry.x1 === x1 && geometry.y1 === y1 &&
            geometry.x2 === x2 && geometry.y2 === y2)
            return;
        this._staticBoxGeometry = {x1, y1, x2, y2};
        this._staticBox.init_rect(x1, y1, x2 - x1, y2 - y1);
        this._intellihide?.updateTargetBox(this._staticBox);
    }

    // dash-to-dock IntellihideMode.ALWAYS_ON_TOP 语义：
    // 除全屏窗口外，任何窗口重叠都不触发隐藏；全屏时是否隐藏由设置决定。
    _syncAlwaysOnTopVisibility() {
        if (!this._settings || !this._intellihide)
            return;
        const enabled = this._settings.get_boolean('always-on-top');
        if (enabled && !this._intellihideEnabled) {
            this._intellihideEnabled = true;
            this._updateStaticBox();
            this._intellihide.enable();
        } else if (!enabled && this._intellihideEnabled) {
            this._intellihideEnabled = false;
            this._intellihide.disable();
        }

        const hide = enabled &&
            this._settings.get_boolean('hide-in-fullscreen') &&
            this._intellihide.getOverlapStatus();
        if (hide && !this._hiddenByAlwaysOnTop) {
            this._hiddenByAlwaysOnTop = true;
            this._dock.hide();
            this._pill.hide();
        } else if (!hide && this._hiddenByAlwaysOnTop) {
            this._hiddenByAlwaysOnTop = false;
            this._dock.show();
            if (this._takeoverEnabled)
                this._pill.show();
        }
    }

    // 复刻 dash-to-dock docking.js: _trackDock 的 removeChrome + addChrome：
    // 保证胶囊与 Dock 位于 chrome 层级最上方，气泡始终浮在 Dock 之上。
    _trackChrome() {
        const lm = Main.layoutManager;
        for (const actor of [this._pill, this._dock]) {
            if (!actor)
                continue;
            if (actor.get_parent())
                lm.removeChrome(actor);
            lm.addChrome(actor);
        }
        const parent = this._dock?.get_parent();
        if (parent && this._labelBubble) {
            if (this._labelBubble.get_parent() === parent)
                parent.remove_child(this._labelBubble);
            parent.add_child(this._labelBubble);
        }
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
        if (this._settingsChangedIds) {
            for (const id of this._settingsChangedIds)
                this._settings?.disconnect(id);
            this._settingsChangedIds = [];
        }
        if (this._systemSchemeId) {
            this._interfaceSettings?.disconnect(this._systemSchemeId);
            this._systemSchemeId = 0;
        }
        this._interfaceSettings = null;
        this._settings = null;
        this._mountsProvider?.destroy();
        this._mountsProvider = null;
        for (const item of this._mountIcons.values())
            this._destroyMountIcon(item);
        this._mountIcons.clear();
        if (this._favoritesChangedId) {
            this._favorites.disconnect(this._favoritesChangedId);
            this._favoritesChangedId = 0;
        }
        if (this._stageMotionId) {
            global.stage.disconnect(this._stageMotionId);
            this._stageMotionId = 0;
        }
        if (this._stageReleaseId) {
            global.stage.disconnect(this._stageReleaseId);
            this._stageReleaseId = 0;
        }
        if (this._magnifyTimerId) {
            GLib.Source.remove(this._magnifyTimerId);
            this._magnifyTimerId = 0;
        }
        if (this._unredirectTimeoutId) {
            GLib.Source.remove(this._unredirectTimeoutId);
            this._unredirectTimeoutId = 0;
        }
        if (this._unredirectSignalIds) {
            for (const [obj, id] of this._unredirectSignalIds)
                obj.disconnect(id);
            this._unredirectSignalIds = [];
        }
        if (this._unredirectWindowSignals) {
            for (const wa of [...this._unredirectWindowSignals.keys()])
                this._untrackUnredirectWindow(wa);
            this._unredirectWindowSignals = null;
        }
        if (this._unredirectInhibited) {
            Meta.enable_unredirect_for_display?.(global.display);
            global.compositor.enable_unredirect?.();
            this._unredirectInhibited = false;
        }
        if (this._intellihideSignalIds) {
            for (const [obj, id] of this._intellihideSignalIds)
                obj.disconnect(id);
            this._intellihideSignalIds = [];
        }
        this._intellihide?.destroy();
        this._intellihide = null;
        this._intellihideEnabled = false;
        this._staticBox = null;
        this._staticBoxGeometry = null;
        this._hiddenByAlwaysOnTop = false;
        this._cancelDrag();
        this._menuManager = null;
        for (const item of this._appIcons.values())
            this._destroyAppIcon(item);
        this._appIcons.clear();

        if (this._overviewShowingId) {
            Main.overview.disconnect(this._overviewShowingId);
            this._overviewShowingId = 0;
        }
        this._restoreOverviewDash();
        this._overviewDash = null;
        this._restoreTopPanel();

        TrayHost.setOnChange?.(null);
        TrayHost.clear();
        TrayHost.setContainer(null);
        this._pillStatus?.destroy();
        this._pillStatus = null;
        this._destroyUI();
        SettingsManager.destroy();
    }

    _buildUI() {
        // 顶部悬浮胶囊：接管 GNOME 顶栏的时间日期、扩展指示器与输入法
        this._pill = new St.BoxLayout({
            reactive: true,
            height: PILL_HEIGHT,
            yAlign: Clutter.ActorAlign.CENTER,
        });
        this._pill.set_style(PILL_STYLE);
        // 吸顶模式自绘异形底板：顶边挑尖角、弧线内收、底部大圆角
        this._pillBackdrop = new PillDockedBackdrop(this);
        this._pillBackdrop.hide();

        // 胶囊内分组：系统状态 / 扩展指示器（天气等）/ 时钟 / 输入法。
        // 组间由细分隔线隔开，空分组自动隐藏并连带收起相邻分隔线，
        // 避免顶栏元素（日期、输入法、天气、数值）挤成一长条。
        this._pillGroups = {
            status: new St.BoxLayout({yAlign: Clutter.ActorAlign.CENTER}),
            ext: new St.BoxLayout({yAlign: Clutter.ActorAlign.CENTER}),
            clock: new St.BoxLayout({yAlign: Clutter.ActorAlign.CENTER}),
            input: new St.BoxLayout({yAlign: Clutter.ActorAlign.CENTER}),
        };
        this._pillGroupOrder = ['status', 'ext', 'clock', 'input'];
        this._pillSeparators = [];
        for (const key of this._pillGroupOrder) {
            this._pill.add_child(this._pillGroups[key]);
            if (key === 'input')
                continue;
            const sep = new St.Bin({
                width: 1,
                height: 18,
                yAlign: Clutter.ActorAlign.CENTER,
            });
            sep.hide();
            this._pill.add_child(sep);
            this._pillSeparators.push(sep);
        }

        // 胶囊内自绘的系统菜单图标按钮：点击时把 GNOME 快速设置面板
        // 定位到该按钮下方并打开，不直接搬运原生的 quickSettings 容器。
        this._sysMenuBtn = new St.Button({
            child: new St.Icon({
                icon_name: 'preferences-system-symbolic',
                icon_size: 16,
            }),
            y_align: Clutter.ActorAlign.CENTER,
            track_hover: true,
            reactive: true,
            can_focus: true,
            accessible_name: '系统菜单',
        });
        this._sysMenuBtn.connect('clicked', () => this._onSysMenuClicked());
        this._sysMenuBtn.connect('notify::hover', () => this._refreshSysMenuBtnStyle());

        // 悬停名称气泡：挂在 Dock 同级（uiGroup 为 no_layout，坐标即屏幕坐标），
        // 这样气泡浮在 Dock 上方，且不会跟着图标放大一起缩放变形。
        this._labelBubble = new St.Label({
            text: '',
            visible: false,
            reactive: false,
            yAlign: Clutter.ActorAlign.END,
        });

        // 底部悬浮 Dock
        this._dock = new St.BoxLayout({
            reactive: true,
            height: DOCK_HEIGHT,
        });
        this._dock.set_style(DOCK_STYLE);
        // 图标增减导致宽度变化时自动保持水平居中
        this._dockWidthId = this._dock.connect('notify::width',
            () => this._centerDock());

        // 每个分区套一个固定高度 ITEM_SIZE 的透明框架，统一所有图标尺寸与对齐基线；
        // 空分区时连同相邻分隔线一起隐藏，不占宽度。
        const createFrame = (content) => {
            const frame = new St.Bin({
                height: ITEM_SIZE,
                yAlign: Clutter.ActorAlign.END,
            });
            frame.set_child(content);
            this._dock.add_child(frame);
            return frame;
        };
        const createBox = () => new St.BoxLayout({
            xExpand: false,
            yAlign: Clutter.ActorAlign.END,
        });

        this._separators = [];
        this._separatorLines = [];
        const addSeparator = () => {
            // 1px 细线放进带左右内边距的外壳：内边距负责分区留白，
            // 背景色只画在线上，避免整条被涂成宽色块。
            const line = new St.Widget({
                width: 1,
                height: 26,
                style: 'background-color: rgba(255, 255, 255, 0.18);',
            });
            const sep = new St.Bin({
                yAlign: Clutter.ActorAlign.CENTER,
                child: line,
            });
            sep.hide();
            this._dock.add_child(sep);
            this._separators.push(sep);
            this._separatorLines.push(line);
        };

        // 运行中程序区
        this._appsBox = createBox();
        this._appsFrame = createFrame(this._appsBox);

        addSeparator();
        // 卷宗与设备区（U 盘、移动硬盘、网络卷等）
        this._mountsBox = createBox();
        this._mountsFrame = createFrame(this._mountsBox);

        addSeparator();
        // 系统托盘区
        this._trayBox = createBox();
        this._trayFrame = createFrame(this._trayBox);

        addSeparator();
        // 「显示应用程序」按钮（打开 GNOME 应用网格）
        this._showAppsBtn = this._createShowAppsButton();
        this._launcherFrame = createFrame(this._showAppsBtn);
        this._updateSeparators();

        // 底板先于胶囊加入，保证始终位于胶囊文字下方（reactive: false 不参与输入）
        Main.layoutManager.addChrome(this._pillBackdrop);
        Main.layoutManager.addChrome(this._pill);
        Main.layoutManager.addChrome(this._dock);
        // 气泡作为 Dock 的同级节点，浮在 Dock 上方
        this._dock.get_parent()?.add_child(this._labelBubble);
        this._dock.connect('notify::visible', () => this._hideLabelBubble());
        // 胶囊宽度随指示器增减变化时保持水平居中，并重绘吸顶底板
        this._pillWidthId = this._pill.connect('notify::width', () => {
            this._syncPillBackdrop();
            this._updatePositions();
        });

        this._monitorsChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._updatePositions());
        this._updatePositions();
    }

    _applyStyle() {
        if (!this._settings || !this._dock || !this._pill)
            return;
        const styleName = this._settings.get_string('dock-style');
        const preset = STYLE_PRESETS[styleName] ?? STYLE_PRESETS.classic;
        const layout = PILL_LAYOUTS[this._settings.get_string('pill-style')] ??
            PILL_LAYOUTS.grouped;
        const scheme = this._settings.get_string('color-scheme');
        const systemDark =
            this._interfaceSettings?.get_string('color-scheme') === 'prefer-dark';
        const dark = scheme === 'dark' || (scheme === 'auto' && systemDark);
        const c = dark ? preset.dark : preset.light;

        const docked = this._settings.get_string('pill-dock-mode') === 'docked';
        this._dockedMode = docked;
        this._pillColors = c;
        this._dock.height = preset.dockHeight;
        this._pill.height = docked ? DOCKED_PILL_HEIGHT : layout.height;
        this._dock.set_style(buildSurfaceStyle(preset, c,
            preset.radiusDock, preset.padDock, preset.gapDock));
        if (docked) {
            this._pill.set_style(buildDockedPillStyle(
                layout.pad, layout.gap, c.fg));
            this._pillBackdrop.show();
            this._syncPillBackdrop();
        } else {
            this._pillBackdrop.hide();
            this._pill.set_style(buildSurfaceStyle(preset, c,
                layout.radius, layout.pad, layout.gap, c.fg));
        }
        this._sysMenuFg = c.fg;
        this._pillFg = c.fg;
        this._sysMenuHover = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.10)';
        this._refreshSysMenuBtnStyle();
        this._refreshShowAppsButtonStyle();
        this._refreshBubbleStyle(dark);
        this._pillStatus?.setStyle(c.fg, this._sysMenuHover);
        for (const sep of this._separators)
            sep.set_style(`padding: ${preset.sepPad};`);
        for (const line of this._separatorLines ?? [])
            line.set_style(`background-color: ${c.sep};`);
        for (const sep of this._pillSeparators ?? [])
            sep.set_style(`background-color: ${c.sep};`);

        // 模式 / 配色切换后统一刷新胶囊内文字并重绘，避免样式残留
        this._refreshPillText();
        this._updatePillSeparators();
        this._updatePositions();
    }

    // 吸顶模式：让底板与胶囊同位置、同尺寸，并触发 Cairo 重绘
    _syncPillBackdrop() {
        if (!this._pillBackdrop || !this._pill)
            return;
        // DrawingArea 的 get_surface_size()/context 已是逻辑坐标且自带 scale，
        // 这里按胶囊逻辑尺寸设置即可，避免与 HiDPI 缩放重复相乘
        this._pillBackdrop.set_size(
            Math.max(1, Math.ceil(this._pill.width)),
            Math.max(1, Math.ceil(this._pill.height)));
        this._pillBackdrop.set_position(this._pill.x, this._pill.y);
        this._pillBackdrop.queue_repaint();
    }

    // DrawingArea vfunc_repaint：width/height 为逻辑坐标，context 已应用 scale。
    // 与 Dock 共用同一 c.bg 透明度；不在底板下方叠实心黑阴影（会透过半透明玻璃
    // 在边缘形成灰黑边），仅保留与 Dock 一致的 1px 描边与顶部内高光。
    _drawPillBackdrop(cr, width, height) {
        const w = width, h = height;
        const c = this._pillColors ?? STYLE_PRESETS.classic.dark;
        const [r, g, b, a] = parseCssRgba(c.bg, [0, 0, 0, 1]);
        // 底板本体
        traceDockedPill(cr, w, h, DOCKED_TIP, DOCKED_CUT, DOCKED_RADIUS);
        cr.setSourceRGBA(r, g, b, a);
        cr.fill();
        // 1px 轮廓描边，与 Dock 的 border 一致
        if (c.border && c.border !== '0px solid transparent') {
            const [br, bg, bb, ba] = parseCssRgba(
                c.border.match(/rgba?\([^)]+\)/)?.[0] ?? '', [1, 1, 1, 0.14]);
            cr.setSourceRGBA(br, bg, bb, ba);
            cr.setLineWidth(1);
            cr.save();
            traceDockedPill(cr, w, h, DOCKED_TIP, DOCKED_CUT, DOCKED_RADIUS);
            cr.clip();
            traceDockedPill(cr, w - 1, h - 1, DOCKED_TIP, DOCKED_CUT, DOCKED_RADIUS);
            cr.stroke();
            cr.restore();
        }
        // 顶部 1px 内高光，与 Dock 的 inset 0 1px 0 c.hi 一致
        if (c.hi) {
            const [hr, hg, hb, ha] = parseCssRgba(c.hi, [1, 1, 1, 0.10]);
            cr.setSourceRGBA(hr, hg, hb, ha);
            cr.setLineWidth(1);
            cr.moveTo(DOCKED_TIP, 0.5);
            cr.lineTo(w - DOCKED_TIP, 0.5);
            cr.stroke();
        }
    }

    // 切换胶囊模式后刷新所有文字：重设时钟、统一字重/颜色并强制重绘
    _refreshPillText() {
        if (!this._pill)
            return;
        this._styleClockLabel();
        this._applyPillFontWeight();
        const walk = (actor) => {
            if (actor instanceof St.Label)
                actor.queue_redraw();
            for (const child of actor.get_children?.() ?? [])
                walk(child);
        };
        walk(this._pill);
    }

    // 胶囊内所有文字统一粗体（时钟、日期、输入法、状态数值、扩展指示器），
    // 并同步内联颜色为当前配色，确保切换模式/配色后文字样式即时刷新
    _applyPillFontWeight() {
        if (!this._pill)
            return;
        const fg = this._pillFg;
        const walk = (actor) => {
            if (actor instanceof St.Label) {
                let style = actor.get_style() ?? '';
                const weight = 'font-weight: 700;';
                style = /font-weight\s*:/.test(style)
                    ? style.replace(/font-weight\s*:\s*[^;]+;?/, weight)
                    : `${style} ${weight}`.trim();
                if (fg)
                    style = style.replace(/(^|;)\s*color\s*:\s*[^;]+/,
                        `$1 color: ${fg}`);
                actor.set_style(style);
                actor.queue_redraw();
            }
            for (const child of actor.get_children?.() ?? [])
                walk(child);
        };
        walk(this._pill);
    }

    // GNOME 原生时钟标签（dateMenu._clockDisplay）统一字号字重；
    // 日期与时间保持同字号，避免大小分级带来的割裂感。
    _styleClockLabel() {
        const rec = this._adoptedIndicators?.get('dateMenu');
        const label = this._findClockLabel(rec?.indicator);
        if (!label)
            return;
        const layout = PILL_LAYOUTS[this._settings?.get_string('pill-style')] ??
            PILL_LAYOUTS.grouped;
        const fg = this._pillFg ?? '#f2f2f2';
        try {
            label.set_style(`
                font-size: ${layout.clockSize}px;
                font-weight: 700;
                color: ${fg};
            `);
        } catch (e) {
            logError(e, 'PillDock: failed to style clock label');
        }
    }

    // 找到 dateMenu 里的时钟文本标签；GNOME 50 为 _clockDisplay，
    // 其他版本则递归查找第一个可见 St.Label 作为兜底。
    _findClockLabel(indicator) {
        const direct = indicator?._clockDisplay;
        if (direct instanceof St.Label)
            return direct;
        const walk = (actor) => {
            if (!actor)
                return null;
            for (const child of actor.get_children()) {
                if (child instanceof St.Label && child.visible)
                    return child;
                const found = walk(child);
                if (found)
                    return found;
            }
            return null;
        };
        return walk(indicator?.container);
    }

    // 分隔线：仅在相邻两组都非空时显示（极简方案全部隐藏）
    _updatePillSeparators() {
        if (!this._pillSeparators?.length || !this._pillGroups)
            return;
        const layout = PILL_LAYOUTS[this._settings?.get_string('pill-style')] ??
            PILL_LAYOUTS.grouped;
        const filled = this._pillGroupOrder.map(key =>
            this._pillGroups[key]?.get_children().some(child => child.visible) ?? false);
        for (let i = 0; i < this._pillSeparators.length; i++) {
            this._pillSeparators[i].visible =
                layout.separators && filled[i] && filled[i + 1];
        }
    }

    _updatePositions() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        this._pill.set_position(
            monitor.x + Math.floor((monitor.width - this._pill.width) / 2),
            monitor.y + (this._dockedMode ? 0 : 12));
        if (this._dockedMode)
            this._syncPillBackdrop();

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

    // ===== 卷宗与设备区 + 显示应用程序按钮 =====
    // ===== 悬停名称气泡（仅运行区与卷宗区，托盘不弹） =====
    _showLabelBubble(text, actor) {
        const bubble = this._labelBubble;
        if (!bubble || !actor || !text)
            return;
        if (!this._settings?.get_boolean('dock-show-labels'))
            return;
        bubble.text = text;
        bubble.show();
        const [x, y] = actor.get_transformed_position();
        // 部分 St 版本的 get_preferred_width/height 返回 [最小, 自然] 数组，需取自然值
        const prefWidth = bubble.get_preferred_width(-1);
        const prefHeight = bubble.get_preferred_height(Array.isArray(prefWidth) ? prefWidth[1] : prefWidth);
        const width = Array.isArray(prefWidth) ? prefWidth[1] : prefWidth;
        const height = Array.isArray(prefHeight) ? prefHeight[1] : prefHeight;
        // 图标以底部中心为锚点放大，中心点需按当前缩放换算
        const scale = actor.scale_x || 1;
        const centerX = x + (actor.width * scale) / 2;
        bubble.set_position(
            Math.round(centerX - width / 2),
            Math.round(y - height - 10));
    }

    _hideLabelBubble() {
        this._labelBubble?.hide();
    }

    // 设置项切换时收起已弹出的气泡
    _syncLabelBubbles() {
        this._hideLabelBubble();
    }

    _refreshBubbleStyle(dark) {
        if (!this._labelBubble)
            return;
        this._labelBubble.set_style(`
            font-size: 11px;
            font-weight: 500;
            padding: 6px;
            border-radius: 8px;
            background-color: ${dark ? 'rgba(245, 246, 250, 0.96)' : 'rgba(28, 30, 36, 0.94)'};
            color: ${dark ? '#1b1d23' : '#f2f3f5'};
            box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32);
        `);
    }

    _createShowAppsButton() {
        const icon = new St.Icon({
            iconName: 'view-app-grid-symbolic',
            iconSize: 22,
        });
        const button = new St.Button({
            width: 36,
            height: 36,
            child: icon,
            xAlign: Clutter.ActorAlign.CENTER,
            yAlign: Clutter.ActorAlign.CENTER,
            track_hover: true,
            accessibleName: '显示应用程序',
        });
        button.connect('clicked', () => this._toggleShowApps());
        button.connect('notify::hover', () => this._refreshShowAppsButtonStyle());
        this._showAppsButton = button;
        const container = new St.Widget({
            layoutManager: new Clutter.BinLayout(),
            width: ITEM_SIZE,
            height: ITEM_SIZE,
        });
        container.add_child(button);
        container.set_pivot_point(0.5, 1.0);
        return container;
    }

    // 网格按钮独立成圆角块，hover 时给出底色，与应用图标区分层次
    _refreshShowAppsButtonStyle() {
        if (!this._showAppsButton)
            return;
        const hover = this._showAppsButton.hover
            ? `background-color: ${this._sysMenuHover ?? 'rgba(255, 255, 255, 0.14)'};`
            : '';
        this._showAppsButton.set_style(`
            border-radius: 11px;
            color: ${this._sysMenuFg ?? '#f2f2f2'};
            ${hover}
        `);
    }

    _toggleShowApps() {
        const controls = Main.overview._overview?.controls;
        if (Main.overview.visible && controls?.appDisplay?.visible)
            Main.overview.hide();
        else
            Main.overview.showApps();
    }

    _syncShowAppsButton() {
        if (!this._showAppsBtn)
            return;
        this._showAppsBtn.visible = this._settings.get_boolean('show-apps-button');
        this._updateSeparators();
    }

    // PillDock 接管概览 dash：默认隐藏 GNOME 内置概览 Dock，避免与悬浮 Dock 重复；
    // 悬浮 Dock 位于 overviewGroup 之上，进入概览时由它充当唯一的 Dock。
    _syncOverviewDash() {
        if (!this._overviewDash || !this._settings)
            return;
        if (this._settings.get_boolean('hide-overview-dash'))
            this._overviewDash.hide();
        else
            this._overviewDash.visible = this._overviewDashWasVisible;
    }

    _restoreOverviewDash() {
        if (this._overviewDash)
            this._overviewDash.visible = this._overviewDashWasVisible;
    }

    // ===== 顶部胶囊接管 GNOME 顶栏指示器 =====
    // 隐藏原生顶栏，把时间/日期（dateMenu）、扩展指示器（天气等）、输入法（keyboard）、
    // 以及可选的系统菜单（quickSettings）搬到胶囊里；并 hook addToStatusArea 让后续
    // 启用的扩展指示器也能自动进入胶囊。disable 时全部恢复原位。
    _syncTopPanel() {
        if (!this._settings || !this._pill)
            return;
        if (!this._settings.get_boolean('takeover-top-panel')) {
            this._restoreTopPanel();
            this._pill.visible = false;
            this._pillStatus?.sync();
            return;
        }
        this._enableTopPanelTakeover();
        // 接管已生效时切换「接管系统菜单」：动态显隐自绘图标按钮
        this._syncSysMenuButton();
        this._pill.visible = true;
        this._pillStatus?.sync();
    }

    // 按 takeover-system-menu 开关在胶囊内显示/隐藏自绘系统菜单图标
    _syncSysMenuButton() {
        if (!this._pill || !this._sysMenuBtn)
            return;
        const want = this._takeoverEnabled &&
            this._settings?.get_boolean('takeover-system-menu');
        if (want) {
            if (!this._pill.contains(this._sysMenuBtn))
                this._pill.add_child(this._sysMenuBtn);
            this._refreshSysMenuBtnStyle();
        } else {
            if (this._pill.contains(this._sysMenuBtn))
                this._pill.remove_child(this._sysMenuBtn);
            // 关闭时若快速设置面板正由该图标展开，一并收起
            const menu = this._quickSettingsMenu();
            if (menu?.isOpen && menu.sourceActor === this._sysMenuBtn)
                menu.close();
        }
        this._updatePositions();
    }

    _refreshSysMenuBtnStyle() {
        if (!this._sysMenuBtn)
            return;
        const hover = this._sysMenuBtn.hover
            ? `background-color: ${this._sysMenuHover ?? 'rgba(255,255,255,0.14)'};`
            : '';
        this._sysMenuBtn.set_style(`
            padding: 5px;
            border-radius: 14px;
            color: ${this._sysMenuFg ?? '#f2f2f2'};
            ${hover}
        `);
    }

    _quickSettingsMenu() {
        return Main.panel.statusArea.quickSettings?.menu ?? null;
    }

    // 点击自绘图标：把快速设置菜单的锚点临时改到图标上，使面板从胶囊下方弹出
    _onSysMenuClicked() {
        const menu = this._quickSettingsMenu();
        if (!menu)
            return;
        if (menu.sourceActor !== this._sysMenuBtn) {
            this._origQuickSettingsSource = menu.sourceActor;
            menu.sourceActor = this._sysMenuBtn;
        }
        if (menu.isOpen)
            menu.close();
        else
            menu.open(true);
    }

    _unadoptIndicator(role) {
        const rec = this._adoptedIndicators.get(role);
        if (!rec)
            return;
        this._adoptedIndicators.delete(role);
        // 扩展被 disable / Shell 重建顶栏时，指示器容器或原父级可能已被 C 侧销毁，
        // 此时访问其属性会先抛 "already disposed" 甚至导致 Shell 崩溃，需整体兜底。
        try {
            // 探测容器与原父级是否仍存活；已 dispose 时读属性会抛异常，
            // 避免对失效 GObject 调用 remove_child / insert_child_at_index
            void rec.container.visible;
            void rec.origParent.visible;
            if (rec.destroyId)
                rec.container.disconnect(rec.destroyId);
            for (const {label, id} of rec.inputModeIds ?? []) {
                try {
                    label.disconnect(id);
                } catch (e) {
                    // label 已被 GNOME 销毁时忽略
                }
            }
            if (rec.group?.contains(rec.container))
                rec.group.remove_child(rec.container);
            else if (this._pill?.contains(rec.container))
                this._pill.remove_child(rec.container);
            rec.container.y_align = rec.origYAlign;
            const idx = Math.min(rec.origIndex, rec.origParent.get_children().length);
            rec.origParent.insert_child_at_index(rec.container, idx);
        } catch (e) {
            logError(e, `PillDock: failed to restore indicator ${role}`);
        }
    }

    _enableTopPanelTakeover() {
        if (this._takeoverEnabled || !this._pill)
            return;
        this._takeoverEnabled = true;
        const panel = Main.panel;
        const lm = Main.layoutManager;
        const panelBox = lm.panelBox;
        this._panelBoxWasVisible = panelBox.visible;
        panelBox.hide();
        // 取消对 panelBox 的 chrome 追踪，去除 affectsStruts 占位与
        // trackFullscreen 强制显示，让工作区从 y=0 开始、胶囊像 Dock 一样纯悬浮
        if (lm._findActor(panelBox) !== -1) {
            lm._untrackActor(panelBox);
            this._panelBoxUntracked = true;
        }

        // 后续扩展通过 addToStatusArea 加入的指示器，自动转投胶囊
        if (!this._origAddToStatusArea) {
            this._origAddToStatusArea = panel.addToStatusArea;
            panel.addToStatusArea = (...args) => {
                const indicator = this._origAddToStatusArea.apply(panel, args);
                if (this._takeoverEnabled)
                    this._adoptIndicator(args[0], indicator);
                return indicator;
            };
        }

        // 采纳现有指示器，按期望顺序排列进胶囊
        const wantSysMenu = this._settings?.get_boolean('takeover-system-menu') ?? false;
        const roles = Object.keys(panel.statusArea);
        // 先放 dateMenu、keyboard，再放扩展指示器，最后放 quickSettings
        roles.sort((a, b) => this._pillRoleRank(a, wantSysMenu) - this._pillRoleRank(b, wantSysMenu));
        for (const role of roles)
            this._adoptIndicator(role, panel.statusArea[role], wantSysMenu);
        this._syncSysMenuButton();
        this._pill.visible = true;
        this._pillStatus?.sync();
    }

    _pillRoleRank(role, wantSysMenu) {
        if (role === 'dateMenu')
            return 1;
        if (role === 'keyboard')
            return 2;
        if (role === 'quickSettings')
            return wantSysMenu ? 3 : 99;
        if (PANEL_INTERNAL_ROLES.has(role))
            return 98;
        return 0; // 第三方扩展指示器（天气等）排在时钟左侧
    }

    // 指示器按功能归入胶囊分组：时钟 / 输入法 / 其余扩展指示器
    _pillGroupForRole(role) {
        if (role === 'dateMenu')
            return this._pillGroups?.clock;
        if (role === 'keyboard')
            return this._pillGroups?.input;
        return this._pillGroups?.ext;
    }

    _shouldAdoptRole(role, wantSysMenu) {
        if (role === 'activities')
            return false;
        // 系统菜单改为胶囊内自绘图标按钮，不再搬运原生 quickSettings 容器
        if (role === 'quickSettings')
            return false;
        // screenRecording / screenSharing / dwellClick / a11y 保持原位（隐藏帧不占空间），
        // 需要时它们仍能显示，但顶栏已隐藏，故放到胶囊里更稳妥
        return !!Main.panel.statusArea[role]?.container;
    }

    _adoptIndicator(role, indicator, wantSysMenu = this._settings?.get_boolean('takeover-system-menu') ?? false) {
        if (!indicator?.container || this._adoptedIndicators.has(role))
            return;
        if (!this._shouldAdoptRole(role, wantSysMenu))
            return;
        const container = indicator.container;
        const origParent = container.get_parent();
        if (!origParent)
            return;
        const origIndex = origParent.get_children().indexOf(container);
        const origYAlign = container.y_align;
        // 指示器所属扩展重载/注销时会自行销毁 container，监听 destroy 及时移除记录，
        // 避免 disable 恢复顶栏时再访问已 dispose 的容器。
        const destroyId = container.connect('destroy', () => {
            if (this._adoptedIndicators.get(role)?.container === container) {
                this._adoptedIndicators.delete(role);
                this._updatePillSeparators();
            }
        });
        const rec = {
            container, origParent, origIndex, origYAlign, destroyId, indicator,
            group: this._pillGroupForRole(role),
        };
        this._adoptedIndicators.set(role, rec);
        origParent.remove_child(container);
        container.y_align = Clutter.ActorAlign.CENTER;
        // 顶栏指示器自带主题内边距，搬进胶囊后统一清零，
        // 让各元素高度一致、垂直居中在同一行上
        container.set_style(
            'padding: 0px; -natural-hpadding: 0px; -minimum-hpadding: 0px;');
        const group = this._pillGroupForRole(role);
        if (group)
            group.add_child(container);
        else
            this._pill.add_child(container);
        this._updatePillSeparators();
        if (role === 'dateMenu')
            this._styleClockLabel();
        if (role === 'keyboard')
            this._installInputModeLabel(indicator, rec);
        this._applyPillFontWeight();
    }

    // GNOME 50 用 IBus InputMode 属性的 symbol 当键盘指示器文字：
    // ibus-rime 中文态是方案首字（「雾」）、英文态是「A」，都不直观。
    // 接管 _indicatorLabels 的 notify::text，按 InputMode 属性改写成「中 / 英」。
    _installInputModeLabel(indicator, rec) {
        const labels = indicator?._indicatorLabels;
        if (!labels)
            return;
        const im = Main.panel.statusArea.keyboard?._inputSourceManager;
        const rewrite = (label) => {
            const text = label.get_text();
            if (text === '中' || text === '英')
                return;
            let english = null;
            const props = im?.currentSource?.properties;
            if (props) {
                for (let i = 0; i < 64; i++) {
                    const p = props.get(i);
                    if (!p)
                        break;
                    if (p.get_key() === 'InputMode') {
                        const sym = p.get_symbol?.()?.get_text?.() ?? '';
                        const lbl = p.get_label?.()?.get_text?.() ?? '';
                        english = sym === 'A' || lbl === 'Abc';
                        break;
                    }
                }
            }
            if (english === null)
                english = text === 'A' || text === 'Abc';
            label.set_text(english ? '英' : '中');
        };
        rec.inputModeIds = [];
        for (const label of Object.values(labels)) {
            rec.inputModeIds.push({
                label,
                id: label.connect('notify::text', () => rewrite(label)),
            });
            rewrite(label);
        }
    }

    _restoreTopPanel() {
        if (!this._takeoverEnabled)
            return;
        this._takeoverEnabled = false;
        if (this._pill)
            this._pill.visible = false;
        this._pillStatus?.sync();
        // 移除自绘系统菜单按钮，并归还快速设置菜单的锚点到原生按钮
        if (this._sysMenuBtn && this._pill?.contains(this._sysMenuBtn))
            this._pill.remove_child(this._sysMenuBtn);
        const menu = this._quickSettingsMenu();
        if (menu) {
            if (menu.sourceActor === this._sysMenuBtn) {
                if (menu.isOpen)
                    menu.close();
                if (this._origQuickSettingsSource)
                    menu.sourceActor = this._origQuickSettingsSource;
            }
            this._origQuickSettingsSource = null;
        }
        for (const role of [...this._adoptedIndicators.keys()])
            this._unadoptIndicator(role);
        this._updatePillSeparators();
        if (this._origAddToStatusArea) {
            Main.panel.addToStatusArea = this._origAddToStatusArea;
            this._origAddToStatusArea = null;
        }
        const lm = Main.layoutManager;
        const panelBox = lm.panelBox;
        // 关键：_trackActor 内部会直接调用 C 侧 Clutter/Meta 方法，若 panelBox
        // 已被 C 侧 dispose（顶栏重建/扩展卸载竞态），JS try/catch 拦不住 SEGV。
        // 先读一个属性探测存活：GJS 对已 dispose 的 GObject 会抛 "already disposed"
        // 异常，可安全捕获；只有确认存活且确实由本扩展 untrack 过才恢复追踪。
        let panelBoxAlive = false;
        try {
            void panelBox.visible;
            panelBoxAlive = true;
        } catch (e) {
            panelBoxAlive = false;
        }
        if (!panelBoxAlive)
            return;
        if (this._panelBoxUntracked && lm.panelBox === panelBox &&
            lm._findActor(panelBox) === -1) {
            this._panelBoxUntracked = false;
            lm._trackActor(panelBox, {affectsStruts: true, trackFullscreen: true});
        }
        if (this._panelBoxWasVisible !== undefined)
            panelBox.visible = this._panelBoxWasVisible;
    }

    // 空分区隐藏其透明框架与相邻分隔线；非空分区按统一 ITEM_SIZE 框架对齐
    _updateSeparators() {
        if (!this._separators || !this._appsBox)
            return;
        const frames = [
            this._appsFrame,
            this._mountsFrame,
            this._trayFrame,
            this._launcherFrame,
        ];
        const hasContent = [
            this._appsBox.get_children().length > 0,
            (this._mountsBox?.get_children().length ?? 0) > 0,
            (this._trayBox?.get_children().length ?? 0) > 0,
            !!this._showAppsBtn?.visible,
        ];
        for (let i = 0; i < frames.length; i++)
            frames[i].visible = hasContent[i];
        // 分隔线 i 位于分区 i 与 i+1 之间：仅当右侧分区有内容、且左侧已有可见分区时显示
        let leftVisible = false;
        for (let i = 0; i < this._separators.length; i++) {
            leftVisible = leftVisible || hasContent[i];
            this._separators[i].visible = leftVisible && hasContent[i + 1];
        }
    }

    _syncMounts() {
        if (!this._mountsProvider)
            return;
        const settings = this._settings;
        this._mountsProvider.setOptions({
            showNetwork: settings.get_boolean('show-mounts-network'),
            onlyMounted: settings.get_boolean('show-mounts-only-mounted'),
        });
        this._refreshMounts(this._mountsProvider.getEntries());
    }

    _refreshMounts(entries) {
        if (!this._mountsBox)
            return;
        const list = this._settings.get_boolean('show-mounts') ? entries : [];
        const wanted = new Set(list.map(e => e.id));

        for (const [id, item] of this._mountIcons) {
            if (!wanted.has(id)) {
                this._destroyMountIcon(item);
                this._mountIcons.delete(id);
            }
        }
        let index = 0;
        for (const entry of list) {
            let item = this._mountIcons.get(entry.id);
            if (!item) {
                item = this._createMountIcon(entry);
                this._mountIcons.set(entry.id, item);
                this._mountsBox.add_child(item.container);
            } else {
                item.entry = entry;
                item.icon.gicon = entry.gicon;
                item.icon.iconName = entry.gicon ? '' : Mounts.FALLBACK_ICON;
                item.button.accessibleName = entry.name;
            }
            this._mountsBox.set_child_at_index(item.container, index++);
        }
        this._updateSeparators();
    }

    _createMountIcon(entry) {
        // GNOME 50 的 St.Icon 初始化器不接受 undefined 的 icon-name，
        // 因此只设置实际存在的那一个属性。
        const icon = new St.Icon({
            iconSize: ICON_SIZE,
            fallbackIconName: Mounts.FALLBACK_ICON,
        });
        if (entry.gicon)
            icon.gicon = entry.gicon;
        else
            icon.icon_name = Mounts.FALLBACK_ICON;
        icon.reactive = false;
        icon.xAlign = Clutter.ActorAlign.CENTER;
        icon.yAlign = Clutter.ActorAlign.CENTER;

        let container = null;
        const button = new St.Button({
            width: ITEM_SIZE,
            height: ITEM_SIZE,
            child: icon,
            xAlign: Clutter.ActorAlign.CENTER,
            yAlign: Clutter.ActorAlign.CENTER,
            track_hover: true,
            accessibleName: entry.name,
        });
        button.connect('notify::hover', () => {
            if (button.hover)
                this._showLabelBubble(entry.name, container);
            else
                this._hideLabelBubble();
        });
        button.connect('button-press-event', (actor, event) => {
            const current = this._mountIcons.get(entry.id)?.entry ?? entry;
            const btn = event.get_button();
            if (btn === 3) {
                this._showMountMenu(current);
                return Clutter.EVENT_STOP;
            }
            if (btn === 1 || btn === 2) {
                Mounts.openEntry(current);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        container = new St.Widget({
            layoutManager: new Clutter.BinLayout(),
            width: ITEM_SIZE,
            height: ITEM_SIZE,
        });
        container.add_child(button);
        container.set_pivot_point(0.5, 1.0);

        const menu = new PopupMenu.PopupMenu(button, 0.5, St.Side.BOTTOM);
        menu.actor.hide(); // 同运行区菜单，避免空 BoxPointer 露在 (0,0)
        Main.layoutManager.uiGroup.add_child(menu.actor);
        this._menuManager.addMenu(menu);

        return {container, button, menu, icon, entry};
    }

    _destroyMountIcon(item) {
        item.menu.destroy();
        item.container.destroy();
    }

    _showMountMenu(entry) {
        const item = this._mountIcons.get(entry.id);
        if (!item)
            return;
        entry = item.entry;
        const {menu} = item;
        this._resetMagnification();
        if (menu.isOpen)
            menu.close(false);
        menu.removeAll();
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(entry.name));
        if (entry.mount)
            menu.addAction('打开', () => Mounts.openEntry(entry));
        if (!entry.mount && entry.volume.can_mount())
            menu.addAction('挂载', () => Mounts.mountEntry(entry));
        if (entry.mount?.can_unmount())
            menu.addAction('卸载', () => Mounts.unmountEntry(entry));
        if (entry.volume.can_eject() || entry.mount?.can_eject())
            menu.addAction('弹出', () => Mounts.ejectEntry(entry));
        menu.open(true);
    }

    _refreshApps() {
        // 外部事件（应用启动/收藏变化）在拖动中到来时先结束拖动，避免顺序错乱
        if (this._drag)
            this._cancelDrag();
        const running = this._appSystem.get_running();
        // 去重：同 PID 已在托盘区显示图标的程序，不再于运行区重复显示
        const dedupIds = this._getDedupAppIds(running);
        const runningMap = new Map(running
            .filter(app => !dedupIds.has(app.get_id()))
            .map(app => [app.get_id(), app]));
        const desired = new Map();

        // 固定应用始终靠前，按 GNOME 原生收藏顺序（GNOME 50 的 getFavorites 返回 Shell.App 对象）
        for (const favApp of this._favorites.getFavorites()) {
            const id = favApp.get_id();
            if (dedupIds.has(id))
                continue;
            const app = runningMap.get(id) ?? favApp;
            if (!desired.has(id))
                desired.set(id, app);
        }
        // 运行中但未固定的应用：按自定义顺序（running-order）排列，其余按运行顺序追加
        const unpinned = [...runningMap.entries()].filter(([id]) => !desired.has(id));
        const order = this._settings.get_strv('running-order');
        const orderIndex = new Map(order.map((id, i) => [id, i]));
        unpinned.sort(([a], [b]) =>
            (orderIndex.get(a) ?? Infinity) - (orderIndex.get(b) ?? Infinity));
        for (const [id, app] of unpinned)
            desired.set(id, app);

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
        // 按 desired 顺序重排已有图标（固定靠前 + 拖动排序结果）
        let index = 0;
        for (const id of desired.keys())
            this._appsBox.set_child_at_index(this._appIcons.get(id).container, index++);

        this._refreshIndicators();
        this._updateSeparators();
    }

    // 计算需从运行区排除的应用：其任一窗口进程 PID 与可见托盘图标相同
    _getDedupAppIds(running) {
        const ids = new Set();
        let enabled = true;
        try {
            enabled = this._settings?.get_boolean('dock-dedup-tray') ?? true;
        } catch (e) {
            // Shell 若仍缓存旧 schema，按默认开启处理
        }
        if (!enabled)
            return ids;
        const trayPids = TrayHost.getTrayPids?.() ?? new Set();
        if (trayPids.size === 0)
            return ids;
        for (const app of running) {
            if (this._appHasTrayPid(app, trayPids))
                ids.add(app.get_id());
        }
        return ids;
    }

    _appHasTrayPid(app, trayPids) {
        let pids = [];
        try {
            pids = typeof app.get_pids === 'function'
                ? app.get_pids()
                : app.get_windows().map(win => win.get_pid());
        } catch (e) {
            pids = app.get_windows().map(win => win.get_pid());
        }
        return Array.from(pids ?? []).some(pid => trayPids.has(pid));
    }

    _createAppIcon(app) {
        const icon = app.create_icon_texture(ICON_SIZE);
        icon.reactive = false;
        icon.xAlign = Clutter.ActorAlign.CENTER;
        icon.yAlign = Clutter.ActorAlign.CENTER;

        let container = null;
        const button = new St.Button({
            width: ITEM_SIZE,
            height: ITEM_SIZE,
            child: icon,
            xAlign: Clutter.ActorAlign.CENTER,
            yAlign: Clutter.ActorAlign.CENTER,
            track_hover: true,
            accessibleName: app.get_name(),
        });
        button.connect('button-press-event', (actor, event) =>
            this._onAppButtonPress(app, item, event));
        button.connect('notify::hover', () => {
            if (button.hover)
                this._showLabelBubble(app.get_name(), container);
            else
                this._hideLabelBubble();
        });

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
        container = new St.Widget({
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
        // 热加载/禁用时容器与圆点可能已被 C 侧销毁，访问会抛 "already disposed"
        // 甚至引发 Shell 崩溃，整体兜底忽略失效 item。
        try {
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
        } catch (e) {
            logError(e, 'PillDock: failed to update indicator');
        }
    }

    // ===== 拖动排序：左键按住拖动重排，固定项始终靠前 =====
    _onAppButtonPress(app, item, event) {
        const btn = event.get_button();
        const state = event.get_state();
        const modifier = state & (Clutter.ModifierType.CONTROL_MASK |
            Clutter.ModifierType.SHIFT_MASK);
        // 仅左键且无修饰键时进入「点击 or 拖动」候选，其余直接走点击逻辑
        if (btn !== 1 || modifier) {
            this._onAppPress(app, event);
            return Clutter.EVENT_STOP;
        }
        const [x, y] = event.get_coords();
        this._drag = {
            app,
            item,
            startX: x,
            startY: y,
            active: false,
            placeholder: null,
            origIndex: this._appsBox.get_children().indexOf(item.container),
        };
        return Clutter.EVENT_STOP;
    }

    _updateDrag([mx, my]) {
        const drag = this._drag;
        if (!drag)
            return;
        if (!drag.active) {
            if (Math.hypot(mx - drag.startX, my - drag.startY) < DRAG_THRESHOLD)
                return;
            this._beginDrag(mx, my);
        }
        // 让被拖图标跟随指针
        drag.item.container.set_position(
            mx - ITEM_SIZE / 2, my - ITEM_SIZE / 2);

        // 按其他图标的中心 x 计算插入位置
        const children = this._appsBox.get_children()
            .filter(c => c !== drag.placeholder);
        let target = children.length;
        for (let i = 0; i < children.length; i++) {
            const [ax] = children[i].get_transformed_position();
            if (mx < ax + children[i].width / 2) {
                target = i;
                break;
            }
        }
        // 固定项只能在固定区移动，非固定项只能在非固定区移动，保证「固定自动靠前」
        const pinnedCount = this._favorites.getFavorites().length;
        const pinned = this._favorites.isFavorite(drag.app.get_id());
        const len = children.length + 1; // 含占位符
        target = pinned
            ? Math.max(0, Math.min(target, pinnedCount - 1))
            : Math.max(pinnedCount, Math.min(target, len - 1));
        drag.placeholderPos = target;
        this._appsBox.set_child_at_index(drag.placeholder, target);
    }

    _beginDrag(mx, my) {
        const drag = this._drag;
        drag.active = true;
        this._resetMagnification();
        if (this._menuManager.activeMenu)
            this._menuManager.activeMenu.close(false);

        const placeholder = new St.Bin({
            width: ITEM_SIZE,
            height: ITEM_SIZE,
        });
        placeholder.set_style(DRAG_PLACEHOLDER_STYLE);
        drag.placeholder = placeholder;
        drag.placeholderPos = drag.origIndex;

        const container = drag.item.container;
        container.remove_all_transitions();
        container._pilldockScale = 1;
        container.scaleX = 1;
        container.scaleY = 1;
        this._appsBox.remove_child(container);
        this._appsBox.insert_child_at_index(placeholder, drag.origIndex);
        Main.layoutManager.uiGroup.add_child(container);
        container.set_position(mx - ITEM_SIZE / 2, my - ITEM_SIZE / 2);
        container.set_pivot_point(0.5, 0.5);
        container.scaleX = 1.1;
        container.scaleY = 1.1;
        container.opacity = 220;
    }

    _finishDrag() {
        const drag = this._drag;
        this._drag = null;
        if (!drag.active) {
            // 未超过阈值 → 视为普通点击
            this._onAppPress(drag.app, {get_button: () => 1, get_state: () => 0});
            return;
        }
        const container = drag.item.container;
        const pos = drag.placeholderPos;
        this._appsBox.remove_child(drag.placeholder);
        drag.placeholder.destroy();
        Main.layoutManager.uiGroup.remove_child(container);
        container.set_pivot_point(0.5, 1.0);
        container.scaleX = 1;
        container.scaleY = 1;
        container.opacity = 255;
        this._appsBox.insert_child_at_index(container, pos);

        // 从当前 _appsBox 顺序推导新的收藏顺序与运行顺序
        const favIds = this._favorites.getFavorites().map(a => a.get_id());
        const favSet = new Set(favIds);
        const newPinned = [];
        const newRunning = [];
        for (const child of this._appsBox.get_children()) {
            const entry = [...this._appIcons.entries()]
                .find(([, item]) => item.container === child);
            if (!entry)
                continue;
            if (favSet.has(entry[0]))
                newPinned.push(entry[0]);
            else
                newRunning.push(entry[0]);
        }

        // 批量重排收藏与自定义运行顺序，期间抑制 changed 信号
        this._suppressRefresh = true;
        try {
            for (let i = 0; i < newPinned.length; i++) {
                const cur = this._favorites.getFavorites()[i]?.get_id();
                if (cur !== newPinned[i])
                    this._favorites.moveFavoriteToPos(newPinned[i], i);
            }
            this._settings.set_strv('running-order', newRunning);
        } finally {
            this._suppressRefresh = false;
        }
        this._refreshApps();
    }

    _cancelDrag() {
        const drag = this._drag;
        this._drag = null;
        if (!drag || !drag.active)
            return;
        const container = drag.item.container;
        this._appsBox.remove_child(drag.placeholder);
        drag.placeholder.destroy();
        Main.layoutManager.uiGroup.remove_child(container);
        container.set_pivot_point(0.5, 1.0);
        container.scaleX = 1;
        container.scaleY = 1;
        container.opacity = 255;
        this._appsBox.insert_child_at_index(container,
            Math.min(drag.origIndex, this._appsBox.get_children().length));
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
            ...this._appsBox.get_children().filter(
                c => c !== this._drag?.placeholder),
            ...(this._mountsBox?.get_children() ?? []),
            ...(this._showAppsBtn?.visible ? [this._showAppsBtn] : []),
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
            ...(this._appsBox?.get_children() ?? []).filter(
                c => c !== this._drag?.placeholder),
            ...(this._mountsBox?.get_children() ?? []),
            ...(this._showAppsBtn?.visible ? [this._showAppsBtn] : []),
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

        for (const actor of [this._dock, this._pillBackdrop, this._pill]) {
            if (!actor)
                continue;
            Main.layoutManager.removeChrome(actor);
            actor.destroy();
        }
        // 名称气泡挂在 uiGroup 上（Dock 的同级），需单独销毁
        this._labelBubble?.destroy();
        this._labelBubble = null;
        this._dock = null;
        this._pillBackdrop = null;
        this._pill = null;
        this._sysMenuBtn = null;
        this._showAppsButton = null;
        this._origQuickSettingsSource = null;
        this._appsBox = null;
        this._mountsBox = null;
        this._trayBox = null;
        this._showAppsBtn = null;
        this._appsFrame = null;
        this._mountsFrame = null;
        this._trayFrame = null;
        this._launcherFrame = null;
        this._separators = null;
        this._separatorLines = null;
        this._pillGroups = null;
        this._pillSeparators = null;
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

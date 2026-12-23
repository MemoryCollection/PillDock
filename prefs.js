// PillDock 设置页面（GNOME 50 / libadwaita）
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// 字符串枚举键 <-> Adw.ComboRow 双向绑定
function bindCombo(settings, key, row, values) {
    const list = new Gtk.StringList();
    for (const v of values)
        list.append(v.label);
    row.model = list;

    const sync = () => {
        const current = settings.get_string(key);
        const idx = values.findIndex(v => v.value === current);
        row.selected = idx >= 0 ? idx : 0;
    };
    sync();
    row.connect('notify::selected', () => {
        const entry = values[row.selected];
        if (entry && entry.value !== settings.get_string(key))
            settings.set_string(key, entry.value);
    });
    settings.connect(`changed::${key}`, sync);
}

function addSwitch(group, settings, key, title, subtitle = null) {
    const row = new Adw.SwitchRow({title, subtitle});
    group.add(row);
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

export default class PillDockPreferences extends ExtensionPreferences {
    getPreferencesWidget() {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();

        // ===== 外观：样式与配色 =====
        const appearance = new Adw.PreferencesGroup({
            title: '外观',
            description: '顶部胶囊与底部 Dock 共用同一套样式与配色',
        });
        const styleRow = new Adw.ComboRow({
            title: '样式',
            subtitle: '选择 Dock 与胶囊的视觉风格',
        });
        bindCombo(settings, 'dock-style', styleRow, [
            {label: '精致分组', value: 'refined'},
            {label: '经典玻璃', value: 'classic'},
            {label: '极简药丸', value: 'pill'},
            {label: '深邃哑光', value: 'matte'},
        ]);
        appearance.add(styleRow);

        const schemeRow = new Adw.ComboRow({
            title: '配色',
            subtitle: '自动模式跟随 GNOME 系统明暗切换',
        });
        bindCombo(settings, 'color-scheme', schemeRow, [
            {label: '跟随系统', value: 'auto'},
            {label: '暗色', value: 'dark'},
            {label: '亮色', value: 'light'},
        ]);
        appearance.add(schemeRow);

        const pillStyleRow = new Adw.ComboRow({
            title: '胶囊排版',
            subtitle: '分组模式用细分隔线切开状态、天气、时间与输入法；极简模式不留分隔线',
        });
        bindCombo(settings, 'pill-style', pillStyleRow, [
            {label: '清爽分组', value: 'grouped'},
            {label: '极简合并', value: 'minimal'},
        ]);
        appearance.add(pillStyleRow);

        const pillModeRow = new Adw.ComboRow({
            title: '胶囊模式',
            subtitle: '吸顶模式将胶囊贴紧屏幕上沿，两侧为弧形尖角底板',
        });
        bindCombo(settings, 'pill-dock-mode', pillModeRow, [
            {label: '悬浮', value: 'floating'},
            {label: '吸顶', value: 'docked'},
        ]);
        appearance.add(pillModeRow);
        page.add(appearance);

        // ===== 顶部胶囊 =====
        const pillGroup = new Adw.PreferencesGroup({
            title: '顶部胶囊',
            description: '隐藏原生顶栏，将时间、日期与扩展指示器汇聚到悬浮胶囊',
        });
        const takeoverRow = addSwitch(
            pillGroup, settings, 'takeover-top-panel',
            '接管顶栏', '并把顶栏从工作区占位中移除');
        const sysMenuRow = addSwitch(
            pillGroup, settings, 'takeover-system-menu',
            '胶囊内显示系统菜单', '在胶囊内显示图标，点击打开快速设置');
        settings.bind('takeover-top-panel', sysMenuRow, 'sensitive',
            Gio.SettingsBindFlags.DEFAULT);
        page.add(pillGroup);

        // ===== 胶囊状态图标 =====
        const statusGroup = new Adw.PreferencesGroup({
            title: '胶囊状态图标',
            description: '在胶囊上单独显示对应图标，点击图标可打开相应设置面板',
        });
        addSwitch(statusGroup, settings, 'pill-show-power',
            '电源', '智能模式下仅使用电池时显示');
        addSwitch(statusGroup, settings, 'pill-show-wifi',
            'Wi-Fi', '智能模式下断网或信号低于阈值时显示');
        addSwitch(statusGroup, settings, 'pill-show-bluetooth',
            '蓝牙', '智能模式下仅连接设备时显示，并附信号强度');
        addSwitch(statusGroup, settings, 'pill-smart-mode',
            '智能显示模式', '按状态按需显示，避免胶囊常驻冗余图标');
        addSwitch(statusGroup, settings, 'pill-show-values',
            '显示数值', '在图标旁并排显示电量与信号百分比');
        const thresholdRow = new Adw.SpinRow({
            title: 'Wi-Fi 弱信号阈值',
            subtitle: '信号强度低于该百分比时显示 Wi-Fi 图标',
            adjustment: new Gtk.Adjustment({
                value: 50, lower: 10, upper: 90, step_increment: 10,
            }),
            digits: 0,
        });
        settings.bind('pill-wifi-threshold', thresholdRow, 'value',
            Gio.SettingsBindFlags.DEFAULT);
        statusGroup.add(thresholdRow);
        const updateStatusSensitivity = () => {
            statusGroup.sensitive = settings.get_boolean('takeover-top-panel');
            thresholdRow.sensitive = settings.get_boolean('pill-smart-mode');
        };
        settings.connect('changed::takeover-top-panel', updateStatusSensitivity);
        settings.connect('changed::pill-smart-mode', updateStatusSensitivity);
        updateStatusSensitivity();
        page.add(statusGroup);

        // ===== Dock =====
        const dockGroup = new Adw.PreferencesGroup({title: 'Dock'});
        addSwitch(dockGroup, settings, 'hide-overview-dash',
            '隐藏概览内置 Dock', '概览中仅显示 PillDock 的悬浮 Dock');
        addSwitch(dockGroup, settings, 'show-apps-button',
            '显示「应用程序」按钮', '点击打开 GNOME 应用网格');
        const mountsRow = addSwitch(dockGroup, settings, 'show-mounts',
            '显示卷宗与设备', 'U 盘、移动硬盘、网络卷等');
        addSwitch(dockGroup, settings, 'dock-show-labels',
            '悬停显示名称气泡', '鼠标悬停运行中程序或卷宗时，在图标上方显示名称');
        const onlyMountedRow = addSwitch(dockGroup, settings, 'show-mounts-only-mounted',
            '仅显示已挂载的卷宗');
        const networkRow = addSwitch(dockGroup, settings, 'show-mounts-network',
            '包含网络卷宗');
        settings.bind('show-mounts', onlyMountedRow, 'sensitive',
            Gio.SettingsBindFlags.DEFAULT);
        settings.bind('show-mounts', networkRow, 'sensitive',
            Gio.SettingsBindFlags.DEFAULT);
        addSwitch(dockGroup, settings, 'dock-dedup-tray',
            '托盘图标去重', '同一进程在托盘区已有图标时，不在运行区重复显示');
        // 托盘与运行区共用同一套图标规格，仅保留旧版托盘开关
        addSwitch(dockGroup, settings, 'legacy-tray-enabled',
            '启用旧版托盘图标', '兼容 XEmbed 遗留托盘应用；尺寸与运行区图标一致');
        page.add(dockGroup);

        // ===== 置顶与守护 =====
        const layerGroup = new Adw.PreferencesGroup({
            title: '置顶与守护',
            description: '复刻 dash-to-dock 的 Always on top 守护链，防止全屏或铺满窗口盖住 Dock 与胶囊',
        });
        addSwitch(layerGroup, settings, 'always-on-top',
            '始终悬浮置顶', '监控窗口重叠并禁止全屏窗口绕过合成，使 Dock 与胶囊浮在应用之上');
        const hideFsRow = addSwitch(layerGroup, settings, 'hide-in-fullscreen',
            '全屏时隐藏', '与 dash-to-dock 的 Always on top 一致；关闭时全屏也保持悬浮显示');
        settings.bind('always-on-top', hideFsRow, 'sensitive',
            Gio.SettingsBindFlags.DEFAULT);
        page.add(layerGroup);

        // ===== 关于 =====
        const about = new Adw.PreferencesGroup({title: '关于'});
        const aboutRow = new Adw.ActionRow({
            title: 'PillDock',
            subtitle: '悬浮 Dock（运行程序 + 托盘）与顶部胶囊时钟',
        });
        const versionLabel = new Gtk.Label({
            label: `v${this.metadata.version ?? 1}`,
            css_classes: ['dim-label'],
        });
        aboutRow.add_suffix(versionLabel);
        about.add(aboutRow);
        page.add(about);

        return page;
    }
}

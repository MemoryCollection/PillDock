// 胶囊状态图标：电源 / Wi-Fi / 蓝牙
// 通过系统总线（UPower / NetworkManager / BlueZ）实时读取状态，
// 支持「智能显示模式」按需显示，避免胶囊常驻冗余图标。
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

const ICON_SIZE = 16;

const BUS_NAME_UP = 'org.freedesktop.UPower';
const PATH_UP = '/org/freedesktop/UPower';
const IFACE_UP = 'org.freedesktop.UPower';
const IFACE_UP_DEV = 'org.freedesktop.UPower.Device';

const BUS_NAME_NM = 'org.freedesktop.NetworkManager';
const PATH_NM = '/org/freedesktop/NetworkManager';
const IFACE_NM = 'org.freedesktop.NetworkManager';
const IFACE_NM_DEV = 'org.freedesktop.NetworkManager.Device';
const IFACE_NM_WIFI = 'org.freedesktop.NetworkManager.Device.Wireless';
const IFACE_NM_AP = 'org.freedesktop.NetworkManager.AccessPoint';

const BUS_NAME_BLUEZ = 'org.bluez';
const PATH_BLUEZ = '/';
const IFACE_BLUEZ_OM = 'org.freedesktop.DBus.ObjectManager';
const IFACE_BLUEZ_DEV = 'org.bluez.Device1';
const IFACE_BLUEZ_ADAPTER = 'org.bluez.Adapter1';

const IFACE_PROPS = 'org.freedesktop.DBus.Properties';

// UPower.Device.State
const UP_STATE_CHARGING = 1;
const UP_STATE_FULLY_CHARGED = 4;
const UP_STATE_PENDING_CHARGE = 5;
// NetworkManager.Device.State
const NM_STATE_ACTIVATED = 100;
// NetworkManager.Connectivity
const NM_CONNECTIVITY_FULL = 4;
// NetworkManager.DeviceType
const NM_DEVICE_TYPE_WIFI = 2;

const SETTINGS_PANEL = {
    power: 'power',
    wifi: 'wifi',
    bluetooth: 'bluetooth',
};

function wifiSignalName(value) {
    if (value < 20)
        return 'none';
    if (value < 40)
        return 'weak';
    if (value < 50)
        return 'ok';
    if (value < 80)
        return 'good';
    return 'excellent';
}

// BlueZ Device1.RSSI (dBm) 常见于 -100 ~ -40，映射为 0 ~ 100%
function rssiToPercent(rssi) {
    if (typeof rssi !== 'number' || Number.isNaN(rssi))
        return null;
    return Math.round(Math.max(0, Math.min(100, (rssi + 100) / 60 * 100)));
}

function ssidToString(ssid) {
    if (Array.isArray(ssid) || (ssid && typeof ssid === 'object'))
        return new TextDecoder().decode(new Uint8Array(Object.values(ssid)));
    return typeof ssid === 'string' ? ssid : '';
}

export class PillStatusIndicators {
    constructor({container, settings, isActive, onChanged}) {
        this._container = container;
        this._settings = settings;
        this._isActive = isActive ?? (() => true);
        this._onChanged = onChanged;
        this._fg = '#f2f2f2';
        this._hoverBg = 'rgba(255, 255, 255, 0.14)';
        this._subIds = [];
        this._bus = Gio.DBus.get_sync(Gio.BusType.SYSTEM, null);

        this._state = {
            power: {
                available: false, onBattery: false, percentage: 0, state: 0,
                chargeThresholdEnabled: false,
            },
            wifi: {
                available: false, devicePath: null, apPath: '/',
                state: 0, connectivity: 0, wirelessEnabled: false,
                hwEnabled: true, strength: 0, ssid: '',
            },
            bluetooth: {
                available: false, powered: false, connected: false,
                alias: '', rssi: null, percent: null,
            },
        };

        this._buttons = {};
        let index = 0;
        for (const name of ['power', 'wifi', 'bluetooth'])
            this._createButton(name, index++);

        this._subscribeSignals();
        this._refreshPower();
        this._refreshWifi();
        this._refreshBluetooth();
    }

    setStyle(fg, hoverBg) {
        if (fg)
            this._fg = fg;
        if (hoverBg)
            this._hoverBg = hoverBg;
        for (const name of Object.keys(this._buttons))
            this._refreshButtonStyle(name);
    }

    sync() {
        if (!this._container || !this._settings)
            return;
        const active = this._isActive() &&
            this._settings.get_boolean('takeover-top-panel');
        const smart = this._settings.get_boolean('pill-smart-mode');
        const threshold = this._settings.get_int('pill-wifi-threshold');

        // 电源：智能模式下仅在使用电池（未接通电源）时显示
        const p = this._state.power;
        const pct = Math.max(0, Math.min(100, Math.round(p.percentage ?? 0)));
        const level = Math.floor(pct / 10) * 10;
        let chargingState = '';
        if (p.state === UP_STATE_CHARGING)
            chargingState = '-charging';
        else if (p.state === UP_STATE_PENDING_CHARGE && p.chargeThresholdEnabled)
            chargingState = '-plugged-in';
        const charged = p.state === UP_STATE_FULLY_CHARGED ||
            (p.state === UP_STATE_CHARGING && level === 100);
        const pIcon = charged
            ? 'battery-level-100-charged-symbolic'
            : `battery-level-${level}${chargingState}-symbolic`;
        const pShow = active && this._settings.get_boolean('pill-show-power') &&
            p.available && (!smart || p.onBattery);
        this._apply('power', pShow, pIcon, `${pct}%`,
            `电源 ${pct}%，${p.onBattery ? '使用电池' : '已接通电源'}`);

        // Wi-Fi：智能模式下断网或信号强度低于阈值时显示
        const w = this._state.wifi;
        const disconnected = !w.devicePath || w.state !== NM_STATE_ACTIVATED ||
            w.connectivity < NM_CONNECTIVITY_FULL || w.apPath === '/';
        const strength = Math.max(0, Math.min(100, Math.round(w.strength ?? 0)));
        let wIcon;
        if (!w.hwEnabled)
            wIcon = 'network-wireless-hardware-disabled-symbolic';
        else if (!w.wirelessEnabled)
            wIcon = 'network-wireless-disabled-symbolic';
        else if (disconnected)
            wIcon = 'network-wireless-offline-symbolic';
        else
            wIcon = `network-wireless-signal-${wifiSignalName(strength)}-symbolic`;
        const wShow = active && this._settings.get_boolean('pill-show-wifi') &&
            w.available && (!smart || disconnected || strength < threshold);
        this._apply('wifi', wShow, wIcon, disconnected ? '' : `${strength}%`,
            disconnected
                ? 'Wi-Fi 未连接或无法联网'
                : `Wi-Fi ${w.ssid || '已连接'}，信号 ${strength}%`);

        // 蓝牙：智能模式下仅存在已连接设备时显示，并附信号强度
        const b = this._state.bluetooth;
        const bIcon = !b.powered ? 'bluetooth-disabled-symbolic'
            : (b.connected ? 'bluetooth-active-symbolic' : 'bluetooth-disconnected-symbolic');
        const bShow = active && this._settings.get_boolean('pill-show-bluetooth') &&
            b.available && (!smart || b.connected);
        const bLabel = b.connected && b.percent !== null ? `${b.percent}%` : '';
        let bTip = b.powered ? '蓝牙已开启，无连接设备' : '蓝牙已关闭';
        if (b.connected)
            bTip = `蓝牙已连接 ${b.alias || '设备'}` +
                (b.percent !== null ? `，信号 ${b.percent}% (${b.rssi} dBm)` : '');
        this._apply('bluetooth', bShow, bIcon, bLabel, bTip);

        this._onChanged?.();
    }

    destroy() {
        for (const id of this._subIds) {
            try {
                this._bus.signal_unsubscribe(id);
            } catch (e) {
                // 总线已断开时忽略
            }
        }
        this._subIds = [];
        for (const item of Object.values(this._buttons)) {
            if (this._container?.contains(item.button))
                this._container.remove_child(item.button);
            item.button.destroy();
        }
        this._buttons = {};
        this._container = null;
        this._settings = null;
        this._onChanged = null;
    }

    // ===== 内部实现 =====

    _createButton(name, index) {
        const box = new St.BoxLayout({
            style: 'spacing: 4px;',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = new St.Icon({
            icon_size: ICON_SIZE,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const label = new St.Label({
            y_align: Clutter.ActorAlign.CENTER,
            style: 'font-size: 11px; font-weight: 500;',
        });
        box.add_child(icon);
        box.add_child(label);

        const button = new St.Button({
            child: box,
            y_align: Clutter.ActorAlign.CENTER,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });
        button.connect('clicked', () => this._onClicked(name));
        button.connect('notify::hover', () => this._refreshButtonStyle(name));
        button.hide();
        this._container.insert_child_at_index(button, index);
        this._buttons[name] = {button, icon, label, box};
    }

    _refreshButtonStyle(name) {
        const item = this._buttons[name];
        if (!item)
            return;
        const hover = item.button.hover
            ? `background-color: ${this._hoverBg};`
            : '';
        item.button.set_style(`
            padding: 4px;
            border-radius: 12px;
            color: ${this._fg};
            ${hover}
        `);
    }

    _apply(name, visible, iconName, labelText, accessibleName) {
        const item = this._buttons[name];
        if (!item)
            return;
        item.button.visible = visible;
        if (!visible)
            return;
        if (item.icon.icon_name !== iconName)
            item.icon.icon_name = iconName;
        if (item.label.text !== labelText)
            item.label.text = labelText;
        // 默认只显示图标，数值写入无障碍名；开启「显示数值」后以小字并排展示
        const showValue = this._settings?.get_boolean('pill-show-values');
        item.label.visible = !!showValue && !!labelText;
        // 隐藏数值时清掉间距，否则图标会被空标签挤偏，整行看起来不齐
        item.box.set_style(`spacing: ${showValue && labelText ? 4 : 0}px;`);
        item.button.accessible_name = accessibleName;
    }

    _onClicked(name) {
        const panel = SETTINGS_PANEL[name];
        if (!panel)
            return;
        try {
            const proc = Gio.Subprocess.new(
                ['gnome-control-center', panel], Gio.SubprocessFlags.NONE);
            proc.wait_async(null, () => {});
        } catch (e) {
            logError(e, `PillDock: failed to open ${panel} settings`);
        }
    }

    _call(name, path, iface, method, signature, args, callback) {
        this._bus.call(name, path, iface, method,
            new GLib.Variant(`(${signature})`, args),
            null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    callback?.(conn.call_finish(res).recursiveUnpack());
                } catch (e) {
                    // 目标服务不可用或对象已消失时静默忽略
                }
            });
    }

    // pathPrefix 为信号路径前缀（GDBus path 匹配不做命名空间展开，故本地过滤）
    _subscribe(sender, iface, member, pathPrefix, arg0, callback) {
        try {
            const id = this._bus.signal_subscribe(sender, iface, member, null, arg0,
                Gio.DBusSignalFlags.NONE, (_conn, _s, path, _i, _m, params) => {
                    if (pathPrefix && !path.startsWith(pathPrefix))
                        return;
                    try {
                        callback(params.recursiveUnpack());
                    } catch (e) {
                        // 忽略畸形信号
                    }
                });
            this._subIds.push(id);
        } catch (e) {
            logError(e, 'PillDock: failed to subscribe status signal');
        }
    }

    _subscribeSignals() {
        // UPower
        this._subscribe(BUS_NAME_UP, IFACE_PROPS, 'PropertiesChanged', PATH_UP,
            IFACE_UP, ([props]) => {
                if ('OnBattery' in props)
                    this._refreshPower();
            });
        this._subscribe(BUS_NAME_UP, IFACE_UP, 'DeviceAdded', PATH_UP,
            null, () => this._refreshPower());
        this._subscribe(BUS_NAME_UP, IFACE_UP, 'DeviceRemoved', PATH_UP,
            null, () => this._refreshPower());
        this._subscribe(BUS_NAME_UP, IFACE_PROPS, 'PropertiesChanged',
            '/org/freedesktop/UPower/devices', IFACE_UP_DEV,
            () => this._refreshPowerDevice());

        // NetworkManager
        this._subscribe(BUS_NAME_NM, IFACE_PROPS, 'PropertiesChanged', PATH_NM,
            IFACE_NM, () => this._refreshWifi());
        this._subscribe(BUS_NAME_NM, IFACE_NM, 'DeviceAdded', PATH_NM,
            null, () => this._refreshWifi());
        this._subscribe(BUS_NAME_NM, IFACE_NM, 'DeviceRemoved', PATH_NM,
            null, () => this._refreshWifi());
        this._subscribe(BUS_NAME_NM, IFACE_PROPS, 'PropertiesChanged',
            '/org/freedesktop/NetworkManager/Devices', IFACE_NM_DEV,
            () => this._refreshWifiDevice());
        this._subscribe(BUS_NAME_NM, IFACE_PROPS, 'PropertiesChanged',
            '/org/freedesktop/NetworkManager/Devices', IFACE_NM_WIFI,
            () => this._refreshWifiDevice());
        this._subscribe(BUS_NAME_NM, IFACE_PROPS, 'PropertiesChanged',
            '/org/freedesktop/NetworkManager/AccessPoint', IFACE_NM_AP,
            () => this._refreshWifiAccessPoint());

        // BlueZ
        this._subscribe(BUS_NAME_BLUEZ, IFACE_BLUEZ_OM, 'InterfacesAdded',
            PATH_BLUEZ, null, () => this._refreshBluetooth());
        this._subscribe(BUS_NAME_BLUEZ, IFACE_BLUEZ_OM, 'InterfacesRemoved',
            PATH_BLUEZ, null, () => this._refreshBluetooth());
        this._subscribe(BUS_NAME_BLUEZ, IFACE_PROPS, 'PropertiesChanged',
            PATH_BLUEZ, IFACE_BLUEZ_DEV, () => this._refreshBluetooth());
        this._subscribe(BUS_NAME_BLUEZ, IFACE_PROPS, 'PropertiesChanged',
            PATH_BLUEZ, IFACE_BLUEZ_ADAPTER, () => this._refreshBluetooth());
    }

    // ===== 电源 =====
    _refreshPower() {
        this._call(BUS_NAME_UP, PATH_UP, IFACE_PROPS, 'Get', 'ss',
            [IFACE_UP, 'OnBattery'], ([onBattery]) => {
                this._state.power.onBattery = !!onBattery;
                this.sync();
            });
        this._call(BUS_NAME_UP, PATH_UP, IFACE_UP, 'GetDisplayDevice', '',
            [], ([path]) => {
                if (path && path !== '/') {
                    this._powerDevicePath = path;
                    this._refreshPowerDevice();
                    return;
                }
                // 老版本 UPower 无 DisplayDevice：枚举设备找第一块存在的电池
                this._call(BUS_NAME_UP, PATH_UP, IFACE_UP, 'EnumerateDevices',
                    '', [], ([paths]) => {
                        this._powerDevicePath = null;
                        for (const devicePath of paths ?? []) {
                            this._call(BUS_NAME_UP, devicePath, IFACE_PROPS,
                                'GetAll', 's', [IFACE_UP_DEV], ([props]) => {
                                    if (props?.Type === 2 && props?.IsPresent &&
                                        !this._powerDevicePath) {
                                        this._powerDevicePath = devicePath;
                                        this._refreshPowerDevice();
                                    }
                                });
                        }
                        if (!paths?.length) {
                            this._state.power.available = false;
                            this.sync();
                        }
                    });
            });
    }

    _refreshPowerDevice() {
        const path = this._powerDevicePath;
        if (!path) {
            this._state.power.available = false;
            this.sync();
            return;
        }
        this._call(BUS_NAME_UP, path, IFACE_PROPS, 'GetAll', 's',
            [IFACE_UP_DEV], ([props]) => {
                if (!props) {
                    this._state.power.available = false;
                } else {
                    this._state.power.available =
                        props.Type === 2 && !!props.IsPresent;
                    this._state.power.percentage = props.Percentage ?? 0;
                    this._state.power.state = props.State ?? 0;
                    this._state.power.chargeThresholdEnabled =
                        !!props.ChargeThresholdEnabled;
                }
                this.sync();
            });
    }

    // ===== Wi-Fi =====
    _refreshWifi() {
        this._call(BUS_NAME_NM, PATH_NM, IFACE_PROPS, 'GetAll', 's',
            [IFACE_NM], ([props]) => {
                if (!props)
                    return;
                this._state.wifi.connectivity = props.Connectivity ?? 0;
                this._state.wifi.wirelessEnabled = !!props.WirelessEnabled;
                this._state.wifi.hwEnabled =
                    props.WirelessHardwareEnabled !== false;
                this.sync();
            });
        this._call(BUS_NAME_NM, PATH_NM, IFACE_NM, 'GetDevices', '', [],
            ([paths]) => {
                const list = paths ?? [];
                let pending = list.length;
                if (!pending) {
                    this._state.wifi.available = false;
                    this._state.wifi.devicePath = null;
                    this.sync();
                    return;
                }
                for (const path of list) {
                    this._call(BUS_NAME_NM, path, IFACE_PROPS, 'Get', 'ss',
                        [IFACE_NM_DEV, 'DeviceType'], ([type]) => {
                            if (type === NM_DEVICE_TYPE_WIFI) {
                                this._state.wifi.available = true;
                                this._state.wifi.devicePath = path;
                                this._refreshWifiDevice();
                            }
                            if (--pending === 0 && !this._state.wifi.devicePath) {
                                this._state.wifi.available = false;
                                this.sync();
                            }
                        });
                }
            });
    }

    _refreshWifiDevice() {
        const path = this._state.wifi.devicePath;
        if (!path)
            return;
        this._call(BUS_NAME_NM, path, IFACE_PROPS, 'GetAll', 's',
            [IFACE_NM_DEV], ([props]) => {
                if (props)
                    this._state.wifi.state = props.State ?? 0;
                this.sync();
            });
        this._call(BUS_NAME_NM, path, IFACE_PROPS, 'GetAll', 's',
            [IFACE_NM_WIFI], ([props]) => {
                if (!props)
                    return;
                if ('WirelessEnabled' in props)
                    this._state.wifi.wirelessEnabled = !!props.WirelessEnabled;
                if ('WirelessHardwareEnabled' in props)
                    this._state.wifi.hwEnabled =
                        !!props.WirelessHardwareEnabled;
                this._state.wifi.apPath = props.ActiveAccessPoint ?? '/';
                this._refreshWifiAccessPoint();
            });
    }

    _refreshWifiAccessPoint() {
        const path = this._state.wifi.apPath;
        if (!path || path === '/') {
            this._state.wifi.strength = 0;
            this._state.wifi.ssid = '';
            this.sync();
            return;
        }
        this._call(BUS_NAME_NM, path, IFACE_PROPS, 'GetAll', 's',
            [IFACE_NM_AP], ([props]) => {
                this._state.wifi.strength = props?.Strength ?? 0;
                this._state.wifi.ssid = ssidToString(props?.Ssid);
                this.sync();
            });
    }

    // ===== 蓝牙 =====
    _refreshBluetooth() {
        this._call(BUS_NAME_BLUEZ, PATH_BLUEZ, IFACE_BLUEZ_OM,
            'GetManagedObjects', '', [], ([objects]) => {
                let available = false;
                let powered = false;
                let best = null;
                for (const ifaces of Object.values(objects ?? {})) {
                    if (ifaces[IFACE_BLUEZ_ADAPTER]) {
                        available = true;
                        if (ifaces[IFACE_BLUEZ_ADAPTER].Powered)
                            powered = true;
                    }
                    const dev = ifaces[IFACE_BLUEZ_DEV];
                    if (!dev?.Connected)
                        continue;
                    const rssi = typeof dev.RSSI === 'number' ? dev.RSSI : null;
                    const percent = rssiToPercent(rssi);
                    if (!best || (percent ?? -1) > (best.percent ?? -1))
                        best = {alias: dev.Alias ?? '', rssi, percent};
                }
                Object.assign(this._state.bluetooth, {
                    available, powered,
                    connected: !!best,
                    alias: best?.alias ?? '',
                    rssi: best?.rssi ?? null,
                    percent: best?.percent ?? null,
                });
                this.sync();
            });
    }
}

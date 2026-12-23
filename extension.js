// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-

import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

export default class PillDockExtension extends Extension {
    enable() {
        // 空白占位 actor：用于验证悬浮置顶效果
        this._actor = new St.Bin({
            reactive: true,
            width: 240,
            height: 44,
            style: 'background-color: rgba(255, 255, 255, 0.55);' +
                   'border: 1px solid rgba(0, 0, 0, 0.15);' +
                   'border-radius: 22px;',
        });

        // 关键：addChrome() 把 actor 放进 Main.uiGroup，
        // 层级位于 global.window_group 之上、global.top_window_group 之下。
        // 不传 affectsStruts / trackFullscreen：
        //   - 不申请 Mutter strut → 窗口工作区不缩小，窗口可铺满全屏，dock 浮在其上
        //   - 不绑定全屏自动隐藏 → 由我们自己决定可见性
        Main.layoutManager.addChrome(this._actor);

        this._updatePosition();
        this._monitorsChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._updatePosition());
    }

    _updatePosition() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const x = monitor.x + Math.floor((monitor.width - this._actor.width) / 2);
        const y = monitor.y + 12;
        this._actor.set_position(x, y);
    }

    disable() {
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        if (this._actor) {
            Main.layoutManager.removeChrome(this._actor);
            this._actor.destroy();
            this._actor = null;
        }
    }
}

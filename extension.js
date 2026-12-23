// 稳定 loader：按时间戳动态 import pilldock.js，绕过 GNOME 45+ ES module URI 缓存，
// 使 dev-hotload.sh 在改代码后也能真正热重载。
import * as Extension from 'resource:///org/gnome/shell/extensions/extension.js';

export default class PillDockLoader extends Extension.Extension {
    constructor(metadata) {
        super(metadata);
        this._impl = null;
        this._generation = 0;
    }

    async enable() {
        const generation = ++this._generation;
        const uri = `${this.dir.get_uri()}/pilldock.js?v=${Date.now()}`;
        const module = await import(uri);
        if (generation !== this._generation)
            return;

        this._impl = new module.default(this.metadata);
        await this._impl.enable();
    }

    async disable() {
        this._generation++;
        if (this._impl) {
            const impl = this._impl;
            this._impl = null;
            await impl.disable();
        }
    }
}

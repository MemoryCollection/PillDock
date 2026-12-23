// 智能底板取色：从当前壁纸采样主色调，供 Dock 与胶囊自动适配底色。
// 只读取静态壁纸文件（缩放到 48x48 计算），Wayland 下无需截屏权限或合成缓冲。
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';

const BACKGROUND_SCHEMA = 'org.gnome.desktop.background';
const INTERFACE_SCHEMA = 'org.gnome.desktop.interface';

export class WallpaperColorProvider {
    constructor() {
        this._bgSettings = new Gio.Settings({schema_id: BACKGROUND_SCHEMA});
        this._ifaceSettings = new Gio.Settings({schema_id: INTERFACE_SCHEMA});
        this._cache = new Map(); // uri -> [r, g, b] | null
    }

    destroy() {
        this._bgSettings = null;
        this._ifaceSettings = null;
        this._cache.clear();
    }

    // 按当前明暗模式选择对应壁纸（prefer-dark 时用 picture-uri-dark），返回主色 RGB
    getRgb(dark) {
        const uri = this._getCurrentUri(dark);
        if (!uri)
            return null;
        if (!this._cache.has(uri))
            this._cache.set(uri, this._sample(uri));
        return this._cache.get(uri);
    }

    _getCurrentUri(dark) {
        const systemDark = this._ifaceSettings.get_string('color-scheme') === 'prefer-dark';
        const useDark = dark || systemDark;
        return (useDark
            ? this._bgSettings.get_string('picture-uri-dark')
            : this._bgSettings.get_string('picture-uri')) || null;
    }

    _sample(uri) {
        let pixbuf = null;
        try {
            const path = Gio.File.new_for_uri(uri).get_path();
            if (!path)
                return null;
            pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 48, 48, true);
        } catch (e) {
            return null;
        }
        try {
            const nChannels = pixbuf.get_n_channels();
            const rowStride = pixbuf.get_rowstride();
            const width = pixbuf.get_width();
            const height = pixbuf.get_height();
            const pixels = pixbuf.get_pixels();

            // 色相按圆周加权平均，避免红/紫两端平均后掉进灰色；
            // 权重偏向较饱和区域，让壁纸主题色主导而不是被大片灰白稀释。
            let sinSum = 0, cosSum = 0, satSum = 0, lightSum = 0, weightSum = 0;
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const off = y * rowStride + x * nChannels;
                    if (nChannels >= 4 && pixels[off + 3] < 128)
                        continue;
                    const [h, s, l] = rgbToHsl(
                        pixels[off], pixels[off + 1], pixels[off + 2]);
                    const w = 0.2 + s * 1.8;
                    const angle = 2 * Math.PI * h;
                    sinSum += Math.sin(angle) * w;
                    cosSum += Math.cos(angle) * w;
                    satSum += s * w;
                    lightSum += l * w;
                    weightSum += w;
                }
            }
            if (weightSum <= 0)
                return null;
            const hue = (Math.atan2(sinSum, cosSum) / (2 * Math.PI) + 1) % 1;
            return hslToRgb(hue, satSum / weightSum, lightSum / weightSum);
        } finally {
            pixbuf = null;
        }
    }
}

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r)
            h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g)
            h = ((b - r) / d + 2) / 6;
        else
            h = ((r - g) / d + 4) / 6;
    }
    return [h, s, l];
}

function hslToRgb(h, s, l) {
    if (s === 0) {
        const v = Math.round(l * 255);
        return [v, v, v];
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = t => {
        t = (t + 1) % 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [
        Math.round(channel(h + 1 / 3) * 255),
        Math.round(channel(h) * 255),
        Math.round(channel(h - 1 / 3) * 255),
    ];
}

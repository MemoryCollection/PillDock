// PillDock 底板外观：暗/亮两种模式 + 多个背景板色调 + 统一透明度。
// 供扩展主进程（pilldock.js）与设置页面（prefs.js）共用同一份配色定义。

// 胶囊内部排版方案：分组（带分隔线）/ 极简（无分隔线）
export const PILL_LAYOUTS = {
    grouped: {
        height: 40, radius: '20px', pad: '0 12px', gap: '7px',
        separators: true, clockSize: 13,
    },
    minimal: {
        height: 38, radius: '19px', pad: '0 14px', gap: '10px',
        separators: false, clockSize: 14,
    },
};

// 唯一一套底板几何（不再提供多套主题）
export const SURFACE_GEOMETRY = {
    dockHeight: 56, pillHeight: 40,
    radiusDock: '18px', radiusPill: '20px',
    padDock: '4px 8px', padPill: '0 12px',
    gapDock: '2px', gapPill: '7px',
    sepPad: '6px',
};

// 吸顶模式底板几何
export const DOCKED_PILL_HEIGHT = 36;
export const DOCKED_TIP = 10;    // 顶边向左右挑出的尖角
export const DOCKED_CUT = 10;    // 弧线内收到竖直段的高度
export const DOCKED_RADIUS = 15; // 底部大圆角

// 背景板色调：暗/亮模式各给一组基色 RGB，alpha 由 surface-opacity 统一控制。
// auto 为智能模式：按壁纸主色相自动派生与明暗协调的底板色。
export const SURFACE_COLORS = {
    auto:     {name: '智能取色', dark: [26, 28, 34], light: [250, 250, 252]},
    slate:    {name: '石墨灰', dark: [26, 28, 34], light: [250, 250, 252]},
    obsidian: {name: '曜石黑', dark: [14, 15, 18], light: [240, 241, 244]},
    ocean:    {name: '深海蓝', dark: [18, 34, 56], light: [236, 244, 255]},
    indigo:   {name: '暮光紫', dark: [36, 26, 58], light: [245, 240, 255]},
    forest:   {name: '松墨绿', dark: [18, 40, 34], light: [236, 248, 242]},
    teal:     {name: '青瓷蓝', dark: [16, 40, 46], light: [234, 247, 249]},
    amber:    {name: '暖琥珀', dark: [48, 34, 20], light: [255, 246, 232]},
    rose:     {name: '绯红莓', dark: [52, 24, 32], light: [255, 240, 244]},
};

export const SURFACE_ORDER = Object.keys(SURFACE_COLORS);

// 把壁纸主色调成低饱和、高对比的玻璃底板基色：保留壁纸色相，压低纯度与明度跨度
export function tintSmartRgb(rgb, dark) {
    if (!Array.isArray(rgb) || rgb.length < 3)
        return dark ? SURFACE_COLORS.slate.dark : SURFACE_COLORS.slate.light;
    const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    const sat = dark
        ? Math.min(0.42, 0.14 + s * 0.36)
        : Math.min(0.30, 0.06 + s * 0.24);
    return hslToRgb(h, sat, dark ? 0.13 : 0.96);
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

// 由「色调 + 明暗 + 透明度」合成 Dock 与胶囊共用的配色
export function buildPalette(colorKey, dark, opacityPercent, smartRgb = null) {
    const color = SURFACE_COLORS[colorKey] ?? SURFACE_COLORS.slate;
    const [r, g, b] = colorKey === 'auto'
        ? tintSmartRgb(smartRgb, dark)
        : (dark ? color.dark : color.light);
    const alpha = Math.min(1, Math.max(0.2, Number(opacityPercent) / 100));
    const bg = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
    if (dark) {
        return {
            bg,
            border: '1px solid rgba(255, 255, 255, 0.14)',
            hi: 'rgba(255, 255, 255, 0.10)',
            shadow: '0 10px 32px rgba(0, 0, 0, 0.46)',
            fg: '#f1f2f5',
            sep: 'rgba(255, 255, 255, 0.20)',
        };
    }
    return {
        bg,
        border: '1px solid rgba(0, 0, 0, 0.10)',
        hi: 'rgba(255, 255, 255, 0.70)',
        shadow: '0 10px 30px rgba(30, 36, 60, 0.18)',
        fg: '#1f2128',
        sep: 'rgba(0, 0, 0, 0.14)',
    };
}

export function buildSurfaceStyle(c, radius, pad, gap, fg) {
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
export function buildDockedPillStyle(pad, gap, fg) {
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
export function parseCssRgba(css, fallback = [0, 0, 0, 1]) {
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
export function traceDockedPill(cr, width, height, tip, cut, r) {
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

/**
 * 颜色工具函数。
 *
 */

// ---------------------------------------------------------------------------
// RGBA → HEX
// ---------------------------------------------------------------------------

/** RGBA 字符串转 HEX。输入格式：'rgba(r, g, b, a)' 或 'rgb(r, g, b)'。有 alpha 时输出 8 位 #RRGGBBAA */
export function rgbaToHex(rgba: string): string {
  const m = rgba.match(/[\d.]+/g);
  if (!m || m.length < 3) return '#ffffff';
  const r = parseInt(m[0]!, 10).toString(16).padStart(2, '0');
  const g = parseInt(m[1]!, 10).toString(16).padStart(2, '0');
  const b = parseInt(m[2]!, 10).toString(16).padStart(2, '0');
  if (m.length >= 4) {
    const a = parseFloat(m[3]!);
    // alpha 有两种表示：0~1 浮点 或 0~255 整数
    const aByte = a <= 1 ? Math.round(a * 255) : Math.round(a);
    return `#${r}${g}${b}${aByte.toString(16).padStart(2, '0')}`;
  }
  return `#${r}${g}${b}`;
}

/** 从 RGBA 字符串提取 alpha 值 */
export function getAlpha(rgba: string): number {
  const m = rgba.match(/[\d.]+/g);
  return m && m.length >= 4 ? parseFloat(m[3]!) : 1;
}

// ---------------------------------------------------------------------------
// HEX → RGBA
// ---------------------------------------------------------------------------

/** HEX 转 RGBA 字符串。支持 #RGB、#RRGGBB、#RRGGBBAA */
export function hexToRgba(hex: string, alpha: number = 1): string {
  let h = hex.replace('#', '');
  if (h.length === 3) {
    h = h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!;
  }
  if (h.length === 8) {
    alpha = parseInt(h.substring(6, 8), 16) / 255;
    h = h.substring(0, 6);
  }
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** 调整颜色透明度 */
export function colorWithAlpha(color: string, alpha: number): string {
  // 已经是 rgba 格式
  if (color.startsWith('rgba')) {
    return color.replace(/[\d.]+\)$/, `${alpha})`);
  }
  // HEX 格式
  if (color.startsWith('#')) {
    return hexToRgba(color, alpha);
  }
  // rgb 格式
  if (color.startsWith('rgb(')) {
    return color.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`);
  }
  return color;
}

// ---------------------------------------------------------------------------
// 十六进制颜色值操作（用于 HitCanvas 颜色编码）
// ---------------------------------------------------------------------------

/**
 * 数值 → 6 位十六进制颜色字符串。
 * 用于 HitCanvas：每个 Shape 分配唯一 colorKey（0x000001 ~ 0xFFFFFF）。
 */
export function numberToColorKey(n: number): string {
  return '#' + (n & 0xffffff).toString(16).padStart(6, '0');
}

/**
 * 6 位十六进制颜色字符串 → 数值。
 * 从 HitCanvas 像素读取后反查 Shape。
 */
export function colorKeyToNumber(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

// ---------------------------------------------------------------------------
// 亮度
// ---------------------------------------------------------------------------

/** 解析 #rgb / #rrggbb / rgb() / rgba() 为 0-255 分量；不识别的写法返回 null */
function parseRgb(color: string): [number, number, number] | null {
  const s = color.trim();
  if (s.startsWith('#')) {
    const h = s.slice(1);
    const full = h.length === 3 ? [...h].map(c => c + c).join('') : h.slice(0, 6);
    if (full.length !== 6 || /[^0-9a-f]/i.test(full)) return null;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  }
  const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]+\s*([\d.]+)\s*[,\s]+\s*([\d.]+)/i);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/**
 * 颜色是否偏亮（sRGB 相对亮度 > 0.4）。
 *
 * 用于「深底浅字 / 浅底深字」的取色。无法解析的颜色按不亮处理，
 * 让调用方取浅色文字。
 */
export function isLightColor(color: string): boolean {
  const rgb = parseRgb(color);
  if (!rgb) return false;
  const [r, g, b] = rgb.map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

/**
 * 名称标签配色：背景取**描边色 → 填充色 → 无背景**，有背景时按亮度反选文字色。
 *
 * `bg` 为 null 表示无背景，调用方需自行描边保证文字在任意底图上可读。
 */
export function labelStyle(
  stroke: string | undefined,
  fill: string | undefined,
): {
  bg: string | null;
  fg: string;
} {
  for (const c of [stroke, fill]) {
    if (!c) continue;
    const v = c.trim();
    if (!v || v === 'none' || v === 'transparent') continue;
    return { bg: v, fg: isLightColor(v) ? '#111111' : '#ffffff' };
  }
  return { bg: null, fg: '#ffffff' };
}

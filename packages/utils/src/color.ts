/** RGBA 转 HEX */
export function rgbaToHex(rgba: string): string {
  const m = rgba.match(/[\d.]+/g);
  if (!m || m.length < 3) return '#ffffff';
  const r = parseInt(m[0]!).toString(16).padStart(2, '0');
  const g = parseInt(m[1]!).toString(16).padStart(2, '0');
  const b = parseInt(m[2]!).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

/** 获取 RGBA 颜色值中的不透明值 */
export function getAlpha(rgba: string): number {
  const m = rgba.match(/[\d.]+/g);
  return m && m.length >= 4 ? parseFloat(m[3]!) : 0.9;
}

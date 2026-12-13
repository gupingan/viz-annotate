/** 关键点的默认配色，按槽位序号循环取用 */
export const KEYPOINT_COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f43f5e',
  '#14b8a6',
  '#84cc16',
  '#a855f7',
  '#e11d48',
  '#0891b2',
  '#7c3aed',
] as const;

/** 槽位序号（0 起）对应的颜色，超出一轮就从头再绕 */
export function keypointColor(index: number): string {
  return KEYPOINT_COLORS[index % KEYPOINT_COLORS.length]!;
}

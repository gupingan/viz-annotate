import type { KeypointDef } from '@viz-annotate/types';

/**
 * 关键点摆位的圈半径（归一化坐标）。
 *
 * 预览画布是给人看骨架形状的，不是标注。半径收着点：点铺得太开，
 * 骨架连线的紧凑程度就看不出来了。
 */
const SPREAD = 0.26;

/**
 * 第 index 个关键点摆在哪（归一化 0~1）。
 *
 * 圈上均分。新加的关键点没有坐标就照它摆，不然所有点都落在 (0.5, 0.5)，
 * 预览画布上就是一坨 —— 连不出形状，也没法拖（拖一个等于拖全部）。
 */
export function keypointSlot(index: number, count: number): { x: number; y: number } {
  const total = Math.max(count, 2);
  const angle = (2 * Math.PI * index) / total - Math.PI / 2;
  return { x: 0.5 + SPREAD * Math.cos(angle), y: 0.5 + SPREAD * Math.sin(angle) };
}

/**
 * 给没有坐标的补上摆位，有坐标的原样留着。
 *
 * 只补不改：用户拖过的坐标是他说了算的，摆位只是「还没摆」时的兜底。
 */
export function withSlotPositions<T extends KeypointDef>(defs: T[]): T[] {
  return defs.map((def, index) => {
    if (Number.isFinite(def.x) && Number.isFinite(def.y)) return def;
    const slot = keypointSlot(index, defs.length);
    return { ...def, x: slot.x, y: slot.y };
  });
}

import { describe, it, expect } from 'vitest';
import { DEBUG_ID_PREFIX, isDebugId, makeDebugAnnotations, makeDebugImages } from '../debugData';

describe('debugData 临时数据生成', () => {
  it('id 一律带调试前缀 —— 落盘过滤全靠它，漏一个就写进真实文件了', () => {
    const anns = makeDebugAnnotations({ count: 200 });
    expect(anns).toHaveLength(200);
    for (const a of anns) {
      expect(isDebugId(a.id)).toBe(true);
      expect(a.id.startsWith(DEBUG_ID_PREFIX)).toBe(true);
    }
  });

  it('同 seed 产出同一批，不同 seed 不一样（问题可复现）', () => {
    const a = makeDebugAnnotations({ count: 20, seed: 7 });
    const b = makeDebugAnnotations({ count: 20, seed: 7 });
    const c = makeDebugAnnotations({ count: 20, seed: 8 });
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('八种类型的分支都会走到，pose 的关键点留洞', () => {
    const anns = makeDebugAnnotations({ count: 32, seed: 3 });
    const types = new Set(anns.map(a => a.annotation_type));
    expect(types.size).toBe(8);

    const poses = anns.filter(a => a.annotation_type === 'pose');
    expect(poses.length).toBeGreaterThan(0);
    for (const p of poses) expect(p.keypoints).toBeDefined();
    // 稀疏：整批里至少有一个槽位是空的（空槽位的渲染分支要被走到）
    expect(poses.some(p => p.keypoints!.some(k => k === null))).toBe(true);
  });

  it('locked / hidden / from_predict 都有分布，好让各条渲染分支被走到', () => {
    const anns = makeDebugAnnotations({ count: 400, seed: 11 });
    expect(anns.some(a => a.locked)).toBe(true);
    expect(anns.some(a => !a.locked)).toBe(true);
    expect(anns.some(a => a.hidden)).toBe(true);
    expect(anns.some(a => a.from_predict)).toBe(true);
  });

  it('types 只造指定的类型，且轮着来', () => {
    const anns = makeDebugAnnotations({ count: 20, types: ['rectangle', 'pose'], seed: 5 });
    const types = new Set(anns.map(a => a.annotation_type));
    expect([...types].sort()).toEqual(['pose', 'rectangle']);

    // 只要一种，就一条别的都不该有
    const only = makeDebugAnnotations({ count: 10, types: ['obb'], seed: 5 });
    expect(new Set(only.map(a => a.annotation_type))).toEqual(new Set(['obb']));
    for (const a of only) expect(a.points).toHaveLength(4);

    // 空列表 = 什么都不造，而不是退化成默认八种
    expect(makeDebugAnnotations({ count: 5, types: [] })).toEqual([]);

    // 工具变体也要给出能建出 OBB 的四点几何
    for (const t of ['obb', 'fixed_obb', 'line_obb'] as const) {
      const rows = makeDebugAnnotations({ count: 2, types: [t], seed: 1 });
      for (const r of rows) {
        expect(r.annotation_type).toBe(t);
        expect(r.points).toHaveLength(4);
      }
    }
  });

  it('用给定标签，不自己造', () => {
    const labels = [
      { id: 'l1', name: 'car', color: '#f00' },
      { id: 'l2', name: 'bus', color: '#0f0' },
    ];
    const anns = makeDebugAnnotations({ count: 50, labels, seed: 2 });
    for (const a of anns) expect(['l1', 'l2']).toContain(a.label_id);
  });

  it('虚拟图片名带前缀、互不重名，续造时编号接得上', () => {
    const first = makeDebugImages(3, 0);
    const more = makeDebugImages(2, first.length);
    const all = [...first, ...more];

    expect(all).toHaveLength(5);
    expect(new Set(all).size).toBe(5);
    for (const n of all) expect(isDebugId(n)).toBe(true);
    expect(more[0]).toBe(`${DEBUG_ID_PREFIX}0003.jpg`);
  });
});

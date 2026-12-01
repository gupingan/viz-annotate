import { describe, expect, it } from 'vitest';
import { topmostMineIndex, type MineRow } from '../threadTop';

/**
 * 用户报的场景：发一段很长的话，Agent 只回一个「好」。
 * 长发言占满视口时，顶栏必须一直是它，不能跳到下面那条。
 */
describe('贴顶发言', () => {
  const rows: MineRow[] = [
    { index: 0, top: 0, height: 40 },
    // 一条很长的发言，比视口还高
    { index: 4, top: 60, height: 900 },
    { index: 8, top: 1000, height: 40 },
  ];

  it('长发言占满视口时始终是它，不因下一条露头而跳走', () => {
    // 视口 474 高，滚到长发言中段：下一条还没进视口
    expect(topmostMineIndex(rows, 300)).toBe(4);
    // 滚到长发言末尾（底边 960），下一条已在视口里露头 —— 仍该是长发言。
    // 旧规则取「最后一条可见的」，这里就会跳到 index 8，正是用户看到的来回跳。
    expect(topmostMineIndex(rows, 900)).toBe(4);
    expect(topmostMineIndex(rows, 940)).toBe(4);
  });

  it('长发言整条划过去了才交给下一条', () => {
    expect(topmostMineIndex(rows, 970)).toBe(8);
    expect(topmostMineIndex(rows, 1200)).toBe(8);
  });

  it('还没滚时取第一条', () => {
    expect(topmostMineIndex(rows, 0)).toBe(0);
  });

  it('全部划过去了退到最后一条，不返回 -1', () => {
    expect(topmostMineIndex(rows, 5000)).toBe(8);
    expect(topmostMineIndex([], 0)).toBe(0);
  });

  it('密集短发言取压在顶上那条，不是最后一条可见的', () => {
    const dense: MineRow[] = [
      { index: 0, top: 0, height: 30 },
      { index: 2, top: 40, height: 30 },
      { index: 4, top: 80, height: 30 },
    ];
    expect(topmostMineIndex(dense, 50)).toBe(2);
    expect(topmostMineIndex(dense, 85)).toBe(4);
  });
});

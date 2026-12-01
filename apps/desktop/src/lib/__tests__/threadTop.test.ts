import { describe, expect, it } from 'vitest';
import { currentTurnIndex, type MineRow } from '../threadTop';

/**
 * 一轮 = 自己的一条发言到下一条自己的发言之前。顶栏显示正在读的那一轮。
 * 用户报的场景：发一段很长的话，Agent 只回一个「好」。
 */
describe('贴顶发言', () => {
  const rows: MineRow[] = [
    { index: 0, top: 0 },
    // 一条很长的发言，比视口还高；它的回复一直排到 1000
    { index: 4, top: 60 },
    { index: 8, top: 1000 },
  ];

  it('读长发言的回复时仍算这一轮，不因它滚出视口就跳走', () => {
    expect(currentTurnIndex(rows, 300)).toBe(4);
    expect(currentTurnIndex(rows, 940)).toBe(4);
    // 长发言整条已在视口上方，但还在读它的回复 —— 仍是这一轮
    expect(currentTurnIndex(rows, 970)).toBe(4);
  });

  it('滚进下一轮才换', () => {
    expect(currentTurnIndex(rows, 1000)).toBe(8);
    expect(currentTurnIndex(rows, 1200)).toBe(8);
  });

  it('往上滚回上一轮的内容就换回上一条', () => {
    expect(currentTurnIndex(rows, 50)).toBe(0);
    expect(currentTurnIndex(rows, 0)).toBe(0);
  });

  it('还没滚到第一条时取第一条，空列表给 0', () => {
    expect(currentTurnIndex([{ index: 6, top: 400 }], 0)).toBe(6);
    expect(currentTurnIndex([], 0)).toBe(0);
  });

  it('密集短发言：顶边越过视口顶就算换轮', () => {
    const dense: MineRow[] = [
      { index: 0, top: 0 },
      { index: 2, top: 40 },
      { index: 4, top: 80 },
    ];
    expect(currentTurnIndex(dense, 50)).toBe(2);
    expect(currentTurnIndex(dense, 85)).toBe(4);
  });
});

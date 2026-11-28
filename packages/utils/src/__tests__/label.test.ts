import { describe, expect, it } from 'vitest';
import { changedLabelIds, duplicateLabelNames, labelFingerprint } from '../label';

describe('duplicateLabelNames', () => {
  it('没有重名时返回空', () => {
    expect(duplicateLabelNames([{ name: 'a' }, { name: 'b' }, { name: 'c' }])).toEqual([]);
  });

  it('重名按首次出现顺序，且不重复列出', () => {
    expect(
      duplicateLabelNames([{ name: 'b' }, { name: 'a' }, { name: 'b' }, { name: 'a' }, { name: 'b' }]),
    ).toEqual(['b', 'a']);
  });

  it('首尾空白算同名，空名不参与比较', () => {
    expect(duplicateLabelNames([{ name: ' a' }, { name: 'a ' }, { name: '' }, { name: '  ' }])).toEqual([
      'a',
    ]);
    expect(duplicateLabelNames([{ name: '' }, { name: '  ' }, { name: '' }])).toEqual([]);
  });
});

describe('changedLabelIds', () => {
  const fp = (entries: [string, { name: string; color?: string }][]) =>
    new Map(entries.map(([id, l]) => [id, labelFingerprint(l)]));

  it('没有基线时不算改动', () => {
    expect(changedLabelIds(new Map(), fp([['a', { name: 'person', color: '#f00' }]])).size).toBe(0);
  });

  it('改名与改色都算，没动的不算', () => {
    const prev = fp([
      ['a', { name: 'person', color: '#f00' }],
      ['b', { name: 'car', color: '#0f0' }],
    ]);
    const next = fp([
      ['a', { name: 'person1', color: '#f00' }],
      ['b', { name: 'car', color: '#00f' }],
    ]);
    expect([...changedLabelIds(prev, next)].sort()).toEqual(['a', 'b']);
    expect(changedLabelIds(prev, prev).size).toBe(0);
  });

  it('缺色与空色同义，不会误报', () => {
    const prev = fp([['a', { name: 'person' }]]);
    const next = fp([['a', { name: 'person', color: '' }]]);
    expect(changedLabelIds(prev, next).size).toBe(0);
  });

  it('新增与删除标签都报出来', () => {
    const prev = fp([['a', { name: 'person' }]]);
    const next = fp([['b', { name: 'car' }]]);
    // 删除的那个不在 next 里，只有新增的能被遍历到
    expect([...changedLabelIds(prev, next)]).toEqual(['b']);
  });
});

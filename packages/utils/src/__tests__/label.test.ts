import { describe, expect, it } from 'vitest';
import { duplicateLabelNames } from '../label';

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

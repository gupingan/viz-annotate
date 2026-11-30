import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@viz-annotate/i18n';
import { decodeError } from '../invoke';

/**
 * 文案码分两组：错误在 errors.*，同步报告那类成功文案在 messages.*。解码时两组都要试，
 * 试探的那一次不能往控制台打缺键警告 —— 撤回一步就要刷三行 intlify 噪声。
 */
describe('decodeError', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setLocale('en');
  });

  it.each(['en', 'zh-cn'] as const)('%s：messages.* 的码命中且不打缺键警告', (lang) => {
    setLocale(lang);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const text = decodeError({ code: 'agent.revertStep', params: { count: 2 } });

    expect(text).not.toBe('agent.revertStep');
    expect(text).toContain('2');
    expect(warn.mock.calls.flat().join('\n')).not.toContain('agent.revertStep');
  });

  it('errors.* 的码照常翻', () => {
    setLocale('zh-cn');
    const text = decodeError({ code: 'project.labelNotFound', params: { id: 'l1' } });
    expect(text).toContain('l1');
  });

  it('两组都没有的码退回码本身，也不打警告', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(decodeError({ code: 'nope.notThere' })).toBe('nope.notThere');
    expect(warn.mock.calls.flat().join('\n')).not.toContain('nope.notThere');
  });

  it('带 fallback 的老串在没有文案时用原文', () => {
    expect(decodeError({ code: 'nope.notThere', fallback: '磁盘炸了' })).toBe('磁盘炸了');
  });
});

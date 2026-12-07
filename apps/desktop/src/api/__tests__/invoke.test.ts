import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@viz-annotate/i18n';
import { decodeError, reportLine } from '../invoke';

/**
 * 文案码分两组：错误在 errors.*，同步报告那类成功文案在 messages.*。解码时两组都要试，
 * 试探的那一次不能往控制台打缺键警告。撤回一步就要刷三行 intlify 噪声。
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

  /**
   * Agent 日志要固定英文：那句随会话落盘，换语言不会重写旧记录。
   * 不传 locale 时必须还是界面语言，否则界面上的报错也跟着变英文。
   */
  it('传了 locale 就固定那份，子错误也一起', () => {
    setLocale('zh-cn');
    const nested = {
      code: 'project.labelNotFound',
      params: {
        id: 'l1',
        errors: [{ path: 'b.jpg', error: { code: 'project.labelNotFound', params: { id: 'l2' } } }],
      },
    };

    const pinned =
      decodeError(nested, 'en') + reportLine({ path: 'a.jpg', error: nested }, 'en');
    expect(pinned).toContain('l1');
    expect(pinned).toContain('l2');
    expect(pinned).not.toMatch(/[一-鿿]/);
    // 同一条不指定语言时跟着界面走
    expect(decodeError(nested)).toMatch(/[一-鿿]/);
  });
});

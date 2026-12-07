import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../index';
import { formatDateTime, intlLocale } from '../datetime';

/** 本地时区构造，避开用例结果随宿主时区漂移 */
const MORNING = new Date(2026, 11, 7, 7, 30, 5);
const EVENING = new Date(2026, 11, 7, 19, 45, 0);

const WANT = {
  en: {
    full: '7 December 2026 at 07:30:05',
    card: '7 Dec 2026, 07:30',
    date: '7 December 2026',
    time: '07:30:05',
    clock: '07:30',
  },
  'zh-cn': {
    full: '2026年12月7日 07:30:05',
    card: '2026年12月7日 07:30',
    date: '2026年12月7日',
    time: '07:30:05',
    clock: '07:30',
  },
} as const;

afterEach(() => {
  setLocale('en');
});

describe('intlLocale', () => {
  it.each(['en', 'zh-cn'] as const)('%s 映射到 BCP-47', (lang) => {
    setLocale(lang);
    expect(intlLocale()).toBe(lang === 'en' ? 'en-GB' : 'zh-CN');
  });
});

describe('formatDateTime', () => {
  it.each(['en', 'zh-cn'] as const)('%s：五种 kind 的取值', (lang) => {
    setLocale(lang);
    for (const kind of ['full', 'card', 'date', 'time', 'clock'] as const) {
      expect(formatDateTime(MORNING, kind), kind).toBe(WANT[lang][kind]);
    }
  });

  it.each(['en', 'zh-cn'] as const)('%s：24 小时制，不受 locale 默认时制影响', (lang) => {
    setLocale(lang);
    expect(formatDateTime(EVENING, 'clock')).toBe('19:45');
    expect(formatDateTime(EVENING, 'time')).toBe('19:45:00');
    expect(formatDateTime(EVENING, 'full')).toContain('19:45:00');
  });

  it('en 档不产出月日歧义写法', () => {
    setLocale('en');
    const text = formatDateTime(MORNING, 'full');
    expect(text).not.toMatch(/12\/7|07\/12/);
    expect(text).not.toMatch(/AM|PM/);
  });

  it('同一时刻两档输出不同，语言开关确实生效', () => {
    setLocale('en');
    const enText = formatDateTime(MORNING, 'full');
    setLocale('zh-cn');
    expect(formatDateTime(MORNING, 'full')).not.toBe(enText);
  });

  it('字符串与毫秒数按同一时刻格式化', () => {
    setLocale('zh-cn');
    expect(formatDateTime('2026-12-07T07:30:05', 'card')).toBe(formatDateTime(MORNING, 'card'));
    expect(formatDateTime(MORNING.getTime(), 'card')).toBe(formatDateTime(MORNING, 'card'));
  });

  it.each(['', 'not a date', Number.NaN, Number.POSITIVE_INFINITY, new Date(Number.NaN)])(
    '不可解析的 %p 返回空串',
    (bad) => {
      setLocale('zh-cn');
      expect(formatDateTime(bad as string | number | Date, 'full')).toBe('');
    },
  );
});

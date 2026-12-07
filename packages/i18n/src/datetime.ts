import type { Lang } from '@viz-annotate/types';
import { i18n } from './index';

/**
 * Lang -> BCP-47。
 *
 * `en` 必须展开成 `en-GB`：`en` 与 `en-US` 会得到 `12/7/2026` 这种月日歧义的写法，
 * 默认时制还是 12 小时。`en-GB` 短名月日序无歧义且默认 24 小时制。
 */
const BCP47: Record<Lang, string> = {
  en: 'en-GB',
  'zh-cn': 'zh-CN',
};

/** 当前应用语言对应的 BCP-47 值，`Intl` 与 `localeCompare` 共用 */
export function intlLocale(): string {
  return BCP47[i18n.global.locale.value] ?? 'en-GB';
}

/** 输出精确到哪一级 */
export type DateTimeKind = 'full' | 'card' | 'date' | 'time' | 'clock';

const OPTIONS: Record<DateTimeKind, Intl.DateTimeFormatOptions> = {
  full: {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  },
  card: {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
  date: { year: 'numeric', month: 'long', day: 'numeric' },
  time: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  clock: { hour: '2-digit', minute: '2-digit' },
};

/** 按应用当前语言格式化时间。时间不可解析时返回空串，兜底文案由调用方给 */
export function formatDateTime(value: string | number | Date, kind: DateTimeKind): string {
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat(intlLocale(), { ...OPTIONS[kind], hour12: false }).format(at);
}

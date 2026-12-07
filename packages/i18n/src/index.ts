import { createI18n } from 'vue-i18n';
import type { Lang } from '@viz-annotate/types';
import en from './locales/en.json';
import zhCN from './locales/zh-cn.json';

export const i18n = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  messages: { en, 'zh-cn': zhCN },
});

export function setLocale(lang: Lang) {
  i18n.global.locale.value = lang;
  return getLocale();
}

export function getLocale() {
  return i18n.global.locale.value;
}

export { formatDateTime, intlLocale } from './datetime';
export type { DateTimeKind } from './datetime';

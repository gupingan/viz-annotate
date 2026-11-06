/**
 * 同步方式 id 的显示名。
 *
 * 副本文件名里只存 id，摆到界面上换回用户在设置页看到的那个名字。
 */
import { i18n } from '@viz-annotate/i18n';

/** id → 文案 key。显式表，别靠大小写去拼 key */
const LABEL_KEYS: Record<string, string> = {
  none: 'settings.sync.providerNone',
  webdav: 'settings.sync.providerWebdav',
  nutstore: 'settings.sync.providerNutstore',
};

/** 来源标识的显示名。升级前留下的副本没带来源，给「旧版」 */
export function providerLabel(provider?: string | null): string {
  if (!provider) return i18n.global.t('settings.sync.copyLegacy');
  const key = LABEL_KEYS[provider];
  return key ? i18n.global.t(key) : provider;
}

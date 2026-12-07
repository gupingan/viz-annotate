import { i18n } from '@viz-annotate/i18n';

export function matchShortcut(e: KeyboardEvent, config: string): boolean {
  if (!config) return false;
  const parts = config
    .toLowerCase()
    .split('+')
    .map(s => s.trim());
  const key = parts.find(p => !['ctrl', 'shift', 'alt', 'meta'].includes(p));
  const needCtrl = parts.includes('ctrl') || parts.includes('meta');
  const needShift = parts.includes('shift');
  const needAlt = parts.includes('alt');

  if (!key) return false;

  return (
    e.key.toLowerCase() === key &&
    (needCtrl ? e.ctrlKey || e.metaKey : !e.ctrlKey && !e.metaKey) &&
    (needShift ? e.shiftKey : !e.shiftKey) &&
    (needAlt ? e.altKey : !e.altKey)
  );
}

export function formatShortcut(config: string) {
  if (!config) return i18n.global.t('common.none');
  return config
    .split('+')
    .map(s => s.trim())
    .map(s => {
      const map: Record<string, string> = {
        ctrl: 'Ctrl',
        shift: 'Shift',
        alt: 'Alt',
        meta: '⌘',
        '`': '~',
        delete: 'Del',
        escape: 'Esc',
        tab: 'Tab',
      };
      return map[s.toLowerCase()] || s.charAt(0).toUpperCase() + s.slice(1);
    })
    .join(' + ');
}

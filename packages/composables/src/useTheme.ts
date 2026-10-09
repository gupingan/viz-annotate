import { ref } from 'vue';
import type { AppSettings } from '@viz-annotate/types';

type Theme = AppSettings['theme'];
type ResolvedTheme = Exclude<Theme, 'system'>;

export type ColorPreset =
  | 'green'
  | 'blue'
  | 'purple'
  | 'red'
  | 'orange'
  | 'teal'
  | 'rose'
  | 'amber'
  | 'indigo'
  | 'lime'
  | 'cyan';

/** 主题色预设定义（OKLCH L/C，H 通道） */
export const COLOR_PRESETS: Record<
  ColorPreset,
  { label: string; hue: number; chroma: number; swatch: string }
> = {
  green: { label: 'Green', hue: 142, chroma: 0.22, swatch: '#22c55e' },
  teal: { label: 'Teal', hue: 175, chroma: 0.22, swatch: '#14b8a6' },
  cyan: { label: 'Cyan', hue: 200, chroma: 0.18, swatch: '#06b6d4' },
  blue: { label: 'Blue', hue: 250, chroma: 0.22, swatch: '#3b82f6' },
  indigo: { label: 'Indigo', hue: 275, chroma: 0.2, swatch: '#6366f1' },
  purple: { label: 'Purple', hue: 300, chroma: 0.22, swatch: '#a855f7' },
  rose: { label: 'Rose', hue: 350, chroma: 0.2, swatch: '#f43f5e' },
  red: { label: 'Red', hue: 25, chroma: 0.22, swatch: '#ef4444' },
  orange: { label: 'Orange', hue: 55, chroma: 0.22, swatch: '#f97316' },
  amber: { label: 'Amber', hue: 85, chroma: 0.18, swatch: '#eab308' },
  lime: { label: 'Lime', hue: 130, chroma: 0.2, swatch: '#84cc16' },
};

/** 将主题色应用到 DOM（覆盖 --primary 等 CSS 变量） */
function applyColor(color: string) {
  const preset = COLOR_PRESETS[color as ColorPreset];
  if (!preset) return;

  const { hue, chroma } = preset;
  const root = document.documentElement;
  const isDark = root.classList.contains('dark');

  const lightL = 0.4;
  const darkL = 0.55;

  // Only set the raw accent variants — let CSS cascade (--primary: var(--accent-*))
  // pick the right one based on .dark / .light-preview scope.
  // Setting --primary / --ring as inline styles would override .dark {} rules
  // and break theme previews.
  root.style.setProperty('--accent-light', `${lightL} ${chroma} ${hue}`);
  root.style.setProperty('--accent-dark', `${darkL} ${chroma} ${hue}`);

  // Full oklch aliases for plain CSS usage outside Tailwind
  const lightness = isDark ? darkL : lightL;
  root.style.setProperty('--primary-color', `oklch(${lightness} ${chroma} ${hue})`);
  root.style.setProperty('--ring-color', `oklch(${lightness} ${chroma} ${hue})`);
}

export const states = {
  watched: false,
};

/**
 * 主题管理 composable。
 *
 * 提供：
 * - applyTheme(theme) — 应用主题到 DOM（切换 .dark class）
 * - applyColor(color) — 应用主题色（覆盖 --primary CSS 变量）
 * - realTheme / resolvedTheme — 当前主题状态
 */
export function useTheme() {
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const realTheme = ref<Theme>('dark');
  const resolvedTheme = ref<ResolvedTheme>('dark');

  function applyTheme(theme: Theme) {
    const resolved: ResolvedTheme = theme === 'system' ? (mql.matches ? 'dark' : 'light') : theme;
    realTheme.value = theme;
    resolvedTheme.value = resolved;

    if (resolved === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }

  function onSystemChange() {
    if (realTheme.value === 'system') applyTheme('system');
  }

  function startWatching() {
    if (!states.watched) {
      mql.addEventListener('change', onSystemChange);
      states.watched = true;
    }
  }

  function stopWatching() {
    mql.removeEventListener('change', onSystemChange);
    states.watched = false;
  }

  return {
    realTheme,
    resolvedTheme,
    applyTheme,
    applyColor,
    startWatching,
    stopWatching,
  };
}

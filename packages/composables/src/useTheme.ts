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

/** OKLCH 三元组，写进 CSS 变量时原样拼 */
export type Oklch = [number, number, number];

/**
 * 主题色预设。
 *
 * `swatch` 是品牌本色，也等于暗色档的取值；亮色档是它压暗后的样子。
 * 压到「白字 ≥4.5:1」为止，并保住色域内能给的最大彩度，所以颜色不会掉成灰。
 *
 * 两档都给死值，不靠运行时算：算出来的东西没法预览，设置里的色块也无从对齐。
 * 重新生成这套数字用 `scripts/` 里的对比度求解口径：固定色相，明度压到文字达标，
 * 彩度取该明度下的色域上限。
 */
export const COLOR_PRESETS: Record<
  ColorPreset,
  { labelKey: string; swatch: string; light: Oklch; dark: Oklch }
> = {
  green:  { labelKey: 'settings.general.colors.green',  swatch: '#22C55E', light: [0.551, 0.153, 150], dark: [0.723, 0.192, 150] },
  teal:   { labelKey: 'settings.general.colors.teal',   swatch: '#14B8A6', light: [0.555, 0.099, 183], dark: [0.704, 0.123, 183] },
  cyan:   { labelKey: 'settings.general.colors.cyan',   swatch: '#06B6D4', light: [0.559, 0.099, 215], dark: [0.715, 0.126, 215] },
  blue:   { labelKey: 'settings.general.colors.blue',   swatch: '#3B82F6', light: [0.578, 0.232, 260], dark: [0.623, 0.188, 260] },
  indigo: { labelKey: 'settings.general.colors.indigo', swatch: '#6366F1', light: [0.585, 0.229, 277], dark: [0.609, 0.204, 277] },
  purple: { labelKey: 'settings.general.colors.purple', swatch: '#A855F7', light: [0.602, 0.269, 304], dark: [0.627, 0.233, 304] },
  rose:   { labelKey: 'settings.general.colors.rose',   swatch: '#F43F5E', light: [0.598, 0.239, 16],  dark: [0.645, 0.215, 16] },
  red:    { labelKey: 'settings.general.colors.red',    swatch: '#EF4444', light: [0.597, 0.242, 25],  dark: [0.637, 0.208, 25] },
  orange: { labelKey: 'settings.general.colors.orange', swatch: '#F97316', light: [0.583, 0.160, 48],  dark: [0.705, 0.187, 48] },
  amber:  { labelKey: 'settings.general.colors.amber',  swatch: '#EAB308', light: [0.570, 0.117, 86],  dark: [0.795, 0.162, 86] },
  lime:   { labelKey: 'settings.general.colors.lime',   swatch: '#84CC16', light: [0.556, 0.152, 131], dark: [0.768, 0.204, 131] },
};

/** 主色上的字：亮色档主色深、用白字；暗色档主色亮、用带色相的深字 */
const FG_LIGHT: Oklch = [0.98, 0, 0];

function fgDark(hue: number): Oklch {
  return [0.2, 0.05, hue];
}

function oklch([l, c, h]: Oklch): string {
  return `${l} ${c} ${h}`;
}

/**
 * 色块该显示哪个颜色：显示当前主题下点下去会得到的那个，
 * 不是品牌本色。否则设置里的色块和实际观感对不上。
 */
export function presetSwatch(
  preset: { light: Oklch; dark: Oklch },
  theme: ResolvedTheme,
): string {
  return `oklch(${oklch(theme === 'dark' ? preset.dark : preset.light)})`;
}

/** 将主题色应用到 DOM（覆盖 --primary 等 CSS 变量） */
function applyColor(color: string) {
  const preset = COLOR_PRESETS[color as ColorPreset];
  if (!preset) return;

  const root = document.documentElement;

  // 只写原始档位，让 CSS 的层叠（--primary: var(--accent-*）按 .dark / 亮色作用域挑。
  // 直接把 --primary / --ring 设成内联样式会盖掉 .dark {} 里的规则，主题预览就失效了。
  root.style.setProperty('--accent-light', oklch(preset.light));
  root.style.setProperty('--accent-dark', oklch(preset.dark));
  root.style.setProperty('--primary-fg-light', oklch(FG_LIGHT));
  root.style.setProperty('--primary-fg-dark', oklch(fgDark(preset.dark[2])));

  // 给 Tailwind 之外的普通 CSS 用的完整 oklch 别名，按当前主题取
  const isDark = root.classList.contains('dark');
  const active = isDark ? preset.dark : preset.light;
  root.style.setProperty('--primary-color', `oklch(${oklch(active)})`);
  root.style.setProperty('--ring-color', `oklch(${oklch(active)})`);
}

export const states = {
  watched: false,
};

/**
 * 主题管理 composable。
 *
 * 提供：
 * - applyTheme(theme)：应用主题到 DOM（切换 .dark class）
 * - applyColor(color)：应用主题色（覆盖 --primary CSS 变量）
 * - realTheme / resolvedTheme：当前主题状态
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

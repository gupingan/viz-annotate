import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { describe, expect, it } from 'vitest';
// @ts-ignore 项目配置是 JS，无类型声明
import projectConfig from '../../../tailwind.config.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const desktopSrc = resolve(here, '../..');
const repoRoot = resolve(here, '../../../../..');
const uiSrc = resolve(repoRoot, 'packages/ui/src');
const styleSheet = resolve(desktopSrc, 'styles/tailwind.css');

const SOURCE_EXT = new Set(['.vue', '.ts']);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__') walk(p, out);
    } else if (SOURCE_EXT.has(extname(p)) && !p.endsWith('.test.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** 模板里的 class 串按空白切开，去掉包住它的引号与行尾标点 */
function tokensOf(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split(/\s+/)
    .map((t) => t.replace(/^['"`]+|['"``,;]+$/g, ''));
}

function isFieldShadow(token: string): boolean {
  return token.includes('shadow-[shadow:var(--field-shadow');
}

function fieldShadowClasses(): string[] {
  const found = new Set<string>();
  for (const file of walk(desktopSrc).concat(walk(uiSrc))) {
    for (const token of tokensOf(file)) {
      if (isFieldShadow(token)) found.add(token);
    }
  }
  return [...found];
}

/** 变体前缀保留，把阴影值换成 shadow-none，即抵消同一档的边缘 */
function cancelOf(token: string): string {
  return token.slice(0, token.lastIndexOf('shadow-[')) + 'shadow-none';
}

async function utilitiesCss(classes: string[]): Promise<string> {
  const result = await postcss([
    tailwindcss({
      ...projectConfig,
      content: [{ raw: classes.join(' '), extension: 'html' }],
      corePlugins: { preflight: false },
    }),
  ]).process('@tailwind utilities;', { from: 'fieldShadow.test.css' });
  return result.css;
}

describe('输入框边缘阴影', () => {
  it('源码里每一个 field-shadow 类都真的生成 box-shadow', async () => {
    const classes = fieldShadowClasses();
    expect(classes.length).toBeGreaterThan(0);

    const css = await utilitiesCss(classes);
    expect(css.match(/--tw-shadow: var\(--field-shadow/g)?.length ?? 0).toBe(classes.length);
    expect(css).not.toContain('--tw-shadow-color: var(--field-shadow');
  });

  it('tailwind.css 定义了三个档位，暗色档把内环压淡', () => {
    const css = readFileSync(styleSheet, 'utf8');
    const darkAt = css.indexOf('\n.dark');
    expect(darkAt).toBeGreaterThan(0);

    const root = css.slice(0, darkAt);
    const dark = css.slice(darkAt);
    for (const name of ['--field-shadow:', '--field-shadow-focus:', '--field-shadow-invalid:']) {
      expect(root).toContain(name);
    }
    // 暗色档 --border 比输入框填充亮，内环不减半就描出一圈亮线
    expect(dark).toMatch(/--field-shadow:.*oklch\(var\(--border\) \/ 0\.5\)/);
  });

  /**
   * 边缘归外层 InputGroup，控件自己一档都不能留。
   * shadow-none 只抵消静态那一档，focus / aria-invalid 是独立变体，要各抵消一次。
   */
  it('输入组里的控件逐档抵消原语的边缘', () => {
    const bareFiles = new Map([
      ['input/Input.vue', 'input-group/InputGroupInput.vue'],
      ['textarea/Textarea.vue', 'input-group/InputGroupTextarea.vue'],
    ]);

    for (const [primitive, bare] of bareFiles) {
      const chrome = tokensOf(join(uiSrc, primitive)).filter(isFieldShadow);
      expect(chrome.length, primitive).toBeGreaterThan(0);

      const bareTokens = new Set(tokensOf(join(uiSrc, bare)));
      for (const token of chrome) {
        expect(bareTokens.has(cancelOf(token)), `${bare} 缺 ${cancelOf(token)}`).toBe(true);
      }
    }
  });
});

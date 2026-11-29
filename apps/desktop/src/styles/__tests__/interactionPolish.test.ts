import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { describe, expect, it } from 'vitest';
// @ts-ignore 项目配置是 JS，无类型声明
import projectConfig from '../../../tailwind.config.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const roots = [
  resolve(here, '../..'),
  resolve(repoRoot, 'packages/ui/src'),
  resolve(repoRoot, 'packages/canvas-vue/src'),
  resolve(repoRoot, 'apps/engine-demo/src'),
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(vue|css)$/.test(name)) out.push(p);
  }
  return out;
}

const files = roots.flatMap(r => walk(r));

function walkTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkTs(p, out);
    else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}
const sources = new Map(files.map(f => [f, readFileSync(f, 'utf8')]));

/** .vue 只看 style 块，.css 看全文 */
function cssOf(src: string): string {
  return /\.vue$/.test(src)
    ? [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
    : src;
}

const COLOR_PROPS =
  /(?:^|[\s;{])(?:background|background-color|color|border-color|outline-color|fill|stroke)\s*:\s*var\((--[a-z0-9-]+)\)/g;
const TRIPLET = /^[\d.]+ [\d.]+ [\d.]+$/;

const definitions = new Map<string, string>();
for (const src of sources.values()) {
  for (const m of src.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+)[;{}]/g)) {
    if (!definitions.has(m[1])) definitions.set(m[1], m[2].trim());
  }
}

/** 令牌表的值是裸 OKLCH 三元组，包 oklch() 是用法侧的责任 */
function isBareTriplet(name: string, seen = new Set<string>()): boolean {
  const value = definitions.get(name);
  if (value === undefined || seen.has(name)) return false;
  seen.add(name);
  if (TRIPLET.test(value)) return true;
  const alias = value.match(/^var\((--[a-z0-9-]+)\)$/);
  return alias ? isBareTriplet(alias[1], seen) : false;
}

describe('交互样式约定', () => {
  it('颜色属性不吃裸 OKLCH 三元组', () => {
    const offenders: string[] = [];
    for (const [file, src] of sources) {
      src.split(/\r?\n/).forEach((line, i) => {
        for (const m of line.matchAll(COLOR_PROPS)) {
          if (isBareTriplet(m[1])) offenders.push(`${file}:${i + 1} ${m[0].trim()}`);
        }
      });
    }
    // 裸三元组会让浏览器丢掉整条声明，等于那个状态完全没有样式
    expect(offenders).toEqual([]);
  });

  it('拖拽手柄只在样式表里定义一处', () => {
    const definers = files.filter(f => /\.resize-handle\b[^{]*\{/.test(cssOf(sources.get(f)!)));
    expect(definers).toEqual([resolve(here, '../tailwind.css')]);
  });

  it('手柄的悬停与拖动色用 oklch 包住主色', () => {
    const css = readFileSync(resolve(here, '../tailwind.css'), 'utf8');
    const hover = css.match(/\.resize-handle:hover\s*\{([^}]+)\}/);
    const dragging = css.match(/\.resize-handle\[data-dragging='true'\]\s*\{([^}]+)\}/);
    expect(hover?.[1]).toMatch(/background:\s*oklch\(var\(--primary\) \/ 0\.6\)/);
    expect(dragging?.[1]).toMatch(/background:\s*oklch\(var\(--primary\)\)/);
  });

  /**
   * 未知的任意值变体不报错，只是一个类都不生成。
   * Button 的按压反馈全靠这几条，写错了就是「点了没反应」。
   */
  it('Button 的按压规则真的编译成 CSS', async () => {
    const buttonSrc = readFileSync(resolve(repoRoot, 'packages/ui/src/button/index.ts'), 'utf8');
    const base = buttonSrc.match(/cva\(\s*\n?\s*'([^']+)'/)?.[1];
    expect(base).toBeTruthy();

    const result = await postcss([
      tailwindcss({
        ...projectConfig,
        content: [{ raw: buttonSrc, extension: 'html' }],
        corePlugins: { preflight: false },
      }),
    ]).process('@tailwind utilities;', { from: 'interactionPolish.test.css' });

    expect(result.css).toMatch(
      /:not\(\[aria-haspopup\]\):active[^{]*\{[^}]*--tw-scale-(?:x|y): 0\.96/s,
    );
    expect(result.css).toMatch(
      /:not\(\[aria-haspopup\]\):active[^{]*\{[^}]*--tw-translate-y: 1px/s,
    );
    expect(result.css).toContain('transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1)');
    // 缩放只给图标尺寸：文字按钮密集排布时（多选控制条、页签）整块缩放会读成抖动
    expect(base).not.toContain('scale-[');
    expect(buttonSrc).toContain('PRESS_SCALE');
  });

  /**
   * 内联写法被判 ambiguous，一个类都不生成，只留一行 warning；而 Tailwind 的 content
   * 会把 .ts 源码（含本文件）一起扫，所以这里连字面量都不能写出来。
   * 弹簧曲线走配置里的命名档。
   */
  it('源码里没有内联的 cubic-bezier 缓动类名', () => {
    const needle = ['ease-', '[cubic', '-bezier'].join('');
    const scanned: [string, string][] = [...sources.entries()];
    for (const r of roots) for (const f of walkTs(r)) scanned.push([f, readFileSync(f, 'utf8')]);
    const offenders = scanned.flatMap(([file, src]) =>
      src.split(/\r?\n/).map((line, i) => (line.includes(needle) ? `${file}:${i + 1}` : null)),
    );
    expect(offenders.filter((x): x is string => x !== null)).toEqual([]);
  });

  it('tap 不与自带 transform 的 utility 同用', () => {
    const offenders: string[] = [];
    for (const [file, src] of sources) {
      for (const m of src.matchAll(/class="([^"]+)"/g)) {
        const tokens = m[1].split(/\s+/);
        if (!tokens.includes('tap')) continue;
        const clash = tokens.filter(t => /(^|:)(scale|rotate|translate)-/.test(t) || /-(scale|rotate|translate)-/.test(t));
        if (clash.length) offenders.push(`${file} ${clash.join(' ')}`);
      }
    }
    // tap 的 :active 写的是整条 transform，会把居中偏移与旋转一起顶掉
    expect(offenders).toEqual([]);
  });

  it('动效预设只动合成属性', () => {
    const motion = readFileSync(resolve(here, '../../lib/motion.ts'), 'utf8');
    const layoutProps = ['width', 'height', 'top', 'left', 'right', 'bottom', 'margin', 'padding'];
    const offenders: string[] = [];
    for (const m of motion.matchAll(/transition-\[([^\]]+)\]/g)) {
      const changed = m[1].split(',');
      for (const p of changed) {
        if (layoutProps.includes(p.trim())) offenders.push(m[0]);
      }
    }
    // 布局属性每帧触发 re-layout，动画期间就是掉帧
    expect(offenders).toEqual([]);
  });

  it('命名时长与曲线真的编译得出来', async () => {
    const motion = readFileSync(resolve(here, '../../lib/motion.ts'), 'utf8');
    const result = await postcss([
      tailwindcss({
        ...projectConfig,
        content: [{ raw: motion, extension: 'html' }],
        corePlugins: { preflight: false },
      }),
    ]).process('@tailwind utilities;', { from: 'interactionPolish.test.css' });

    expect(result.css).toMatch(/\.duration-base\s*\{[^}]*transition-duration:\s*150ms/);
    expect(result.css).toMatch(/\.duration-slow\s*\{[^}]*transition-duration:\s*200ms/);
    expect(result.css).toMatch(/\.ease-standard\s*\{[^}]*cubic-bezier\(0\.2,\s*0,\s*0,\s*1\)/);
    expect(result.css).toMatch(/\.ease-exit\s*\{[^}]*cubic-bezier\(0\.4,\s*0,\s*1,\s*1\)/);
  });

  it('系统减弱动态效果时全站停下', () => {
    const css = readFileSync(resolve(here, '../tailwind.css'), 'utf8');
    const at = css.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(at).toBeGreaterThan(0);
    const block = css.slice(at, css.indexOf('}', css.indexOf('scroll-behavior', at)) + 1);
    // 0.01ms 而不是 0：0 会让 transitionend 不触发，靠它收尾的组件会卡在离场态
    expect(block).toContain('transition-duration: 0.01ms !important');
    expect(block).toContain('animation-duration: 0.01ms !important');
  });

  it('纯淡入的 keyframes 不带 transform', async () => {
    const result = await postcss([
      tailwindcss({
        ...projectConfig,
        content: [{ raw: 'animate-fade-in', extension: 'html' }],
        corePlugins: { preflight: false },
      }),
    ]).process('@tailwind utilities;', { from: 'interactionPolish.test.css' });
    const kf = result.css.match(/@keyframes fade-in\s*\{[\s\S]*?\}\s*\}/)?.[0];
    expect(kf).toBeTruthy();
    expect(kf).toContain('opacity');
    // 带 transform 的话，动画结束回到 none 那一帧会重新栅格化，文字抖一下
    expect(kf).not.toContain('transform');
    expect(result.css).toMatch(/\.animate-fade-in\s*\{[^}]*animation:\s*fade-in/);
  });

  /**
   * `TransitionGroup` 要求全部直接子节点带 key，缺一个就在开发控制台告警。
   * 最容易漏的是 v-for 之外那张静态卡片（新建项目、添加按钮之类）。
   */
  it('TransitionGroup 的直接子节点都带 key', () => {
    const offenders: string[] = [];
    for (const [file, src] of sources) {
      for (const m of src.matchAll(/<TransitionGroup\b[^>]*>([\s\S]*?)<\/TransitionGroup>/g)) {
        for (const child of directChildren(m[1])) {
          if (!/\s:?key=/.test(child)) offenders.push(`${file} ${child.slice(0, 70)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * 片段里「算作子节点」的开始标签：祖先全是 template 才算透传，
 * 也就是 `<template v-for>` 里的行仍按直接子节点检查。
 */
function directChildren(fragment: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z][\w.-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)\s*(\/?)>/g;
  for (const m of fragment.matchAll(re)) {
    if (m[1] === '/') {
      stack.pop();
      continue;
    }
    const tag = m[2];
    if (tag !== 'template' && stack.every(a => a === 'template')) out.push(`<${tag}${m[3]}>`);
    if (m[4] !== '/') stack.push(tag);
  }
  return out;
}

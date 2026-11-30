import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * 关键帧里不许出现 filter。
 *
 * 给正在动画的内容加 blur，Chromium 会按动画中间态光栅化整块，文字出现横向波纹，
 * 要滚动强制重绘才恢复。流式输出每来一段就新建一块，这个现象尤其明显。
 * 淡入与位移用 opacity / transform 就够，那两个走合成器，不重绘字形。
 */
const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const roots = [
  resolve(here, '../..'),
  resolve(repoRoot, 'packages/ui/src'),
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

/** .vue 只取 style 块，模板里的 filter 字样不算 */
function cssOf(file: string): string {
  const text = readFileSync(file, 'utf8');
  if (!file.endsWith('.vue')) return text;
  return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
}

describe('关键帧', () => {
  it('不用 filter 做动画，字形才不会按中间态光栅化', () => {
    const bad: string[] = [];
    for (const file of roots.flatMap(r => walk(r))) {
      const css = cssOf(file);
      if (!css.includes('@keyframes')) continue;
      const root = postcss.parse(css, { from: file });
      root.walkAtRules(/keyframes/, rule => {
        rule.walkDecls('filter', decl => {
          bad.push(`${file.replace(repoRoot, '')} @${rule.name} ${decl.value}`);
        });
      });
    }
    expect(bad).toEqual([]);
  });
});

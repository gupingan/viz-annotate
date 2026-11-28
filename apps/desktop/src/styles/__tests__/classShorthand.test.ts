import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const roots = [resolve(here, '../..'), resolve(repoRoot, 'packages/ui/src')];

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

/**
 * Tailwind 的 `utility-(--var)` 缩写是 v4 语法，在 v3 下不匹配任何插件，一个类都不生成。
 * 任意值一律写成 `utility-[var(--var)]`。
 */
describe('Tailwind 任意值写法', () => {
  it('源码里没有 -(--) 缩写类', () => {
    const offenders: string[] = [];
    for (const dir of roots) {
      for (const file of walk(dir)) {
        const src = readFileSync(file, 'utf8');
        for (const [i, line] of src.split(/\r?\n/).entries()) {
          const hit = line.match(/[A-Za-z0-9:\[\]_-]+-\(--[A-Za-z0-9-]+\)/);
          if (hit) offenders.push(`${file}:${i + 1} ${hit[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

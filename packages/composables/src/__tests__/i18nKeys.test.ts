import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * 源码里用到的每个 i18n key 都要在两份语言表里存在。
 *
 * 打错的 key 不会报错，只会退回英文或直接把 key 打在界面上，控制台里一行
 * intlify 警告。扫源码把这一类挡在测试里。
 *
 * 只认字面量：`t(opt.labelKey)` 这类动态 key 扫不到，也不该扫。
 */

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SCAN_DIRS = ['apps/desktop/src', 'packages/composables/src', 'packages/ui/src'];
const LOCALES = ['zh-cn', 'en'];

/** 字面量 key：t 后跟引号包住的点路径，以及 titleKey / labelKey 的字面量 */
const KEY_PATTERNS = [
  /\bt\(\s*[`'"]([\w.]+)[`'"]/g,
  /\b(?:titleKey|labelKey):\s*[`'"]([\w.]+)[`'"]/g,
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      // 测试自己写断言，不在扫描范围
      if (name !== '__tests__' && name !== 'node_modules' && name !== 'dist') {
        sourceFiles(path, out);
      }
    } else if (name.endsWith('.vue') || name.endsWith('.ts')) {
      out.push(path);
    }
  }
  return out;
}

function flattenKeys(value: unknown, prefix = '', out = new Set<string>()): Set<string> {
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object') flattenKeys(v, key, out);
      else out.add(key);
    }
  }
  return out;
}

function localeKeys(lang: string): Set<string> {
  const raw = readFileSync(join(ROOT, 'packages/i18n/src/locales', `${lang}.json`), 'utf-8');
  return flattenKeys(JSON.parse(raw));
}

describe('i18n 文案表', () => {
  it('源码用到的 key 两份语言表都要有', () => {
    const have = Object.fromEntries(LOCALES.map(l => [l, localeKeys(l)]));
    const used = new Set<string>();

    for (const dir of SCAN_DIRS) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        const src = readFileSync(file, 'utf-8');
        for (const pattern of KEY_PATTERNS) {
          for (const m of src.matchAll(pattern)) used.add(m[1]!);
        }
      }
    }

    const missing: string[] = [];
    for (const key of [...used].sort()) {
      for (const lang of LOCALES) {
        if (!have[lang]!.has(key)) missing.push(`${lang}: ${key}`);
      }
    }

    expect(missing, '缺的 key 会被打到界面上').toEqual([]);
    expect(used.size, '扫描到的 key 不该是空的，多半是正则失配了').toBeGreaterThan(100);
  });
});

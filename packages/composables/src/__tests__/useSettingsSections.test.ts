import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { useSettingsSections } from '../useSettingsSections';

/**
 * 模板里出现的每个 `card-id` 都必须登记进 sections。
 *
 * `BaseSettingCard` 按 `isCardSearched` 决定渲不渲染，而它只认 sections 里的 id，
 * 侧栏的卡片列表也读同一份。漏登记不是报错，是整张卡静默消失。
 */

const APP_SRC = fileURLToPath(new URL('../../../../apps/desktop/src', import.meta.url));

function vueFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) vueFiles(path, out);
    else if (name.endsWith('.vue')) out.push(path);
  }
  return out;
}

describe('useSettingsSections 注册表', () => {
  it('模板里的 card-id 都登记在 sections 里', () => {
    const { cardIds } = useSettingsSections();
    const registered = new Set(cardIds);
    const missing: string[] = [];

    for (const file of vueFiles(APP_SRC)) {
      const src = readFileSync(file, 'utf-8');
      // 前面必须是空白：`:data-card-id="cardId"` 也会被裸匹配捞到
      for (const m of src.matchAll(/\scard-id="([^"]+)"/g)) {
        if (!registered.has(m[1]!)) missing.push(`${m[1]} — ${file}`);
      }
    }

    expect(missing, '没登记的卡片不会渲染').toEqual([]);
  });
});

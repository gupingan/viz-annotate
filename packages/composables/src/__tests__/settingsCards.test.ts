import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { sections } from '../useSettingsSections';

/**
 * 侧栏注册的卡片与各 Section 组件里实际摆出来的卡片必须一一对应。
 *
 * 注册了没摆出来，点侧栏就什么都不会发生 —— `scrollTo` 拿不到元素直接返回；
 * 反过来摆了没注册，滚动高亮也找不到它。另一头的卡片写在 apps/desktop 的
 * `views/settings/components/*Section.vue` 里，那边只能按 `card-id` 属性读。
 */
function renderedCardIds(): string[] {
  const dir = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    '..',
    'apps',
    'desktop',
    'src',
    'views',
    'settings',
    'components',
  );
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('Section.vue')) continue;
    for (const m of readFileSync(join(dir, name), 'utf8').matchAll(/card-id="([^"]+)"/g)) {
      const id = m[1];
      if (id) out.push(id);
    }
  }
  return out;
}

const registered = sections.flatMap(s => s.cards.map(c => c.id));

describe('设置侧栏', () => {
  it('注册的卡片都有对应界面', () => {
    const rendered = renderedCardIds();
    expect(registered.filter(id => !rendered.includes(id))).toEqual([]);
  });

  it('界面里的卡片都注册过', () => {
    const known = new Set(registered);
    expect(renderedCardIds().filter(id => !known.has(id))).toEqual([]);
  });
});

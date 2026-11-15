import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { AGENT_PERMISSION_DEFS } from '@viz-annotate/types';

/**
 * 权限矩阵三方对齐：TS 的 `AGENT_PERMISSION_DEFS`、Rust 的 `AgentPermissions`、
 * 两份语言表的 `agent.permissions.*`。
 *
 * 三方各自维护，少一方不会报错，只会少一行、少一个开关、或者界面上打出 key。
 * 权限表少一行等于少一条管控，所以挡在测试里。
 */

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const LOCALES = ['zh-cn', 'en'];

function toSnake(camel: string): string {
  return camel.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
}

function localeKeys(lang: string): Set<string> {
  const raw = readFileSync(join(ROOT, 'packages/i18n/src/locales', `${lang}.json`), 'utf-8');
  const out = new Set<string>();
  const walk = (value: unknown, prefix: string) => {
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        walk(v, prefix ? `${prefix}.${k}` : k);
      }
    } else {
      out.add(prefix);
    }
  };
  walk(JSON.parse(raw), '');
  return out;
}

/** Rust 里 AgentPermissions 那一段的字段名 */
function rustPermissionFields(): string[] {
  const src = readFileSync(join(ROOT, 'apps/desktop/src-tauri/src/models/agent.rs'), 'utf-8');
  const block = /pub struct AgentPermissions \{([\s\S]*?)\n\}/.exec(src);
  if (!block) throw new Error('找不到 AgentPermissions');
  return [...block[1]!.matchAll(/pub (\w+): bool/g)].map(m => m[1]!);
}

describe('Agent 权限矩阵', () => {
  it('TS 定义与 Rust 的 AgentPermissions 字段一一对上', () => {
    const ts = AGENT_PERMISSION_DEFS.map(d => toSnake(d.key)).sort();
    const rust = rustPermissionFields().sort();

    expect(rust, 'Rust 的字段集变了要同步 TS').toEqual(ts);
    expect(AGENT_PERMISSION_DEFS.length, '不许有重复的权限键').toBe(new Set(ts).size);
  });

  it('每条权限两份语言表都有文案', () => {
    const have = Object.fromEntries(LOCALES.map(l => [l, localeKeys(l)]));
    const missing: string[] = [];
    for (const def of AGENT_PERMISSION_DEFS) {
      for (const suffix of ['label', 'hint']) {
        const key = `agent.permissions.${def.key}.${suffix}`;
        for (const lang of LOCALES) {
          if (!have[lang]!.has(key)) missing.push(`${lang}: ${key}`);
        }
      }
    }
    expect(missing, '缺的文案会把 key 打在界面上').toEqual([]);
  });

  it('级别只认 L1 与 L2，L0 是只读不进开关表', () => {
    for (const def of AGENT_PERMISSION_DEFS) {
      expect(['L1', 'L2']).toContain(def.level);
    }
  });
});

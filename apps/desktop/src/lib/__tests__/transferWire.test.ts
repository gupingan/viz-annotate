import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../../../../..');

/**
 * 传输事件的线上字段与 TS 类型必须一字不差。
 *
 * 出过的事：Rust 发 `projectId`，TS 写 `project`，`done.project` 永远 undefined，
 * 云图管理传完不刷新、工作区下载完不刷新，类型检查一点都看不出来。
 */
const PAIRS: [string, string][] = [
  ['ProgressEvent', 'TransferProgress'],
  ['ItemEvent', 'TransferItemEvent'],
  ['DoneEvent', 'TransferDone'],
  ['JobSummary', 'TransferJobSummary'],
];

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function rustFields(struct: string): string[] {
  const src = readFileSync(resolve(repoRoot, 'apps/desktop/src-tauri/src/sync/transfer.rs'), 'utf8');
  const body = src.match(new RegExp(`struct ${struct} \\{([\\s\\S]*?)\\n\\}`))?.[1];
  expect(body, struct).toBeTruthy();
  return [...body!.matchAll(/^\s*(?:pub )?([a-z_]+):/gm)].map(m => camel(m[1]));
}

function tsFields(iface: string): string[] {
  const src = readFileSync(resolve(repoRoot, 'packages/types/src/sync.ts'), 'utf8');
  const body = src.match(new RegExp(`interface ${iface} \\{([\\s\\S]*?)\\n\\}`))?.[1];
  expect(body, iface).toBeTruthy();
  return [...body!.matchAll(/^\s*([a-zA-Z]+)[?]?:/gm)].map(m => m[1]);
}

describe('传输事件线上字段', () => {
  it.each(PAIRS)('%s ↔ %s', (rust, ts) => {
    expect(tsFields(ts).sort()).toEqual(rustFields(rust).sort());
  });
});

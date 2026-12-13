import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../..');
const RS_DIR = join(ROOT, 'apps/desktop/src-tauri/src');
const TS_DIR = join(ROOT, 'packages/types/src');

interface RsField {
  name: string;
  rename: string | null;
  hidden: boolean;
}
interface RsStruct {
  name: string;
  renameAll: string | null;
  fields: RsField[];
}

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function rustStructs(dir: string): Map<string, RsStruct> {
  const out = new Map<string, RsStruct>();
  const files: string[] = [];
  (function walk(d: string) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) files.push(p);
    }
  })(dir);

  for (const f of files) {
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(?:pub )?struct ([A-Z]\w*)/);
      if (!m) continue;

      let renameAll: string | null = null;
      for (let j = i - 1; j >= 0; j--) {
        const t = lines[j].trim();
        if (!t || t.startsWith('//')) continue;
        if (t.startsWith('#')) {
          renameAll = t.match(/rename_all\s*=\s*"([^"]+)"/)?.[1] ?? renameAll;
          continue;
        }
        break;
      }

      // 属性行修饰的是下一个字段，得攒着等字段出现再结算
      let pending: string[] = [];
      const fields: RsField[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const t = lines[j].trim();
        if (t === '}') break;
        if (!t || t.startsWith('///') || t.startsWith('//')) continue;
        if (t.startsWith('#')) {
          pending.push(t);
          continue;
        }
        const fm = t.match(/^(?:pub )?([a-z_][a-z0-9_]*)\s*:\s*\S/);
        if (!fm) continue;
        const attrs = pending;
        pending = [];
        fields.push({
          name: fm[1],
          rename: attrs.map((a) => a.match(/rename\s*=\s*"([^"]+)"/)?.[1]).filter(Boolean).pop() ?? null,
          // 只有一路都不上线的才算隐藏；skip_serializing_if 只是「没值就不写」，字段名仍然要对应
          hidden: attrs.some((a) => /\bskip\s*[,)"]/.test(a) || /flatten/.test(a)),
        });
      }
      if (fields.length && !out.has(m[1])) out.set(m[1], { name: m[1], renameAll, fields });
    }
  }
  return out;
}

function wireNames(s: RsStruct): string[] {
  return s.fields
    .filter((f) => !f.hidden)
    .map((f) => f.rename ?? (s.renameAll === 'camelCase' ? camel(f.name) : f.name));
}

function tsKeys(iface: string): string[] {
  for (const f of readdirSync(TS_DIR)) {
    if (!f.endsWith('.ts')) continue;
    const m = readFileSync(join(TS_DIR, f), 'utf8').match(
      new RegExp(`export interface ${iface}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`),
    );
    if (m) return [...m[1].matchAll(/^\s{2}(?:readonly )?([a-zA-Z_]\w*)\??\s*:/gm)].map((x) => x[1]);
  }
  return [];
}

/** TS 接口名 → Rust 结构体名；不同名的登记在这里 */
const PAIRS: Record<string, string> = {
  TransferDone: 'DoneEvent',
  TransferProgress: 'ProgressEvent',
  TransferItemEvent: 'ItemEvent',
  TransferJobSummary: 'JobSummary',
  SyncConnectionTest: 'ConnectionTest',
  SyncConflictItem: 'ConflictItem',
  SyncPushReport: 'PushReport',
  SyncPullReport: 'PullReport',
  AppText: 'AppError',
};

const NAMES = [
  'AppSettings', 'WebDavSettings', 'SyncProviders', 'WorkspaceSettings', 'PanelSettings',
  'DrawingSettings', 'ShortcutConfig', 'SnapSettings', 'RulerSettings', 'RulerIndicatorSettings',
  'ZoneWidths', 'AuxiliarySettings', 'PredictConfig', 'PredictCommon', 'YoloOnnxConfig',
  'UltralyticsApiConfig', 'PythonScriptConfig', 'SegmentConfig', 'SegmentPrompt', 'PointPrompt',
  'SegmentHit',
  'ModelPack', 'EnvReport', 'LoadReport', 'PredictResult', 'ProjectConfig', 'LabelDef',
  'KeypointDef', 'Annotation', 'AnnotationRecord', 'Point', 'KeypointInstance', 'AgentConfig',
  'AgentModel', 'ProbedModel', 'AgentPermissions', 'AgentSession', 'AgentSessionSummary', 'SessionSnapshot',
  'SessionMessage', 'SessionToolCall', 'SessionImageChange', 'SessionLabelChange',
  'SessionAuditEntry', 'PendingToolCall', 'LocalImage', 'LocalImageDir', 'CloudImage',
  'CloudImageList', 'SyncConflictItem', 'SettingsConflict', 'SettingsSyncReport', 'ReportError',
  'SyncConnectionTest', 'AppText', 'TransferDone', 'TransferProgress', 'TransferItemEvent',
  'TransferJobSummary', 'SyncPushReport', 'SyncPullReport', 'RemoteProject', 'RateLimitState',
];

/**
 * 事件负载与命令返回值一样跨语言边界，但类型声明散在 api 层，不在 packages/types 里。
 * 在这里点名配对，漏了就红。
 */
const EXTRA_PAIRS: [string, string, string][] = [
  // [TS 接口, TS 文件, Rust 结构体]
  ['ThumbnailReadyEvent', 'apps/desktop/src/api/image.ts', 'ThumbnailReady'],
  ['AppTextPayload', 'apps/desktop/src/api/invoke.ts', 'AppError'],
];

function tsKeysIn(rel: string, iface: string): string[] {
  const m = readFileSync(join(ROOT, rel), 'utf8').match(
    new RegExp(`(?:export )?interface ${iface}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`),
  );
  if (!m) return [];
  return [...m[1].matchAll(/^\s{2}(?:readonly )?([a-zA-Z_]\w*)\??\s*:/gm)].map((x) => x[1]);
}

const RS = rustStructs(RS_DIR);

/** Rust 命令形参（snake_case）与前端 invoke 的键名（camelCase）互查 */
function commandParams(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const files: string[] = [];
  (function walk(d: string) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) files.push(p);
    }
  })(RS_DIR);
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/#\[tauri::command\][\s\S]{0,600}?pub (?:async )?fn (\w+)\s*\(([\s\S]*?)\)\s*->/g)) {
      const params = [...m[2].matchAll(/(?:^|,)\s*(?:mut )?([a-z_][a-z0-9_]*):/g)]
        .map((x) => x[1])
        .filter((p) => !['app', 'state', 'window'].includes(p));
      out.set(m[1], params);
    }
  }
  return out;
}

function invokeArgs(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const dir = join(ROOT, 'apps/desktop/src/api');
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.ts')) continue;
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/invoke(?:<[^>]*>)?\(\s*'(\w+)'([\s\S]{0,500}?)\)\s*[,;]/g)) {
      const obj = m[2].match(/\{([\s\S]*)\}/);
      if (!obj) continue;
      // 简写属性 `{ projectId }` 没有冒号，只认 `name:` 会把大半调用漏掉
      const keys: string[] = [];
      for (const raw of obj[1].split(',')) {
        const part = raw.trim();
        if (!part || part.startsWith('...')) continue;
        const named = part.match(/^'?([a-zA-Z_]\w*)'?\s*:/);
        const short = part.match(/^([a-zA-Z_]\w*)$/);
        if (named) keys.push(named[1]);
        else if (short) keys.push(short[1]);
      }
      if (keys.length) out.set(m[1], keys);
    }
  }
  return out;
}

describe('Rust 线上字段 ↔ TS 接口', () => {
  it('解析器读得到结构体、rename_all 与属性归属', () => {
    expect(RS.size).toBeGreaterThan(80);
    expect(RS.get('DoneEvent')?.renameAll).toBe('camelCase');
    expect(RS.get('Annotation')?.renameAll).toBe('camelCase');
    expect(RS.get('ProjectConfig')?.renameAll).toBe('camelCase');
    expect(wireNames(RS.get('Annotation')!)).toEqual([
      'id', 'annotationType', 'labelId', 'points', 'locked', 'hidden', 'fromPredict',
      'keypoints', 'groupId',
    ]);
  });

  it.each(NAMES)('%s', (n) => {
    const rs = RS.get(PAIRS[n] ?? n);
    expect(rs, `Rust 侧找不到 ${PAIRS[n] ?? n}`).toBeTruthy();
    const keys = tsKeys(n);
    expect(keys.length, `TS 侧 ${n} 没解析到字段`).toBeGreaterThan(0);
    expect(keys.slice().sort()).toEqual(wireNames(rs!).slice().sort());
  });

  it.each(EXTRA_PAIRS)('%s ↔ %s', (iface, file, struct) => {
    const rs = RS.get(struct);
    expect(rs, `Rust 侧找不到 ${struct}`).toBeTruthy();
    const keys = tsKeysIn(file, iface);
    expect(keys.length, `${file} 里没解析到 ${iface}`).toBeGreaterThan(0);
    expect(keys.slice().sort()).toEqual(wireNames(rs!).slice().sort());
  });

  it('前端 invoke 的键名都能落到 Rust 形参', () => {
    const cmds = commandParams();
    const args = invokeArgs();
    expect(cmds.size, '没解析到 Rust 命令').toBeGreaterThan(30);
    expect(args.size, '没解析到前端 invoke').toBeGreaterThan(20);
    const drift: string[] = [];
    for (const [cmd, keys] of args) {
      const params = cmds.get(cmd);
      if (!params) continue;
      for (const k of keys) {
        const snake = k.replace(/([A-Z])/g, '_$1').toLowerCase();
        if (!params.includes(k) && !params.includes(snake)) {
          drift.push(`${cmd}: 前端传 ${k}，Rust 形参只有 [${params.join(', ')}]`);
        }
      }
    }
    expect(drift).toEqual([]);
  });
});

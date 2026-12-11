import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import en from '../locales/en.json';
import zhCN from '../locales/zh-cn.json';

/**
 * 后端抛的文案码与插值参数。
 *
 * 错误码以字符串字面量出现在 Rust 侧，前端按 `errors.<code>` / `messages.<code>`
 * 动态查，静态分析看不见这些键，i18n 清理工具会把它们当未使用文案删掉。
 * 这张表是两头的对照基准。
 */
const CODE_PARAMS: Record<string, readonly string[]> = {
  'app.internalError': ['detail'],
  'app.openFailed': ['detail'],

  'file.readFailed': ['detail'],
  'file.writeFailed': ['detail'],
  'file.removeFailed': ['detail'],
  'file.parseFailed': ['file', 'detail'],

  'export.outputNotAbsolute': [],
  'export.fileExists': ['path'],
  'export.outputNotZip': [],
  'export.createDirFailed': ['detail'],
  'export.unknownFormat': ['format'],
  'export.nameCollision': ['format', 'lines'],
  'export.nameCollisionTruncated': ['format', 'lines', 'count'],

  'project.idInvalid': [],
  'project.nameInvalid': [],
  'project.labelNotFound': ['id'],
  'project.recordMissing': ['name'],

  'image.dirMissing': [],
  'image.statFailed': ['path'],
  'image.zeroWidth': [],
  'image.invalidPath': [],

  'predict.ultralyticsConfigIncomplete': [],
  'predict.projectNotFound': ['projectId'],
  'predict.pythonNotConfigured': [],
  'predict.pythonScriptEmpty': [],
  'predict.pythonScriptNotFound': ['path'],
  'predict.ultralyticsModelIdInvalid': ['id'],
  'predict.sessionBuilderFailed': ['detail'],
  'predict.modelLoadFailed': ['path', 'detail'],
  'predict.pythonRunFailed': ['detail'],
  'predict.noOutput': ['sentinel'],
  'predict.outputNotJson': ['detail', 'raw'],
  'predict.packIncomplete': [],
  'predict.packNotFound': ['id'],
  'predict.noPrompt': [],

  'inference.pythonLaunchFailed': ['path', 'detail'],
  'inference.pythonScriptExited': ['exitCode', 'path', 'stderr'],
  'inference.tempScriptWriteFailed': ['detail'],
  'inference.sdkWriteFailed': ['detail'],
  'inference.modelNotFound': ['dir'],
  'inference.modelNotLoaded': [],
  'inference.segmentOutputCount': ['count'],
  'inference.inputFailed': ['detail'],
  'inference.runFailed': ['detail'],
  'inference.decodeFailed': ['detail'],
  'inference.outputExtractFailed': ['index', 'detail'],
  'inference.requestFailed': ['detail'],
  'inference.readFailed': ['detail'],
  'inference.apiError': ['status', 'body'],
  'inference.badResponse': ['detail', 'body'],
  'inference.httpClientFailed': ['detail'],
  'inference.multipartFailed': ['detail'],
  'inference.workerLaunchFailed': ['path', 'detail'],
  'inference.workerTimeout': ['secs'],
  'inference.workerFailed': ['detail'],
  'inference.workerRejected': ['detail'],

  'sync.cleanupFailed': ['count'],
  'sync.projectCloudSyncOff': ['projectId'],
  'sync.settingsSyncOff': [],
  'sync.agentSyncOff': [],
  'sync.writeRefused': [],
  'sync.readAborted': [],
  'sync.imageNameEmpty': [],
  'sync.imageNameReserved': [],
  'sync.imageNameForbiddenChar': ['char'],
  'sync.imageNamePartSuffix': [],
  'sync.invalidConflictPath': [],
  'sync.notEnabled': [],
  'sync.serverUrlInvalid': ['detail'],
  'sync.basePathInvalid': [],
  'sync.projectIdMismatch': ['projectId', 'remoteId'],
  'sync.imageDirNotSet': [],
  'sync.imageDirCreateFailed': ['detail'],
  'sync.transferAlreadyRunning': [],
  'sync.rateLimited': [],
  'sync.rateLimitedDetail': ['detail'],
  'sync.authFailed': [],
  'sync.remotePathMissing': ['target'],
  'sync.methodRejected': ['method'],
  'sync.parentMissing': ['target'],
  'sync.serverStatus': ['status'],
  'sync.serverStatusDetail': ['status', 'detail'],
  'sync.requestFailed': ['detail'],
  'sync.readFailed': ['detail'],
  'sync.clientFailed': ['detail'],
  'sync.urlInvalid': ['detail'],
  'sync.downloadInterrupted': ['detail'],
  'sync.propfindDecodeFailed': ['detail'],
  'sync.propfindParseFailed': ['detail'],
  'sync.copyBesideOriginal': [],
  'sync.recordImageMismatch': ['name'],
  'sync.cloudAgentMissing': [],
  'sync.cloudSettingsMissing': [],
  'sync.autoPushPaused': [],

  'transfer.duplicateName': [],
  'transfer.aborted': [],
  'transfer.noSource': [],
  'transfer.sourceGone': [],
  'transfer.writeRefused': [],
  'transfer.writeFailed': ['detail'],
  'transfer.notPersisted': [],

  'agent.noModelSelected': [],
  'agent.invalidId': ['id'],
  'agent.sessionNotFound': ['sessionId'],
  'agent.revertPointNotFound': ['at'],
  'agent.titleFailed': ['detail'],
  'agent.toolCallMissing': ['id'],
  'agent.requestFailed': ['detail'],
  'agent.readFailed': ['detail'],
  'agent.endpointUnreachable': ['detail'],
  'agent.probeFailed': ['detail'],
  'agent.modelsUnsupported': [],
  'agent.streamBroken': ['detail'],
  'agent.streamError': ['body'],
  'agent.streamIdle': ['secs'],
  'agent.emptyReply': [],
  'agent.truncated': ['tokens', 'max'],
  'agent.truncatedAtModelLimit': ['tokens', 'max'],
  'agent.truncatedNoCap': [],
  'agent.apiError': ['status', 'body'],
  'agent.badResponse': ['detail', 'body'],
  'agent.unknownDialect': ['name'],
  'agent.noContent': ['body'],
  'agent.noChoices': ['body'],
  'agent.imageReadFailed': ['path', 'detail'],
  'agent.imageTypeUnsupported': ['name'],
  'agent.revertStep': ['count'],
  'agent.sync.inSync': [],
  'agent.sync.remoteChanged': [],
  'agent.sync.pushed': [],
  'agent.sync.pulled': [],

  'settings.sync.inSync': [],
  'settings.sync.remoteChanged': [],
  'settings.sync.pushed': [],
  'settings.sync.pulled': [],
};

type Messages = Record<string, unknown>;

/** 把嵌套文案摊成 `a.b.c` -> 文案 */
function flatten(node: unknown, prefix: string, out: Map<string, string>) {
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node as Messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else flatten(value, path, out);
  }
}

/** 错误与提示两个组的全部文案，键是 `errors.x` / `messages.x` */
function allMessages(messages: Messages): Map<string, string> {
  const out = new Map<string, string>();
  flatten(messages.errors, 'errors', out);
  flatten(messages.messages, 'messages', out);
  return out;
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

const zh = allMessages(zhCN);
const enUs = allMessages(en);
const expected = new Set(
  Object.keys(CODE_PARAMS).flatMap((code) => [`errors.${code}`, `messages.${code}`]),
);

describe('文案码', () => {
  it('每个码在两种语言里都有一条文案', () => {
    for (const [key, text] of zh) {
      expect(expected.has(key), `表里没有 ${key}`).toBe(true);
      expect(enUs.has(key), `en 缺 ${key}`).toBe(true);
      expect(text.trim(), `${key} 是空的`).not.toBe('');
    }
    for (const key of enUs.keys()) {
      expect(zh.has(key), `zh-cn 缺 ${key}`).toBe(true);
    }
  });

  it('表里的码都有文案', () => {
    for (const code of Object.keys(CODE_PARAMS)) {
      const hit = zh.has(`errors.${code}`) || zh.has(`messages.${code}`);
      expect(hit, `${code} 一条文案都没有`).toBe(true);
    }
  });

  it('占位符与后端传的参数名一致', () => {
    for (const [code, params] of Object.entries(CODE_PARAMS)) {
      const want = [...params].sort();
      for (const [lang, m] of [['zh-cn', zh], ['en', enUs]] as const) {
        const key = m.has(`errors.${code}`) ? `errors.${code}` : `messages.${code}`;
        expect(placeholders(m.get(key)!), `${lang} ${key}`).toEqual(want);
      }
    }
  });

  it('后端抛的每个码都在表里', () => {
    const thrown = thrownByBackend();
    expect(thrown.filter((c) => !(c in CODE_PARAMS))).toEqual([]);
    // 反过来：表里的码后端还在抛，别留下没人用的文案
    expect(Object.keys(CODE_PARAMS).filter((c) => !thrown.includes(c))).toEqual([]);
  });
});

/**
 * 从 Rust 源码里认出对外抛的文案码。
 *
 * 认的是 `AppError::*` / `AppMessage::*` 的第一个参数，字面量与 `const X: &str`
 * 常量都算，不看方法名，将来加了新的构造函数也照样抓得到。只收 `域.名字` 形状
 * 的串，夹具里的自然语言串因此不会被当成文案码，无需按路径排除测试模块。
 */
function thrownByBackend(): string[] {
  const srcRoot = join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    '..',
    'apps',
    'desktop',
    'src-tauri',
    'src',
  );
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.rs')) files.push(p);
    }
  };
  walk(srcRoot);

  const consts = new Map<string, string>();
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(
      /const\s+(\w+)\s*:\s*&str\s*=\s*"([^"]+)"/g,
    )) {
      consts.set(m[1], m[2]);
    }
  }

  const codes = new Set<string>();
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(
      /(?:AppError|AppMessage)::\w+\(\s*("[^"]+"|\w+)/g,
    )) {
      const raw = m[1];
      const code = raw.startsWith('"') ? raw.slice(1, -1) : consts.get(raw);
      if (code && /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(code)) codes.add(code);
    }
  }
  return [...codes].sort();
}

import { invoke as rawInvoke } from '@tauri-apps/api/core';
import { i18n } from '@viz-annotate/i18n';
import type { Lang } from '@viz-annotate/types';

/**
 * 后端 `AppError` / `AppMessage` 序列化过来的形状，见 src-tauri/src/models/error.rs。
 */
interface AppTextPayload {
  code: string;
  params?: Record<string, unknown> | null;
  /** 未经 i18n 的原文，只有 code 为 raw 时才有 */
  fallback?: string;
}

function isAppText(v: unknown): v is AppTextPayload {
  return !!v && typeof v === 'object' && typeof (v as AppTextPayload).code === 'string';
}

function parsePayload(e: unknown): AppTextPayload | null {
  if (isAppText(e)) return e;
  if (typeof e === 'string' && e.startsWith('{')) {
    try {
      const v: unknown = JSON.parse(e);
      return isAppText(v) ? v : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 把后端的 `AppError` / `AppMessage` 翻成用户能看的一句话。
 *
 * 后端只给文案码与参数，文案在 i18n 的 `errors.*` 或 `messages.*` 下。找不到就退回
 * `fallback`（未迁移的老串），再不行才显示错误码本身。换语言或漏翻译时
 * 至少还能看见点什么，而不是 `[object Object]`。
 *
 * 传 `locale` 就固定取那份语言的文案，不跟界面走。
 */
export function decodeError(e: unknown, locale?: Lang): string {
  const payload = parsePayload(e);
  if (!payload) return String(e);
  const params = (payload.params ?? {}) as Record<string, unknown>;
  const head = translate(payload.code, params, locale) ?? (payload.fallback || payload.code);
  // 子错误跟着 params 走，逐条翻好拼在标题后面
  const nested = Array.isArray(params.errors) ? params.errors : [];
  return nested.length ? [head, ...nested.map(i => reportLine(i, locale))].join('\n') : head;
}

/**
 * 报告里的一条：`路径: 原因`。任务级失败没有路径，只有原因。
 *
 * `locale` 固定取那一份语言的文案，不跟界面走。
 */
export function reportLine(item: unknown, locale?: Lang): string {
  const it = (item ?? {}) as { path?: string; error?: unknown };
  const reason = decodeError(it.error, locale);
  if (!it.path) return reason;
  // composer 的 t 没有 (key, locale, named) 这形，locale 走 options
  return locale
    ? i18n.global.t('common.itemError', { path: it.path, reason }, { locale })
    : i18n.global.t('common.itemError', { path: it.path, reason });
}

function translate(code: string, params: Record<string, unknown>, locale?: Lang): string | null {
  const { t, te } = i18n.global;
  // 同步报告里的成功文案走 messages.*，与错误共用一个解码入口，
  // 否则调用点拿错函数就只剩一个码
  for (const group of ['errors', 'messages']) {
    const key = `${group}.${code}`;
    // 先 te 再 t：两组都要试一遍，直接 t 会让没命中的那组打出 intlify 缺键警告
    if (!(te(key) || te(key, 'en'))) continue;
    return locale ? t(key, params, { locale }) : t(key, params);
  }
  return null;
}

/**
 * 抛给调用点的错误。
 *
 * 调用点普遍用 `String(e)` 显示它，`Error` 的默认 toString 会多出一个 `Error: ` 前缀。
 */
class CommandError extends Error {
  override toString(): string {
    return this.message;
  }
}

/**
 * Tauri 命令的统一入口。
 *
 * 在这里把结构化错误翻成字符串再抛，下游就能继续用 `String(e)` 显示。
 */
export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await rawInvoke<T>(cmd, args);
  } catch (e) {
    throw new CommandError(decodeError(e));
  }
}

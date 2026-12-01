/**
 * 限流暂停期间的提示与恢复。
 *
 * 暂停中自动推送一个请求都不发，改动攒在后端，除此之外只有两件事：让用户知道
 * 发生了什么，以及到点把攒下的补推掉。
 */
import { useToast } from '@viz-annotate/composables';
import { i18n } from '@viz-annotate/i18n';
import { tauri } from '@/api';

/** 一个会话里只提示一次，后续不再提示 */
let announced = false;
let resumeTimer: ReturnType<typeof setTimeout> | undefined;

/** 恢复时刻只给时:分：用户关心的是「还得等多久」 */
export function pauseClock(until: string): string {
  const at = new Date(until);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** 自动推送被限流暂停了。每会话只提示一次，并约好到点补推 */
export function announcePause(until: string) {
  if (!announced) {
    announced = true;
    useToast().warning(i18n.global.t('settings.sync.rateLimited', { time: pauseClock(until) }));
  }
  armPauseResume(until);
}

/**
 * 约好到点把攒下的改动送出去，不提示。
 *
 * 手动操作触发的限流已经报过错了，剩下的只是别让它一直停在暂停态。
 */
export function armPauseResume(until: string) {
  clearTimeout(resumeTimer);
  const ms = Date.parse(until) - Date.now();
  if (!Number.isFinite(ms)) return;
  resumeTimer = setTimeout(() => void resumeNow(), Math.max(ms, 0) + 1000);
}

/** 解除暂停并补推。推出东西了才提示 */
async function resumeNow() {
  announced = false;
  const sent = await tauri.syncRateLimitResume().catch(() => 0);
  if (sent > 0) {
    useToast().success(i18n.global.t('settings.sync.rateLimitResumed', { count: sent }));
    return;
  }
  // 恢复后立刻又被限流：保持暂停并重新提示，不能显示成已经好了
  const state = await tauri.syncRateLimitState().catch(() => null);
  if (state) announcePause(state.until);
}

/** 启动时接上一次的状态：还在暂停就重新预约恢复，没暂停就补推上次攒下的改动 */
export async function initSyncPause() {
  const state = await tauri.syncRateLimitState().catch(() => null);
  if (state) {
    announcePause(state.until);
    return;
  }
  await tauri.syncFlushPending().catch(() => 0);
}

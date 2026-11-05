/**
 * 限流暂停期间的提示与恢复。
 *
 * 暂停中自动推送一个请求都不发，改动攒在后端；这里只负责让用户知道
 * 发生了什么，以及到点把攒下的补推掉。
 */
import { useToast } from '@viz-annotate/composables';
import { i18n } from '@viz-annotate/i18n';
import { tauri } from '@/api';

/** 一个会话里只提一次，之后就安静 */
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
 * 手动操作触发的限流自己已经报过错了，这里只负责别让它一直歇着。
 */
export function armPauseResume(until: string) {
  clearTimeout(resumeTimer);
  const ms = Date.parse(until) - Date.now();
  if (!Number.isFinite(ms)) return;
  resumeTimer = setTimeout(() => void resumeNow(), Math.max(ms, 0) + 1000);
}

/** 解除暂停并补推。真推出东西了才说话 */
async function resumeNow() {
  announced = false;
  const sent = await tauri.syncRateLimitResume().catch(() => 0);
  if (sent > 0) {
    useToast().success(i18n.global.t('settings.sync.rateLimitResumed', { count: sent }));
    return;
  }
  // 一恢复就撞回限流：接着歇，别让用户以为已经好了
  const state = await tauri.syncRateLimitState().catch(() => null);
  if (state) announcePause(state.until);
}

/** 启动时接上一次的状态：还在暂停就接着约，没暂停就把上次攒下的补推 */
export async function initSyncPause() {
  const state = await tauri.syncRateLimitState().catch(() => null);
  if (state) {
    announcePause(state.until);
    return;
  }
  await tauri.syncFlushPending().catch(() => 0);
}

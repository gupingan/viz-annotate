import { i18n } from '@viz-annotate/i18n';
import { toast } from 'vue-sonner';

/**
 * Toast 消息通知 composable（基于 vue-sonner）。
 *
 * 使用 Sonner 的全局 toast() 函数，不再需要状态管理和模板渲染。
 * 在 App.vue 中放置 <Toaster /> 组件即可。
 */

/** toast 文案能不能被复制。由应用设置驱动，App.vue 每次改设置时同步过来 */
let copyable = true;

export function setToastCopyable(on: boolean) {
  copyable = on;
}

/**
 * 复制动作挂在错误和警告上。
 *
 * 成功提示就一句「已保存」，没人要复制它；要复制的是带技术细节的那类，
 * 错误码、权限名、文件路径都长在那里面。
 */
function copyAction(text: string) {
  return {
    label: i18n.global.t('common.copy'),
    onClick: () => void navigator.clipboard.writeText(text),
  };
}

export function useToast() {
  return {
    success: (msg: string) => toast.success(msg),
    error: (msg: string) => toast.error(msg, copyable ? { action: copyAction(msg) } : undefined),
    info: (msg: string) => toast.info(msg),
    warning: (msg: string) =>
      toast.warning(msg, copyable ? { action: copyAction(msg) } : undefined),
    /** 带一个可点动作的提示，用于「刚做完，要不要反悔」 */
    successAction: (msg: string, label: string, onClick: () => void) =>
      toast.success(msg, { action: { label, onClick } }),
  };
}

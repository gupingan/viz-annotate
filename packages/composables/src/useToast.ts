import { toast } from 'vue-sonner';

/**
 * Toast 消息通知 composable（基于 vue-sonner）。
 *
 * 使用 Sonner 的全局 toast() 函数，不再需要状态管理和模板渲染。
 * 在 App.vue 中放置 <Toaster /> 组件即可。
 */
export function useToast() {
  return {
    success: (msg: string) => toast.success(msg),
    error: (msg: string) => toast.error(msg),
    info: (msg: string) => toast.info(msg),
    warning: (msg: string) => toast.warning(msg),
  };
}

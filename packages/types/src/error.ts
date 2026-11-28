/** 后端 `AppError` / `AppMessage` 序列化过来的形状，见 src-tauri/src/models/error.rs */
export interface AppText {
  /** 稳定文案码，i18n 的键 */
  code: string;
  /** 插值参数 */
  params?: Record<string, unknown> | null;
  /** 未国际化的兜底原文，只有 code 为 raw 时才有 */
  fallback?: string;
}

/** 同步报告里的一条失败：哪个文件，为什么 */
export interface ReportError {
  /** 远端或本地的相对路径；任务级失败为空串 */
  path: string;
  error: AppText;
}

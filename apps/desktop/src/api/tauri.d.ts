/**
 * @tauri-apps/api/core 的类型声明补充。
 * 确保 invoke 函数具有泛型返回值类型。
 */
declare module '@tauri-apps/api/core' {
  export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

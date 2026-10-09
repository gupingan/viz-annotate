import { invoke } from '@tauri-apps/api/core';

const api = {
  listImagesInDir: (dir: string) => invoke<string[]>('list_images_in_dir', { dir }),
  readImageBase64: (path: string) => invoke<string>('read_image_base64', { path }),
  readImageBytes: (path: string) => invoke<number[]>('read_image_bytes', { path }),
  getImageDimensions: (path: string) => invoke<[number, number]>('get_image_dimensions', { path }),
  deleteFile: (path: string) => invoke<void>('delete_file', { path }),
  /**
   * 后台批量生成缩略图。
   *
   * **命令立即返回**，结果与进度走事件（见 {@link THUMBNAIL_EVENTS}）：
   * 生成要解码整张原图，放在命令里同步跑会把窗口拖成「未响应」。
   * `files` 请按优先级排序，视口里最先看到的排前面。
   */
  requestThumbnails: (dir: string, files: string[]) =>
    invoke<void>('request_thumbnails', { dir, files }),
  importImages: (sources: string[], destDir: string, policy: 'overwrite' | 'skip') =>
    invoke<{ imported: number; skipped: number }>('import_images', {
      sources,
      destDir,
      policy,
    }),
};

/**
 * 缩略图后台生成推送的事件。
 *
 * 载荷 `{ file, dataUrl }`，一张图一个；`dataUrl` 为空串表示这张生成失败。
 * 进度由前端按「已出结果 / 已请求」自己数。
 */
export const THUMBNAIL_READY = 'thumbnail-ready';

/** {@link THUMBNAIL_READY} 的载荷 */
export interface ThumbnailReadyEvent {
  file: string;
  dataUrl: string;
}

export default api;

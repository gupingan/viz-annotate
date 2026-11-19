import { invoke } from '@tauri-apps/api/core';

/**
 * 导出的前端封装。
 *
 * `outputZip` 是最终压缩包的完整路径，叫什么由用户在保存框里定，
 * 后端不再自己拼文件名。
 */
const api = {
  exportYolo: (projectId: string, outputZip: string, trainRatio: number) =>
    invoke<string>('export_yolo', { projectId, outputZip, trainRatio }),
  exportCoco: (projectId: string, outputZip: string) =>
    invoke<string>('export_coco', { projectId, outputZip }),
  exportVoc: (projectId: string, outputZip: string) =>
    invoke<string>('export_voc', { projectId, outputZip }),
  exportCsv: (projectId: string, outputZip: string) =>
    invoke<string>('export_csv', { projectId, outputZip }),
  exportJson: (projectId: string, outputZip: string) =>
    invoke<string>('export_json', { projectId, outputZip }),
  /**
   * 导出标注包。`output` 不给就落在项目的 exports/ 下。
   *
   * agent 拿不到可靠的默认路径，包名和落点由 Rust 侧从项目目录推出来；
   * 要指定位置就给绝对路径，已存在的文件一律不覆盖。
   */
  exportProject: (
    projectId: string,
    format: string,
    name: string,
    trainRatio: number,
    output?: string,
  ) => invoke<string>('export_project', { projectId, format, name, trainRatio, output }),
};

export default api;

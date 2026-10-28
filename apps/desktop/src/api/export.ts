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
};

export default api;

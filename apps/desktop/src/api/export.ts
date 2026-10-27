import { invoke } from '@tauri-apps/api/core';

const api = {
  exportYolo: (projectId: string, outputPath: string, trainRatio: number) =>
    invoke<string>('export_yolo', { projectId, outputPath, trainRatio }),
  exportCoco: (projectId: string, outputPath: string) =>
    invoke<string>('export_coco', { projectId, outputPath }),
  exportVoc: (projectId: string, outputPath: string) =>
    invoke<string>('export_voc', { projectId, outputPath }),
  exportCsv: (projectId: string, outputPath: string) =>
    invoke<string>('export_csv', { projectId, outputPath }),
  exportJson: (projectId: string, outputPath: string) =>
    invoke<string>('export_json', { projectId, outputPath }),
};

export default api;

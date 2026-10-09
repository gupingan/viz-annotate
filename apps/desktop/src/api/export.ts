import { invoke } from '@tauri-apps/api/core';

const api = {
  exportYolo: (projectName: string, outputPath: string, trainRatio: number) =>
    invoke<string>('export_yolo', { projectName, outputPath, trainRatio }),
  exportCoco: (projectName: string, outputPath: string) =>
    invoke<string>('export_coco', { projectName, outputPath }),
  exportVoc: (projectName: string, outputPath: string) =>
    invoke<string>('export_voc', { projectName, outputPath }),
  exportCsv: (projectName: string, outputPath: string) =>
    invoke<string>('export_csv', { projectName, outputPath }),
  exportJson: (projectName: string, outputPath: string) =>
    invoke<string>('export_json', { projectName, outputPath }),
};

export default api;

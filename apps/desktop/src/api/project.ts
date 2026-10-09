import { invoke } from '@tauri-apps/api/core';
import type { ProjectConfig, AnnotationRecord, LabelMutationResult } from '@viz-annotate/types';

const api = {
  listProjects: () => invoke<ProjectConfig[]>('list_projects'),
  createProject: (config: ProjectConfig) => invoke('create_project', { config }),
  deleteProject: (name: string) => invoke('delete_project', { name }),
  getProjectConfig: (name: string) => invoke<ProjectConfig>('get_project_config', { name }),
  saveProjectConfig: (name: string, config: ProjectConfig) =>
    invoke('save_project_config', { name, config }),
  getProjectRecords: (name: string) => invoke<AnnotationRecord[]>('get_project_records', { name }),
  /** 保存单张图片的标注记录（按图片文件名分文件存储） */
  saveCurrentRecord: (projectName: string, record: AnnotationRecord) =>
    invoke('save_current_record', { projectName, record }),
  renameLabel: (projectName: string, labelId: string, newName: string, newColor: string) =>
    invoke<ProjectConfig>('rename_label', {
      projectName,
      labelId,
      newName,
      newColor,
    }),
  deleteLabel: (projectName: string, labelId: string, deleteAnnotations: boolean) =>
    invoke<LabelMutationResult>('delete_label', {
      projectName,
      labelId,
      deleteAnnotations,
    }),
  touchProject: (name: string) => invoke('touch_project', { name }),
  renameProject: (oldName: string, newName: string) =>
    invoke('rename_project', { oldName, newName }),
};

export default api;

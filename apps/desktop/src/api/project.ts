import { invoke } from './invoke';
import type { ProjectConfig, AnnotationRecord, LabelMutationResult } from '@viz-annotate/types';

/**
 * 项目 CRUD 的前端封装。
 *
 * 第一个参数一律是项目 ID：名字只是显示标签，允许重名，不能拿来定位。
 */
const api = {
  listProjects: () => invoke<ProjectConfig[]>('list_projects'),
  createProject: (config: ProjectConfig) => invoke<ProjectConfig>('create_project', { config }),
  deleteProject: (projectId: string) => invoke('delete_project', { projectId }),
  getProjectConfig: (projectId: string) =>
    invoke<ProjectConfig>('get_project_config', { projectId }),
  /** 项目数据目录（cfg.json 与 records/ 所在的那一层），不是图片目录 */
  getProjectDataDir: (projectId: string) =>
    invoke<string>('get_project_data_dir', { projectId }),
  saveProjectConfig: (projectId: string, config: ProjectConfig) =>
    invoke('save_project_config', { projectId, config }),
  getProjectRecords: (projectId: string) =>
    invoke<AnnotationRecord[]>('get_project_records', { projectId }),
  /** 保存单张图片的标注记录（按图片文件名分文件存储） */
  saveCurrentRecord: (projectId: string, record: AnnotationRecord) =>
    invoke('save_current_record', { projectId, record }),
  /** 删掉一张图的标注记录，同步台账会留墓碑，拉取不复活 */
  deleteProjectRecord: (projectId: string, imageFilename: string) =>
    invoke('delete_project_record', { projectId, imageFilename }),
  renameLabel: (projectId: string, labelId: string, newName: string, newColor: string) =>
    invoke<ProjectConfig>('rename_label', {
      projectId,
      labelId,
      newName,
      newColor,
    }),
  deleteLabel: (projectId: string, labelId: string, deleteAnnotations: boolean) =>
    invoke<LabelMutationResult>('delete_label', {
      projectId,
      labelId,
      deleteAnnotations,
    }),
  touchProject: (projectId: string) => invoke('touch_project', { projectId }),
};

export default api;

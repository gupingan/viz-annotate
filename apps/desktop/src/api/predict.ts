import { invoke } from '@tauri-apps/api/core';
import type { PredictConfig, PredictResult } from '@viz-annotate/types';

const api = {
  loadPredictModel: (projectDir: string, modelPath?: string) =>
    invoke<string>('load_predict_model', { projectDir, modelPath }),
  unloadPredictModel: () => invoke<void>('unload_predict_model'),
  loadPredictConfig: (projectName: string) =>
    invoke<PredictConfig>('load_predict_config', { projectName }),
  savePredictConfig: (projectName: string, config: PredictConfig) =>
    invoke<void>('save_predict_config', { projectName, config }),
  runPredictWithConfig: (
    imagePath: string,
    projectDir: string,
    config: PredictConfig,
    taskType?: string,
    prompt?: string,
  ) =>
    invoke<PredictResult[]>('run_predict_with_config', {
      imagePath,
      projectDir,
      config,
      taskType,
      prompt,
    }),
  loadClassNamesFromModel: (modelPath: string) =>
    invoke<Record<string, string>>('load_class_names_from_model', {
      modelPath,
    }),
  getDefaultPython: () => invoke<string>('get_default_python'),
  ultralyticsListProjects: (apiKey: string) =>
    invoke<{ id: string; name: string; slug: string; description: string }[]>(
      'ultralytics_list_projects',
      { apiKey },
    ),
  ultralyticsListModels: (apiKey: string, projectId: string) =>
    invoke<{ id: string; name: string; task: string; status: string }[]>(
      'ultralytics_list_models',
      { apiKey, projectId },
    ),
  ultralyticsListCompletedModels: (apiKey: string) =>
    invoke<{ id: string; name: string; task: string; status: string }[]>(
      'ultralytics_list_completed_models',
      { apiKey },
    ),
};

export default api;

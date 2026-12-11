import { invoke } from './invoke';
import type { EnvReport, LoadReport, ModelPack } from '@viz-annotate/types';

/** 模型包登记：机器级配置，不随项目走 */
const api = {
  listModelPacks: () => invoke<ModelPack[]>('list_model_packs'),
  /** 新增，`id` 由后端生成 */
  addModelPack: (name: string, modelPath: string, pythonPath: string) =>
    invoke<ModelPack>('add_model_pack', { name, modelPath, pythonPath }),
  updateModelPack: (pack: ModelPack) => invoke<void>('update_model_pack', { pack }),
  removeModelPack: (packId: string) => invoke<void>('remove_model_pack', { packId }),
  /** 环境检查。传还没落盘的草稿也行 */
  checkModelPack: (pack: ModelPack) => invoke<EnvReport>('check_model_pack', { pack }),
  loadModelPack: (packId: string) => invoke<LoadReport>('load_model_pack', { packId }),
  unloadModelPack: (packId: string) => invoke<void>('unload_model_pack', { packId }),
};

export default api;

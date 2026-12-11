/**
 * 模型包：一个「权重文件 + 跑它的 Python 解释器」的机器级登记。
 *
 * 登记本机不随项目走，项目配置只引用 `id`。权重体积以 GB 计，
 * 不进安装包也不上云，换台机器各自登记各自的路径。
 */
export interface ModelPack {
  /** 稳定标识，项目配置引用的就是它 */
  id: string;
  /** 列表里显示的名字 */
  name: string;
  /** 模型种类，目前只有 `sam3` */
  kind: string;
  /** 权重文件绝对路径 */
  modelPath: string;
  /** Python 解释器绝对路径，这个环境要装得下 torch 与 sam3 */
  pythonPath: string;
}

/** 环境检查结果。不载模型，只回答「这台机器跑得起来吗」 */
export interface EnvReport {
  python: string;
  /** 未装 torch 时为 null */
  torch: string | null;
  cuda: boolean;
  /** 本机可用的 CUDA 设备名 */
  devices: string[];
  /** 未装 sam3 时为 null */
  sam3: string | null;
  modelExists: boolean;
  /** 权重文件字节数，用来认出「下了一半」的文件 */
  modelBytes: number;
  /** 导入失败的原始原因。缺没缺看上面那几个字段 */
  problems: string[];
}

/** 载入结果 */
export interface LoadReport {
  loaded: boolean;
  /** 本次载入耗时（秒）。复用已载入的模型时接近 0 */
  seconds: number;
  /** 实际落在哪个设备上 */
  device: string;
  /** true = 模型本来就载着，没有重新读盘 */
  reused: boolean;
}

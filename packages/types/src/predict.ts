/** 推理结果（所有 backend 统一输出格式） */
export interface PredictResult {
  /**
   * 检测到的类别名。
   *
   * 用户脚本经 `viz_sdk.submit()` 发上来时写的仍是 `label_name`（SDK 对外契约，
   * 由 Rust 侧的 serde alias 接住），到前端这里已经是 camelCase。
   */
  labelName: string;
  confidence: number;
  /** 边界框 `[x1, y1, x2, y2]`（像素坐标），所有 backend 均会填充 */
  bbox: [number, number, number, number];
  /** 分割多边形顶点坐标（像素坐标），仅 segment 任务的 polygon-capable backend 填充 */
  polygon?: [number, number][];
  /** 旋转边界框 `[cx, cy, w, h, angle]`（像素坐标 + 弧度），预留 OBB 任务 */
  obb?: number[];
  /** 关键点坐标 `[[x, y, conf], ...]`（像素坐标 + 该点置信度 0~1），预留 Pose 任务 */
  keypoints?: [number, number, number][];
}

/**
 * 落标注前的过筛策略。
 *
 * - `all`：模型给什么落什么，没有的标签照旧自动建
 * - `existing`：只留已经落在项目标签集里的，其余丢弃
 * - `mapped`：只留配置里写死过目标标签的，其余丢弃
 */
export type PredictResultFilter = 'all' | 'existing' | 'mapped';

/** 各推理接口共用的参数 */
export interface PredictCommon {
  /** 置信度阈值 */
  confThreshold: number;
  /** NMS IoU 阈值 */
  iouThreshold: number;
  /** 分割多边形简化精度 0.01~1.0（仅 segment 任务生效） */
  segSimplify: number;
  /** 模型类别名（class_id → class_name），从模型元数据加载后持久化 */
  classNames: Record<string, string>;
  /** 模型类别名 → 项目标签名映射 */
  labelMapping: Record<string, string>;
  /** 落标注前的过筛策略 */
  resultFilter: PredictResultFilter;
}

/** 本地 ONNX 推理参数 */
export interface YoloOnnxConfig {
  /** 模型文件路径（.onnx） */
  modelPath: string;
  /** 模型输入尺寸 */
  inputSize: number;
}

/** Ultralytics Cloud REST API 参数 */
export interface UltralyticsApiConfig {
  /** platform=平台 REST API，dedicated=自部署专用端点 */
  mode: 'platform' | 'dedicated';
  /** API Key（ul_ 开头） */
  apiKey: string;
  /** 模型标识 owner/project/model（自部署模式下是完整 URL） */
  modelId: string;
  /** 自部署专用端点 URL（dedicated 模式使用） */
  endpointUrl: string;
}

/** 用户自定义 Python 脚本参数 */
export interface PythonScriptConfig {
  /** Python 可执行文件路径（venv 或系统 python） */
  pythonExecutable: string;
  /** 脚本来源模式：true=内联编辑，false=文件路径 */
  inline: boolean;
  /** 内联脚本代码（inline=true 时使用） */
  code: string;
  /** 脚本文件路径（inline=false 时使用） */
  scriptPath: string;
}

/** 一条概念提示。一次推理里每个概念各跑一遍，实例按这一行的标签落 */
export interface SegmentPrompt {
  /** 概念提示，短名词短语，如 `person` / `红细胞` */
  text: string;
  /** 这条概念的实例落成的标签名。空着就用概念提示当标签名 */
  label: string;
}

/**
 * 本地分割模型（SAM 系）参数。
 *
 * 只记「用哪个模型包」：权重与解释器登记在模型包里，这里引用包的 `id`。
 */
export interface SegmentConfig {
  /** 模型包 id */
  packId: string;
  /** 概念提示，一条一个概念短语 */
  prompts: SegmentPrompt[];
}

/** 分割的点提示。`positive` 为假是「不要这块」的负点 */
export interface PointPrompt {
  x: number;
  y: number;
  positive: boolean;
}

/** 一个分割候选。多边形已经过轮廓追踪与简化，坐标是原图像素 */
export interface SegmentHit {
  score: number;
  polygon: [number, number][];
  /** 边界框 `[x1, y1, x2, y2]` */
  bbox: [number, number, number, number];
}

/**
 * 一次概念分割的完整回答。
 *
 * 一条提示只认一个概念短语。`total` 是实例总数，`hits` 是带多边形的那些，
 * 要多边形时两者等长；只要个数时 `hits` 为空而 `total` 照旧。
 */
export interface SegmentResult {
  total: number;
  hits: SegmentHit[];
}

/**
 * 辅助标注配置（持久化到 predict.json）。
 *
 * 顶层只留「用哪个接口」，参数按接口分组。
 */
export interface PredictConfig {
  /** 配置文件 schema 版本。0 = 版本化之前的老文件；由 Rust 侧维护，前端只读不写 */
  version?: number;
  /** 推理接口类型 */
  backend: 'yolo-onnx' | 'ultralytics-api' | 'python-script' | 'segment';
  /** 各接口共用的阈值与类别表 */
  common: PredictCommon;
  /** 本地 ONNX 参数 */
  yoloOnnx: YoloOnnxConfig;
  /** Ultralytics Cloud 参数 */
  ultralyticsApi: UltralyticsApiConfig;
  /** 自定义 Python 脚本参数 */
  pythonScript: PythonScriptConfig;
  /** 本地分割模型参数 */
  segment: SegmentConfig;
}

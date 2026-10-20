import type { Annotation, AnnotationRecord, KeypointInstance, LabelDef } from '@viz-annotate/types';

/**
 * 调试用的数据生成器。纯函数，不读写 store 与磁盘。
 *
 * 数据分两种，由 id 前缀区分：
 *
 * - 临时数据：id 带 {@link DEBUG_ID_PREFIX}，宿主据此标记，落盘前剔除。
 * - 可落盘数据：{@link makeDebugRecords} 生成的记录，id 不带该前缀。
 */

/** 临时数据的 id 前缀 */
export const DEBUG_ID_PREFIX = '__dbg-';

/** 这条 id 是否为调试注入的临时数据 */
export function isDebugId(id: string): boolean {
  return id.startsWith(DEBUG_ID_PREFIX);
}

/** 可落盘记录的虚拟图片名前缀 */
export const DEBUG_IMAGE_PREFIX = 'debug-img-';

/** 可复现的伪随机数（mulberry32），同 seed 产出同一批数据 */
function makeRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 能造出来的标注类型 */
export const DEBUG_ANNOTATION_TYPES = [
  'rectangle',
  'polygon',
  'obb',
  'point',
  'line',
  'circle',
  'ellipse',
  'pose',
] as const satisfies readonly Annotation['annotation_type'][];

export interface DebugAnnotationOptions {
  /** 生成条数 */
  count: number;
  /** 限定类型，缺省八种轮转 */
  types?: readonly Annotation['annotation_type'][];
  /** 使用的标签，缺省自造一个 */
  labels?: readonly LabelDef[];
  /** 随机种子，同 seed 产出同一批 */
  seed?: number;
  /** 想象中的画布尺寸，坐标落在其中 */
  width?: number;
  height?: number;
  /**
   * 标注 id 前缀，默认 {@link DEBUG_ID_PREFIX}。
   *
   * 落盘用时传入不含 `__dbg-` 且记录内唯一的前缀，避免不同记录的 id 冲突。
   */
  idPrefix?: string;
}

/** 生成一批标注，不写 store 与磁盘。 */
export function makeDebugAnnotations(options: DebugAnnotationOptions): Annotation[] {
  const {
    count,
    types = DEBUG_ANNOTATION_TYPES,
    labels = [{ id: `${DEBUG_ID_PREFIX}label`, name: 'debug', color: '#89b4fa' }],
    seed = 1,
    width = 1920,
    height = 1080,
    idPrefix = DEBUG_ID_PREFIX,
  } = options;
  if (types.length === 0) return [];

  const rand = makeRandom(seed);
  const out: Annotation[] = [];
  for (let i = 0; i < count; i++) {
    const id = `${idPrefix}ann-${i}`;
    const label = labels[Math.floor(rand() * labels.length)]!;
    const x = rand() * (width - 120);
    const y = rand() * (height - 120);
    const w = 30 + rand() * 120;
    const h = 30 + rand() * 120;
    const ann: Annotation = {
      id,
      label_id: label.id,
      locked: rand() < 0.15,
      hidden: rand() < 0.1,
      from_predict: rand() < 0.2,
      ...shape(types[i % types.length]!, rand, x, y, w, h),
    };
    out.push(ann);
  }
  return out;
}

/** 每种类型各给一份几何，覆盖列表渲染的各个分支 */
function shape(
  type: Annotation['annotation_type'],
  rand: () => number,
  x: number,
  y: number,
  w: number,
  h: number,
): Pick<Annotation, 'annotation_type' | 'points' | 'keypoints'> {
  const pt = (px: number, py: number) => ({ x: px, y: py });
  switch (type) {
    case 'rectangle':
      return { annotation_type: type, points: [pt(x, y), pt(x + w, y + h)] };
    case 'polygon':
      return {
        annotation_type: type,
        points: [pt(x, y), pt(x + w, y + h / 2), pt(x + w / 2, y + h)],
      };
    // 工具变体与 obb 共用四角点几何，两个点建不出 OBB
    case 'obb':
    case 'fixed_obb':
    case 'line_obb':
      return {
        annotation_type: type,
        points: [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)],
      };
    case 'point':
      return { annotation_type: type, points: [pt(x + w / 2, y + h / 2)] };
    case 'line':
      return { annotation_type: type, points: [pt(x, y), pt(x + w, y + h)] };
    case 'circle':
      return {
        annotation_type: type,
        points: [pt(x + w / 2, y + h / 2), pt(x + w, y + h / 2)],
      };
    case 'ellipse':
      return {
        annotation_type: type,
        points: [pt(x + w / 2, y + h / 2), pt(x + w, y + h / 2), pt(x + w / 2, y + h)],
      };
    default: {
      // pose：bbox 两点 + 稀疏关键点（含空槽位）
      const keypoints: (KeypointInstance | null)[] = [];
      for (let k = 0; k < 5; k++) {
        keypoints.push(
          rand() < 0.25 ? null : { x: x + (k + 1) * (w / 6), y: y + h / 2, visibility: 2 },
        );
      }
      return {
        annotation_type: 'pose',
        points: [pt(x, y), pt(x + w, y + h)],
        keypoints,
      };
    }
  }
}

/**
 * 生成一批虚拟图片文件名。
 *
 * 不是真实文件，缩略图为空、打开会失败，只用于列表类的规模测试。
 */
export function makeDebugImages(count: number, from = 0): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${DEBUG_ID_PREFIX}${String(from + i).padStart(4, '0')}.jpg`);
  }
  return out;
}

export interface DebugRecordOptions {
  /** 生成多少条记录 */
  count: number;
  /** 每条记录里的标注数，默认 10 */
  annotationsPerRecord?: number;
  /** 图片编号起点 */
  from?: number;
  /** 使用的标签，缺省自造一个 */
  labels?: readonly LabelDef[];
  /** 随机种子，同 seed 产出同一批 */
  seed?: number;
  /** 想象中的图片尺寸 */
  width?: number;
  height?: number;
  /** 限定标注类型 */
  types?: readonly Annotation['annotation_type'][];
}

/**
 * 生成 n 条可落盘的记录。
 *
 * 与 {@link makeDebugAnnotations} 的区别在于标注 id 不带 `__dbg-`，
 * 因此不会在写盘前被剔除。图片名为虚拟名（{@link DEBUG_IMAGE_PREFIX} 开头），
 * 仅作记录的键，本地没有对应文件。
 */
export function makeDebugRecords(options: DebugRecordOptions): AnnotationRecord[] {
  const {
    count,
    annotationsPerRecord = 10,
    from = 0,
    labels = [{ id: 'debug-label', name: 'debug', color: '#89b4fa' }],
    seed = 1,
    width = 1920,
    height = 1080,
    types,
  } = options;

  const out: AnnotationRecord[] = [];
  for (let i = 0; i < count; i++) {
    const n = from + i;
    const image_filename = `${DEBUG_IMAGE_PREFIX}${String(n).padStart(4, '0')}.jpg`;
    out.push({
      image_filename,
      image_width: width,
      image_height: height,
      annotations: makeDebugAnnotations({
        count: annotationsPerRecord,
        types,
        labels,
        // 每条记录换种子，内容各不相同
        seed: (seed + n) >>> 0,
        width,
        height,
        // id 挂上图片名以保证项目内唯一，且不能带 __dbg-
        idPrefix: `${image_filename}#`,
      }),
    });
  }
  return out;
}

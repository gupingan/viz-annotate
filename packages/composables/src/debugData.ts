import type { Annotation, KeypointInstance, LabelDef } from '@viz-annotate/types';

/**
 * debugData.ts — 调试用的临时数据生成器。
 *
 * 纯函数，不碰 store、不碰磁盘：调用方拿到一批 `Annotation` 之后自己决定放哪。
 * 用途是复测时**快速造出规模**（几百上千条标注、几百张图的列表），
 * 而不是去手工标几十张图。
 *
 * 生成的数据都带 {@link DEBUG_ID_PREFIX}，宿主据此把它们标记成「临时」——
 * 落盘前一律剔除，所以再怎么折腾也污染不了真实项目文件。
 */

/** 调试数据的 id 前缀。识别、清除、落盘过滤都靠它 */
export const DEBUG_ID_PREFIX = '__dbg-';

/** 这条 id 是不是调试注入的临时数据 */
export function isDebugId(id: string): boolean {
  return id.startsWith(DEBUG_ID_PREFIX);
}

/**
 * 可复现的伪随机数（mulberry32）。
 * 同一个 seed 产出同一批数据，复现问题时不用来回对数。
 */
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
  /** 生成多少条 */
  count: number;
  /** 只造这些类型；不给就八种轮着来 */
  types?: readonly Annotation['annotation_type'][];
  /** 用哪些标签；不给就自造一个 */
  labels?: readonly LabelDef[];
  /** 随机种子，同种子产出同一批 */
  seed?: number;
  /** 想象中的画布尺寸，坐标都落在这里面 */
  width?: number;
  height?: number;
}

/** 生成一批临时标注。**不入 store、不落盘**，由调用方安置 */
export function makeDebugAnnotations(options: DebugAnnotationOptions): Annotation[] {
  const {
    count,
    types = DEBUG_ANNOTATION_TYPES,
    labels = [{ id: `${DEBUG_ID_PREFIX}label`, name: 'debug', color: '#89b4fa' }],
    seed = 1,
    width = 1920,
    height = 1080,
  } = options;
  if (types.length === 0) return [];

  const rand = makeRandom(seed);
  const out: Annotation[] = [];
  for (let i = 0; i < count; i++) {
    const id = `${DEBUG_ID_PREFIX}ann-${i}`;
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

/** 每种类型各给一份几何，好让列表渲染的分支都跑一遍 */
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
    // 工具变体与 obb 共用四角点几何：给两个点的话 annotationToShape 建不出 OBB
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
      // pose：bbox 两点 + 稀疏关键点（留洞，正好覆盖空槽位的渲染分支）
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
 * 生成一批临时图片文件名。
 *
 * **不是真的文件**：缩略图会是空的、点开会加载失败。它是给「图片列表滚动」
 * 这类**纯前端表现**造规模用的，别用它测加载。
 */
export function makeDebugImages(count: number, from = 0): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${DEBUG_ID_PREFIX}${String(from + i).padStart(4, '0')}.jpg`);
  }
  return out;
}

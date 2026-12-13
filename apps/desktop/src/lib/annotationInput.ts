import type { Annotation, Point } from '@viz-annotate/types';
import { arg, type ArgKey } from '@/lib/agentCopy';

/**
 * 一次工具调用动过的那张图，前后各是什么样。
 *
 * 撤销栈照它登记反操作，画布照它刷新：整份替换是最省事也最不会漏的差量表达，
 * 逐字段的增删改在跨图时要按图分组，反而容易记漏。
 */
export interface ToolChange {
  filename: string;
  before: Annotation[];
  after: Annotation[];
}

/**
 * 把一轮的改动按图合并成一步。
 *
 * 一轮里同一张图可能被好几件工具碰过。回滚点要的是「发言之前」到「发言之后」，
 * 撤销要的是一步，两者都按图合并：before 取最早那次，after 取最晚那次。
 */
export function mergeChanges(changes: ToolChange[]): ToolChange[] {
  const byFile = new Map<string, ToolChange>();
  for (const change of changes) {
    const prev = byFile.get(change.filename);
    byFile.set(change.filename, {
      filename: change.filename,
      before: prev?.before ?? change.before,
      after: change.after,
    });
  }
  return [...byFile.values()];
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(arg('wantObject', { what }));
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(arg('wantArray', { what }));
  return value;
}

/** 点必须是 `{"x":..,"y":..}`。回错时要一并说出正确写法，`[x,y]` 是最常见的猜法 */
function asXY(value: unknown, what: string): Record<string, unknown> {
  if (Array.isArray(value)) {
    throw new Error(arg('wantPointObject', { what }));
  }
  return asObject(value, what);
}

/**
 * 一个坐标。
 *
 * 只认数字与数字串：`Number(null)` 是 0、`Number([])` 是 0、`Number('')` 是 0，
 * 直接套 Number 会把空值当成原点悄悄写进去，那正是要堵的那类脏数据。
 */
export function asCoord(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

/**
 * 控制点列表。
 *
 * add 与 patch 共用一份校验：patch 曾经原样落盘 `set.points`，模型给个
 * 非数字坐标就一路躺到导出才炸。
 */
export function parsePoints(value: unknown, what: string): Point[] {
  return asArray(value, what).map(raw => {
    const pt = asXY(raw, `${what}[]`);
    const x = asCoord(pt.x);
    const y = asCoord(pt.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(arg('pointNeedsXY', { what }));
    }
    return { x, y };
  });
}

/**
 * pose 的关键点按下标对齐，中间的洞是 `null`。
 *
 * 只存「已放的前 N 个」的话，未放置只能表示成尾巴，
 * 把未放置的定义调到前面就会让别人的坐标整体前移顶到它的槽上。
 */
export function parseKeypoints(value: unknown): Annotation['keypoints'] {
  if (!Array.isArray(value)) return undefined;
  return value.map(entry => {
    if (entry === null || entry === undefined) return null;
    const point = asXY(entry, 'keypoints[]');
    const x = asCoord(point.x);
    const y = asCoord(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(arg('keypointNeedsXY'));
    }
    return { x, y, visibility: visibilityOf(point.visibility) };
  });
}

/**
 * 每种标注类型的控制点个数，同时也是工具 schema 允许的类型表。
 *
 * `pose` 的框和 `rectangle` 一样是对角两点，关键点只是零件：少了这两点就只有一堆点、
 * 没有 bbox，导出与「先画框再放点」的手工流程都对不上。add 与 patch 都照这张表判。
 * `box` 那两类还要两点围得出面积，围不出就没有那条标注。
 */
const POINT_RULES: Record<string, { min: number; max: number; copyKey: ArgKey; box?: boolean }> = {
  rectangle: { min: 2, max: 2, copyKey: 'rule.diagonal', box: true },
  pose: { min: 2, max: 2, copyKey: 'rule.diagonal', box: true },
  point: { min: 1, max: 1, copyKey: 'rule.one' },
  line: { min: 2, max: 2, copyKey: 'rule.twoEnds' },
  obb: { min: 4, max: 4, copyKey: 'rule.fourCorners' },
  polygon: { min: 3, max: Number.POSITIVE_INFINITY, copyKey: 'rule.threePlus' },
};

/** 工具能建的那几种类型，报错时点名用 */
export const TOOL_ANNOTATION_TYPES = Object.keys(POINT_RULES);

/**
 * 类型与控制点是否配得上，不配就抛。
 *
 * 表外的类型（circle、fixed_obb 这些工具建不出来的）不判，免得把已有标注的正常
 * 改动挡在门外。
 */
export function assertPointsMatch(type: string, points: Point[]): void {
  const rule = POINT_RULES[type];
  if (!rule) return;
  if (points.length < rule.min || points.length > rule.max) {
    throw new Error(
      arg('pointCountWrong', {
        type,
        rule: arg(rule.copyKey),
        count: points.length,
        types: TOOL_ANNOTATION_TYPES.join('/'),
      }),
    );
  }
  if (rule.box) {
    const [a, b] = [points[0]!, points[1]!];
    if (a.x === b.x || a.y === b.y) {
      throw new Error(
        arg('zeroArea', { type, ax: a.x, ay: a.y, bx: b.x, by: b.y }),
      );
    }
  }
}

/**
 * 任务类型 → 落得成的标注类型。
 *
 * 与工作区的 `TASK_TOOLS` 同一口径：画布按任务只给得出那几样工具，
 * 模型写进一个画不出来的类型，那条标注就成了既看不见又改不动的孤儿。
 * 表外任务不设限，那是自由标注项目。
 */
export const TASK_ANNOTATION_TYPES: Record<string, readonly string[]> = {
  detect: ['rectangle'],
  segment: ['polygon'],
  pose: ['pose'],
  obb: ['obb'],
};

/**
 * 标注类型要对得上项目任务，也必须是 schema 列出的那几种。
 *
 * 表外类型（circle、fixed_obb 这些）一律拒：`assertPointsMatch` 为了放行已有
 * 标注的正常改动不判它们，新建就不该开这个口子。
 */
export function assertTypeFitsTask(task: string, type: string): void {
  if (!TOOL_ANNOTATION_TYPES.includes(type)) {
    throw new Error(arg('typeUnknown', { type, types: TOOL_ANNOTATION_TYPES.join('/') }));
  }
  const allowed = TASK_ANNOTATION_TYPES[task];
  if (allowed && !allowed.includes(type)) {
    throw new Error(arg('typeNotForTask', { type, task, types: allowed.join('/') }));
  }
}

/** 关键点只属于 pose。别的类型带 keypoints 就是把零件装错了地方 */
export function assertKeypointsOnlyPose(type: string): void {
  if (type !== 'pose') throw new Error(arg('keypointsWrongType', { type }));
}

/**
 * keypoints 不能比标签的定义多。
 *
 * `keypoints[i]` 对齐 `keypointDefs[i]`，多出来的槽位界面上画不出来（按定义数迭代），
 * 导出 COCO 的扁平数组会比 `num_keypoints` 长，下次改定义时还会被 remapKeypoints 丢掉。
 * 少给没关系：尾部缺省等同未放置。
 */
export function assertKeypointsFitDefs(
  keypoints: Annotation['keypoints'],
  defCount: number,
  label: string,
): void {
  const count = keypoints?.length ?? 0;
  if (count > defCount) {
    throw new Error(arg('keypointsOverDefs', { count, defs: defCount, label }));
  }
}

/** 0=不可见 1=遮挡 2=可见。模型给的越界值夹进这个范围 */
export function visibilityOf(value: unknown): 0 | 1 | 2 {
  const n = asCoord(value ?? 2);
  const v = Number.isFinite(n) ? Math.min(2, Math.max(0, Math.trunc(n))) : 2;
  return v === 0 ? 0 : v === 1 ? 1 : 2;
}

/**
 * 工具 schema 的 snake 键 ↔ `Annotation` 的驼峰字段。
 *
 * read 的出参、patch 的入参、expect 的比对全过这张表。两头各说一套键名的话，
 * 模型照着 read 返回的 `labelId` 写回 `set`，就会被当成「什么都没改」。
 */
export const WIRE_TO_FIELD = {
  id: 'id',
  annotation_type: 'annotationType',
  label_id: 'labelId',
  points: 'points',
  keypoints: 'keypoints',
  locked: 'locked',
  hidden: 'hidden',
  from_predict: 'fromPredict',
  group_id: 'groupId',
} as const satisfies Record<string, keyof Annotation>;

/** `annotation_patch` 的 `set` 里允许出现的键。id 是身份，from_predict 是来源，都不给人改 */
export const PATCHABLE_FIELDS = [
  'annotation_type',
  'label_id',
  'points',
  'keypoints',
  'locked',
  'hidden',
  'group_id',
] as const;

const FIELD_TO_WIRE: Record<string, string> = Object.fromEntries(
  Object.entries(WIRE_TO_FIELD).map(([wire, field]) => [field, wire]),
);

/** 换成工具出参的键名。表外的键原样保留，不做白名单过滤 */
export function annotationToWire(ann: Annotation): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(ann)) out[FIELD_TO_WIRE[key] ?? key] = value;
  return out;
}

/** 工具键名换回 `Annotation` 的字段名，认不出就原样返回 */
function fieldOf(key: string): string {
  return WIRE_TO_FIELD[key as keyof typeof WIRE_TO_FIELD] ?? key;
}

/**
 * expect 里第一条对不上的字段名，全对上才是 null。
 *
 * 点名到字段才修得快：只说「对不上」，模型会把整份重读一遍再猜是哪条变了。
 */
export function firstMismatch(
  current: Annotation,
  expect: Record<string, unknown>,
): string | null {
  const now = current as unknown as Record<string, unknown>;
  for (const [key, want] of Object.entries(expect)) {
    if (!valueMatches(now[fieldOf(key)], want)) return key;
  }
  return null;
}

/**
 * expect 里出现的字段都要与当前值相等，少一条都不放行。
 *
 * 数字按容差比：坐标要穿一次模型的文本输出，小数点后十几位原样回来几乎不可能，
 * 逐位卡死等于逼它只敢比对 label_id，读后再写就退化成摆设。半像素以内不算改动。
 * 真人动一下框至少是一个像素。
 */
export function matches(current: Annotation, expect: Record<string, unknown>): boolean {
  return firstMismatch(current, expect) === null;
}

export function valueMatches(now: unknown, want: unknown): boolean {
  if (typeof now === 'number' && typeof want === 'number') {
    return Math.abs(now - want) <= 0.5;
  }
  if (Array.isArray(now) && Array.isArray(want)) {
    return now.length === want.length && now.every((v, i) => valueMatches(v, want[i]));
  }
  if (now && want && typeof now === 'object' && typeof want === 'object') {
    const a = now as Record<string, unknown>;
    const b = want as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k =>
      valueMatches(a[k], b[k]),
    );
  }
  // 双方都没有的字段按相等算：读出来的记录不一定带全所有字段
  return JSON.stringify(now ?? null) === JSON.stringify(want ?? null);
}

export { asObject, asArray };

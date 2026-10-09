import type { Annotation } from '@viz-annotate/types';

/**
 * diagnostics.ts — 业务应用的内存与性能采样
 *
 * 纯计算 + 纯格式化，**不碰业务状态**：宿主把已有的数据递进来，这里只负责数清楚、
 * 算明白、打好读。所以它能被单测覆盖，也不会因为诊断代码本身引入 bug。
 *
 * 为什么要「估算分项」而不只看 JS 堆：堆只有一个总数，回答不了「到底是标注记录占的、
 * 还是画布形状占的」。两边一起看 —— 堆是真值，估算给的是**占比**。
 *
 * 估算常数取的是 V8 的量级（普通对象 + 隐藏类、双精度数字槽、数组头 + 元素槽），
 * 够比大小，**不是精确的堆核算**；要精确值得用 DevTools 的 Memory 快照。
 */

// ── 估算常数（字节，量级值） ──

/** 一个普通 JS 对象：隐藏类 + 内联字段 */
const BYTES_OBJECT = 48;
/** 一个数字字段 */
const BYTES_NUMBER = 8;
/** 一个布尔/空槽位 */
const BYTES_SLOT = 8;
/** 数组头，元素槽位另算 */
const BYTES_ARRAY = 32;
/** 字符串头（内容按 1 字节/字符另算） */
const BYTES_STRING = 24;
/** 一个 { x, y } 顶点 */
const BYTES_POINT = BYTES_OBJECT + 2 * BYTES_NUMBER;
/** 一个 { x, y, visibility } 关键点 */
const BYTES_KEYPOINT = BYTES_OBJECT + 3 * BYTES_NUMBER;
/**
 * 一个引擎形状节点：对象本身 + attrs 表 + 两份变换矩阵缓存 + 样式字段。
 * 比裸标注记录重得多，这正是「场景图投影」比「记录本身」贵的原因。
 */
const BYTES_SHAPE = 320;
/** 一条撤销命令（不含它持有的形状 —— 那些算在形状里） */
const BYTES_COMMAND = 128;

function bytesOfString(value: string | undefined): number {
  return value === undefined ? 0 : BYTES_STRING + value.length;
}

/** 一块占用：对象个数 + 估算字节 */
export interface Footprint {
  /** 对象个数（标注条数 / 形状节点数 / 命令数…） */
  objects: number;
  /** 估算字节 */
  bytes: number;
}

/** 标注记录的占用，附带几个关心的细分项 */
export interface RecordsFootprint extends Footprint {
  /** 有记录的图片数 */
  images: number;
  /** 顶点总数 */
  points: number;
  /** 关键点槽位总数（含未放置的 null） */
  keypoints: number;
}

/** 撤销栈池的占用 */
export interface UndoFootprint extends Footprint {
  /** 有历史的文档数 */
  documents: number;
  /** 可撤销步数合计 */
  undoSteps: number;
  /** 可重做步数合计 */
  redoSteps: number;
}

/** 一次诊断采样 */
export interface DiagnosticsSnapshot {
  /** 采集时刻（ISO） */
  at: string;
  /** JS 堆占用；WebView2 / Chromium 才有，拿不到就是 null */
  jsHeapBytes: { used: number; total: number } | null;
  /** store 里的全部标注记录（整个项目一次性载入） */
  records: RecordsFootprint;
  /** 当前场景图里的形状 */
  scene: Footprint;
  /** 切走的图寄存的形状 */
  parked: Footprint & { images: number };
  /** 撤销栈池 */
  undo: UndoFootprint;
}

/** 估算一条标注的字节数 */
export function estimateAnnotationBytes(ann: Annotation): number {
  let bytes =
    BYTES_OBJECT +
    bytesOfString(ann.id) +
    bytesOfString(ann.annotation_type) +
    bytesOfString(ann.label_id) +
    BYTES_ARRAY +
    ann.points.length * BYTES_POINT;

  if (ann.keypoints) {
    bytes += BYTES_ARRAY;
    for (const kp of ann.keypoints) bytes += kp ? BYTES_KEYPOINT : BYTES_SLOT;
  }
  return bytes;
}

/**
 * 汇总一批标注的占用。
 * @param records 按图片分组的标注记录（store.records 的形状）
 */
export function estimateRecordsFootprint(
  records: ReadonlyArray<{ annotations: readonly Annotation[] }>,
): RecordsFootprint {
  const out: RecordsFootprint = { objects: 0, bytes: 0, images: 0, points: 0, keypoints: 0 };
  for (const record of records) {
    if (record.annotations.length > 0) out.images++;
    for (const ann of record.annotations) {
      out.objects++;
      out.bytes += estimateAnnotationBytes(ann);
      out.points += ann.points.length;
      out.keypoints += ann.keypoints?.length ?? 0;
    }
  }
  return out;
}

/** 估算一批形状节点（或撤销命令）的占用 */
export function estimateNodeFootprint(
  count: number,
  bytesPerNode: number = BYTES_SHAPE,
): Footprint {
  return { objects: count, bytes: count * bytesPerNode };
}

/** 撤销栈池的占用：每个文档一条 UndoRedoManager */
export function estimateUndoFootprint(
  perDocument: ReadonlyArray<{ undoDepth: number; redoDepth: number }>,
): UndoFootprint {
  const out: UndoFootprint = {
    objects: 0,
    bytes: 0,
    documents: perDocument.length,
    undoSteps: 0,
    redoSteps: 0,
  };
  for (const doc of perDocument) {
    out.undoSteps += doc.undoDepth;
    out.redoSteps += doc.redoDepth;
    out.objects += doc.undoDepth + doc.redoDepth;
  }
  out.bytes = out.objects * BYTES_COMMAND + out.documents * BYTES_OBJECT;
  return out;
}

/** 读 JS 堆占用（WebView2 / Chromium 有 `performance.memory`，其它内核返回 null） */
export function readJsHeap(): { used: number; total: number } | null {
  const mem = (performance as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } })
    .memory;
  return mem ? { used: mem.usedJSHeapSize, total: mem.totalJSHeapSize } : null;
}

// ── 路径计时 ──

/** 一条路径的计时汇总 */
export interface TimingStat {
  name: string;
  /** 跑了几次 */
  count: number;
  /** 累计毫秒 */
  totalMs: number;
  /** 单次最久毫秒 */
  maxMs: number;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** 路径计时的告警配置 */
export interface PathTimerOptions {
  /**
   * 单次超过这个毫秒数就告警一次。
   *
   * **不给就不告警**。库不该替应用决定往控制台写什么 —— 阈值多大才算「慢」
   * 是业务说了算的（见 workspace 里为什么画在 150ms）。
   */
  slowMs?: number;
  /** 怎么告警，默认 `console.warn` 一条 */
  onSlow?: (name: string, ms: number) => void;
}

/**
 * 关键路径计时。
 *
 * 只记「跑了多少次、共多久、最久多久」—— 够回答「哪条路径慢」。
 * 不做直方图/分位数：那要维护成本，却很少真被用到。
 *
 * 单次超过 {@link PathTimerOptions.slowMs} 会告警一次，慢路径不必盯着报表才看得见。
 * 阈值不给就完全静音，只记数。
 */
export class PathTimer {
  private readonly _stats = new Map<string, TimingStat>();
  private readonly _slowMs: number;
  private readonly _onSlow: (name: string, ms: number) => void;

  constructor(options: PathTimerOptions = {}) {
    this._slowMs = options.slowMs ?? Number.POSITIVE_INFINITY;
    this._onSlow =
      options.onSlow ??
      ((name, ms) => {
        console.warn(`[diagnostics] 慢路径 ${name}: ${ms.toFixed(1)}ms`);
      });
  }

  /** 计时并执行同步函数 */
  run<T>(name: string, fn: () => T): T {
    const t0 = now();
    try {
      return fn();
    } finally {
      this.record(name, now() - t0);
    }
  }

  /** 计时并执行异步函数 */
  async runAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const t0 = now();
    try {
      return await fn();
    } finally {
      this.record(name, now() - t0);
    }
  }

  /**
   * 记一次耗时。
   * @param name 路径名
   * @param ms 毫秒
   */
  record(name: string, ms: number): void {
    const stat = this._stats.get(name) ?? { name, count: 0, totalMs: 0, maxMs: 0 };
    stat.count++;
    stat.totalMs += ms;
    if (ms > stat.maxMs) stat.maxMs = ms;
    this._stats.set(name, stat);
    if (ms >= this._slowMs) this._onSlow(name, ms);
  }

  /** 取一份快照（累计值） */
  snapshot(): TimingStat[] {
    return [...this._stats.values()].map(s => ({ ...s }));
  }

  /** 清空累计 */
  clear(): void {
    this._stats.clear();
  }
}

// ── 报表 ──

/** 字节数 → 人读单位 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[i]}`;
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

/**
 * 把采样打成一张对齐的表。
 *
 * 首行给 JS 堆的真值，下面是分项估算 —— 先看总账，再看谁占的。
 */
export function formatDiagnostics(
  s: DiagnosticsSnapshot,
  timings: readonly TimingStat[] = [],
): string {
  const lines: string[] = [];
  const heap = s.jsHeapBytes
    ? `${formatBytes(s.jsHeapBytes.used)} / ${formatBytes(s.jsHeapBytes.total)}`
    : '不可用（非 Chromium 内核）';

  lines.push(`[diagnostics] ${s.at}`);
  lines.push(`  JS 堆        ${heap}`);
  lines.push('');
  lines.push(`  ${pad('分项', 18)}${pad('对象数', 10)}${pad('估算', 12)}占比`);

  const parts: Array<[string, Footprint]> = [
    [`标注记录 (${s.records.images} 图)`, { objects: s.records.objects, bytes: s.records.bytes }],
    [`当前场景图`, s.scene],
    [`寄存形状 (${s.parked.images} 图)`, s.parked],
    [`撤销栈 (${s.undo.documents} 文档)`, { objects: s.undo.objects, bytes: s.undo.bytes }],
  ];
  const total = parts.reduce((n, [, f]) => n + f.bytes, 0) || 1;
  for (const [label, f] of parts) {
    lines.push(
      `  ${pad(label, 18)}${pad(String(f.objects), 10)}${pad(formatBytes(f.bytes), 12)}${(
        (f.bytes / total) *
        100
      ).toFixed(1)}%`,
    );
  }
  lines.push(
    `  ${pad('顶点 / 关键点槽', 18)}${pad(`${s.records.points} / ${s.records.keypoints}`, 22)}`,
  );

  if (timings.length > 0) {
    lines.push('');
    lines.push(`  ${pad('路径', 22)}${pad('次数', 8)}${pad('累计', 12)}${pad('均值', 12)}最久`);
    for (const t of [...timings].sort((a, b) => b.totalMs - a.totalMs)) {
      lines.push(
        `  ${pad(t.name, 22)}${pad(String(t.count), 8)}${pad(
          `${t.totalMs.toFixed(1)}ms`,
          12,
        )}${pad(`${(t.totalMs / t.count).toFixed(1)}ms`, 12)}${t.maxMs.toFixed(1)}ms`,
      );
    }
  }
  return lines.join('\n');
}

import type { Annotation } from '@viz-annotate/types';
import {
  formatDiagnostics,
  type DiagnosticsSnapshot,
  type TimingStat,
} from '@viz-annotate/composables';

/**
 * 开发期调试控制台，挂在 `window.__viz` 上，`__viz.help()` 列出全部命令。
 *
 * 这一层只定义命令面，实现由宿主注入：采样要读 store 与场景图，造数据要写 store，
 * 这些都在 workspace 里。纯计算部分在 `@viz-annotate/composables`。
 *
 * 只在 `import.meta.env.DEV` 下安装。
 */

/** 注入标注的可选项 */
export interface SeedAnnotationsOptions {
  /** 限定类型，缺省八种轮转 */
  types?: readonly Annotation['annotation_type'][];
  /** 是否同时建画布形状，默认 true；只测列表时传 false */
  onCanvas?: boolean;
  /** 随机种子，同 seed 产出同一批 */
  seed?: number;
  /**
   * 写进 `records/`，默认 false。
   *
   * 默认生成临时数据（id 带 `__dbg-`），落盘前会被剔除。
   * 传 true 则不加临时标记并立刻写盘。
   */
  persist?: boolean;
}

/** 生成真记录文件的可选项 */
export interface SeedRecordsOptions {
  /** 每条记录里的标注数，默认 10 */
  annotationsPerRecord?: number;
  /** 图片编号起点 */
  from?: number;
  /** 随机种子 */
  seed?: number;
  /** 限定标注类型 */
  types?: readonly Annotation['annotation_type'][];
}

/** 宿主提供的干活函数（workspace 里实现） */
export interface DebugHost {
  /** 采一次样：内存分项 + JS 堆 */
  snapshot(): DiagnosticsSnapshot;
  /** 路径计时累计 */
  timings(): TimingStat[];
  /** 清空计时累计 */
  resetTimings(): void;
  /** 周期打印报表 */
  startAutoReport(ms: number): void;
  stopAutoReport(): void;
  /** 往当前图注入标注，返回实际条数 */
  seedAnnotations(count: number, options?: SeedAnnotationsOptions): Promise<number>;
  /** 往 records/ 写 n 个记录文件，返回写盘条数 */
  seedRecords(count: number, options?: SeedRecordsOptions): Promise<number>;
  /** 往列表注入虚拟图片名，返回实际条数 */
  seedImages(count: number): number;
  /** 当前有多少临时数据 */
  dataStats(): void;
  /** 清掉临时数据 */
  clearData(): void;
}

/** `window.__viz` 上可用的方法 */
export interface DebugConsoleApi {
  /** 打印命令说明 */
  help(): void;
  /** 内存分项与路径计时 */
  report(): void;
  /** 只看路径计时（表格） */
  timings(): void;
  /** 清空计时累计 */
  resetTimings(): void;
  /** 周期打印报表，默认 30 秒 */
  start(ms?: number): void;
  /** 停止周期打印 */
  stop(): void;
  /** 往当前图注入标注（默认 500 条） */
  seedAnnotations(count?: number, options?: SeedAnnotationsOptions): Promise<number>;
  /** 往 records/ 写一批记录文件（默认 200 条） */
  seedRecords(count?: number, options?: SeedRecordsOptions): Promise<number>;
  /** 注入虚拟图片名（默认 200 个） */
  seedImages(count?: number): number;
  /** 当前有多少临时数据 */
  dataStats(): void;
  /** 清掉临时数据 */
  clear(): void;
}

/** 命令说明的唯一出处 —— help() 直接读它，加命令时两边不会漂移 */
const COMMANDS: ReadonlyArray<{ usage: string; desc: string }> = [
  { usage: '__viz.help()', desc: '打印这份说明' },
  { usage: '__viz.report()', desc: '内存分项 + 路径计时，一整份' },
  { usage: '__viz.timings()', desc: '只看路径计时（表格）' },
  { usage: '__viz.resetTimings()', desc: '清空计时累计' },
  { usage: '__viz.start(ms?)', desc: '周期打印报表，默认 30000' },
  { usage: '__viz.stop()', desc: '停止周期打印' },
  {
    usage: '__viz.seedAnnotations(n?, opts?)',
    desc: '注入标注；opts.persist=true 真写盘，opts.types 限定类型，opts.seed 复现',
  },
  {
    usage: '__viz.seedRecords(n?, opts?)',
    desc: '往 records/ 写 n 个记录文件（图片名为虚拟名）',
  },
  { usage: '__viz.seedImages(n?)', desc: '注入虚拟图片名（不是真实文件）' },
  { usage: '__viz.dataStats()', desc: '当前有多少临时数据' },
  { usage: '__viz.clear()', desc: '清掉临时数据，seedRecords 写的文件需自行删除' },
];

/** 控制台对象挂在哪个全局名下 */
export const DEBUG_CONSOLE_KEY = '__viz';

/**
 * 把调试控制台装到 `window.__viz` 上。
 *
 * @param host 干活的实现
 * @returns 卸载函数（把 `window.__viz` 摘掉），组件卸载时调用
 */
export function installDebugConsole(host: DebugHost): () => void {
  const api: DebugConsoleApi = {
    help() {
      const width = Math.max(...COMMANDS.map(c => c.usage.length));
      const lines = [
        '[viz-debug] 开发期调试控制台（只在 dev 构建里存在）',
        ...COMMANDS.map(c => `  ${c.usage.padEnd(width)}  ${c.desc}`),
        '',
        '  临时数据带 __dbg- 前缀，落盘前剔除。',
        '  seedAnnotations({persist:true}) 与 seedRecords 写入真实文件，需自行清理。',
      ];
      console.log(lines.join('\n'));
    },
    report: () => console.log(formatReport(host.snapshot(), host.timings())),
    timings: () => console.table(host.timings()),
    resetTimings: () => host.resetTimings(),
    start: (ms = 30_000) => host.startAutoReport(ms),
    stop: () => host.stopAutoReport(),
    seedAnnotations: (count = 500, options) => host.seedAnnotations(count, options),
    seedRecords: (count = 200, options) => host.seedRecords(count, options),
    seedImages: (count = 200) => host.seedImages(count),
    dataStats: () => host.dataStats(),
    clear: () => host.clearData(),
  };

  (window as unknown as Record<string, unknown>)[DEBUG_CONSOLE_KEY] = api;
  api.help();
  return () => {
    delete (window as unknown as Record<string, unknown>)[DEBUG_CONSOLE_KEY];
  };
}

/** 报表格式化委托给 composables 的 diagnostics，这里只拼一层说明 */
function formatReport(snapshot: DiagnosticsSnapshot, timings: readonly TimingStat[]): string {
  return formatDiagnostics(snapshot, timings) + '\n\n  跑 __viz.help() 看全部命令';
}

import type { Annotation } from '@viz-annotate/types';
import {
  formatDiagnostics,
  type DiagnosticsSnapshot,
  type TimingStat,
} from '@viz-annotate/composables';

/**
 * debugConsole.ts — 开发期调试控制台（**统一入口**）。
 *
 * 性能体检与「造规模数据」共用一个 `window.__viz`，`__viz.help()` 列出全部命令。
 *
 * 这一层只负责「有哪些命令、怎么解释、怎么装上/卸下」；真正干活的由宿主注入 ——
 * 采样要读 store 与场景图、造数据要写 store，那些都长在 workspace 里。
 * 纯计算的部分在 `@viz-annotate/composables`（`diagnostics` / `debugData`）。
 *
 * 只在 `import.meta.env.DEV` 下安装，不进 release 包。
 */

/** 注入临时标注的可选项 */
export interface SeedAnnotationsOptions {
  /** 只造这些类型；不给就八种轮着来 */
  types?: readonly Annotation['annotation_type'][];
  /** 是否同时建画布形状，默认 true；只测列表就传 false */
  onCanvas?: boolean;
  /** 随机种子，同种子产出同一批 */
  seed?: number;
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
  /** 往当前图注入临时标注，返回实际条数 */
  seedAnnotations(count: number, options?: SeedAnnotationsOptions): number;
  /** 往列表注入虚拟图片名，返回实际条数 */
  seedImages(count: number): number;
  /** 当前有多少调试数据 */
  dataStats(): void;
  /** 清掉全部调试数据 */
  clearData(): void;
}

/** `window.__viz` 上可用的方法 */
export interface DebugConsoleApi {
  /** 打印命令说明 */
  help(): void;
  /** 内存分项 + 路径计时，一整份 */
  report(): void;
  /** 只看路径计时（表格） */
  timings(): void;
  /** 清空计时累计 */
  resetTimings(): void;
  /** 周期打印报表，默认 30 秒 */
  start(ms?: number): void;
  /** 停止周期打印 */
  stop(): void;
  /** 往当前图注入临时标注（默认 500 条，八种类型轮着来） */
  seedAnnotations(count?: number, options?: SeedAnnotationsOptions): number;
  /** 往列表注入虚拟图片名（默认 200 个，不是真文件） */
  seedImages(count?: number): number;
  /** 现在有多少调试数据 */
  dataStats(): void;
  /** 清掉全部调试数据 */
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
    desc: '注入临时标注；opts.types 限定类型，opts.onCanvas=false 只进列表，opts.seed 复现',
  },
  { usage: '__viz.seedImages(n?)', desc: '注入虚拟图片名（不是真文件，只测列表）' },
  { usage: '__viz.dataStats()', desc: '现在有多少调试数据' },
  { usage: '__viz.clear()', desc: '清掉全部调试数据（临时数据本来也不落盘）' },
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
        '  临时数据带 __dbg- 前缀，落盘前一律剔除 —— 再怎么折腾都污染不了项目文件。',
      ];
      console.log(lines.join('\n'));
    },
    report: () => console.log(formatReport(host.snapshot(), host.timings())),
    timings: () => console.table(host.timings()),
    resetTimings: () => host.resetTimings(),
    start: (ms = 30_000) => host.startAutoReport(ms),
    stop: () => host.stopAutoReport(),
    seedAnnotations: (count = 500, options) => host.seedAnnotations(count, options),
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

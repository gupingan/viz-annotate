import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Annotation } from '@viz-annotate/types';
import {
  estimateAnnotationBytes,
  estimateRecordsFootprint,
  estimateNodeFootprint,
  estimateUndoFootprint,
  formatBytes,
  formatDiagnostics,
  PathTimer,
} from '../diagnostics';

function ann(extra: Partial<Annotation> = {}): Annotation {
  return {
    id: 'a1',
    annotation_type: 'rectangle',
    label_id: 'l1',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ],
    locked: false,
    ...extra,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('diagnostics 内存估算', () => {
  it('顶点越多越大', () => {
    const few = estimateAnnotationBytes(ann());
    const many = estimateAnnotationBytes(
      ann({ points: Array.from({ length: 20 }, (_, i) => ({ x: i, y: i })) }),
    );
    expect(many).toBeGreaterThan(few);
  });

  it('关键点槽位算进去，未放置的空槽比实点便宜', () => {
    const bare = estimateAnnotationBytes(ann());
    const withKp = estimateAnnotationBytes(
      ann({ keypoints: [{ x: 1, y: 2, visibility: 2 }, null] }),
    );
    const allPlaced = estimateAnnotationBytes(
      ann({
        keypoints: [
          { x: 1, y: 2, visibility: 2 },
          { x: 3, y: 4, visibility: 1 },
        ],
      }),
    );
    expect(withKp).toBeGreaterThan(bare);
    expect(allPlaced).toBeGreaterThan(withKp);
  });

  it('长 id 更贵（字符串内容算进去）', () => {
    const short = estimateAnnotationBytes(ann({ id: 'a' }));
    const long = estimateAnnotationBytes(ann({ id: 'x'.repeat(200) }));
    expect(long).toBeGreaterThan(short);
  });

  it('records 汇总：条数、顶点、关键点、以及非空图数', () => {
    const footprint = estimateRecordsFootprint([
      { annotations: [ann(), ann({ id: 'a2' })] },
      { annotations: [] },
      {
        annotations: [
          ann({
            id: 'a3',
            keypoints: [{ x: 1, y: 2, visibility: 2 }, null, null],
          }),
        ],
      },
    ]);

    expect(footprint.objects).toBe(3);
    expect(footprint.images).toBe(2); // 空记录不算一张有标注的图
    expect(footprint.points).toBe(6);
    expect(footprint.keypoints).toBe(3);
    expect(footprint.bytes).toBeGreaterThan(0);
  });

  it('形状与撤销栈各自估算', () => {
    expect(estimateNodeFootprint(4)).toEqual({ objects: 4, bytes: 4 * 320 });

    const undo = estimateUndoFootprint([
      { undoDepth: 3, redoDepth: 1 },
      { undoDepth: 2, redoDepth: 0 },
    ]);
    expect(undo.documents).toBe(2);
    expect(undo.undoSteps).toBe(5);
    expect(undo.redoSteps).toBe(1);
    expect(undo.objects).toBe(6);
    expect(undo.bytes).toBeGreaterThan(0);
  });

  it('formatBytes 跨单位', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('PathTimer', () => {
  it('记录次数、累计与最久', () => {
    const timer = new PathTimer({ slowMs: 1000 });
    timer.record('a', 10);
    timer.record('a', 30);

    const stat = timer.snapshot().find(s => s.name === 'a')!;
    expect(stat.count).toBe(2);
    expect(stat.totalMs).toBe(40);
    expect(stat.maxMs).toBe(30);
  });

  it('run 包住同步函数，抛异常也照样计时', () => {
    const timer = new PathTimer({ slowMs: 1000 });
    expect(timer.run('x', () => 42)).toBe(42);
    expect(() =>
      timer.run('boom', () => {
        throw new Error('nope');
      }),
    ).toThrow('nope');

    expect(
      timer
        .snapshot()
        .map(s => s.name)
        .sort(),
    ).toEqual(['boom', 'x']);
  });

  it('超过阈值就告警（慢路径不必等看报表）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const timer = new PathTimer({ slowMs: 10 });
    timer.record('slow', 50);
    timer.record('fast', 1);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('slow');
  });

  it('不给阈值就完全静音 —— 库不该默认往控制台写东西', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const timer = new PathTimer();
    timer.record('slow', 5000);
    timer.record('slower', 9000);

    expect(warn).not.toHaveBeenCalled();
    // 只是不叫，数还是照记
    expect(timer.snapshot().map(s => s.name).sort()).toEqual(['slow', 'slower']);
  });

  it('onSlow 可以换成自己的告警方式', () => {
    const seen: Array<[string, number]> = [];
    const timer = new PathTimer({ slowMs: 10, onSlow: (name, ms) => seen.push([name, ms]) });
    timer.record('x', 20);
    timer.record('y', 1);

    expect(seen).toEqual([['x', 20]]);
  });

  it('clear 清空累计', () => {
    const timer = new PathTimer({ slowMs: 1000 });
    timer.record('a', 1);
    timer.clear();
    expect(timer.snapshot()).toEqual([]);
  });
});

describe('formatDiagnostics', () => {
  it('报表里有堆、分项、顶点数和路径', () => {
    const text = formatDiagnostics(
      {
        at: '2026-10-07T00:00:00.000Z',
        jsHeapBytes: { used: 1024, total: 4096 },
        records: { objects: 3, bytes: 1000, images: 2, points: 6, keypoints: 3 },
        scene: { objects: 2, bytes: 640 },
        parked: { objects: 1, bytes: 320, images: 1 },
        undo: { objects: 4, bytes: 512, documents: 2, undoSteps: 3, redoSteps: 1 },
      },
      [{ name: 'loadImage', count: 3, totalMs: 90, maxMs: 40 }],
    );

    expect(text).toContain('JS 堆');
    expect(text).toContain('标注记录');
    expect(text).toContain('顶点 / 关键点槽');
    expect(text).toContain('loadImage');
    expect(text).toContain('2026-10-07');
  });

  it('拿不到 JS 堆时如实说明，不编造', () => {
    const text = formatDiagnostics({
      at: 'now',
      jsHeapBytes: null,
      records: { objects: 0, bytes: 0, images: 0, points: 0, keypoints: 0 },
      scene: { objects: 0, bytes: 0 },
      parked: { objects: 0, bytes: 0, images: 0 },
      undo: { objects: 0, bytes: 0, documents: 0, undoSteps: 0, redoSteps: 0 },
    });
    expect(text).toContain('不可用');
  });
});

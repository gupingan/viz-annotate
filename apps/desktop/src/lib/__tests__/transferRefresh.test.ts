import { describe, expect, it } from 'vitest';
import type { TransferDone } from '@viz-annotate/types';
import { arrivedLocalImages } from '../transferRefresh';

const done = (over: Partial<TransferDone> = {}): TransferDone => ({
  jobId: 'j',
  projectId: 'p1',
  direction: 'download',
  done: 3,
  skipped: 0,
  failed: [],
  cancelled: false,
  ...over,
});

describe('arrivedLocalImages', () => {
  it('当前项目下载成功才刷新', () => {
    expect(arrivedLocalImages(done(), 'p1')).toBe(true);
  });

  it('别的项目、上传、零成功、取消、无任务都不刷新', () => {
    expect(arrivedLocalImages(done({ projectId: 'p2' }), 'p1')).toBe(false);
    expect(arrivedLocalImages(done({ direction: 'upload' }), 'p1')).toBe(false);
    expect(arrivedLocalImages(done({ done: 0 }), 'p1')).toBe(false);
    expect(arrivedLocalImages(done({ cancelled: true, done: 0 }), 'p1')).toBe(false);
    expect(arrivedLocalImages(undefined, 'p1')).toBe(false);
    expect(arrivedLocalImages(done(), undefined)).toBe(false);
  });

  it('部分失败但有成功的仍要刷新', () => {
    expect(arrivedLocalImages(done({ done: 1, failed: [{ path: 'a.jpg', error: { code: 'x' } }] }), 'p1')).toBe(true);
  });
});

import { invoke } from './invoke';
import type { PointPrompt, SegmentHit, SegmentResult } from '@viz-annotate/types';

/** 交互式分割：一次一个提示，返回候选掩码由人挑 */
const api = {
  /** 概念短语 → 该概念的全部实例。一条提示只认一个概念短语，多个概念要分开问 */
  segmentWithText: (
    packId: string,
    imagePath: string,
    text: string,
    threshold: number,
    simplify: number,
  ) =>
    invoke<SegmentResult>('segment_with_text', {
      packId,
      imagePath,
      text,
      threshold,
      simplify,
    }),
  /** 概念短语 → 该概念的实例个数。不摊掩码，比 segmentWithText 便宜 */
  segmentCount: (packId: string, imagePath: string, text: string, threshold: number) =>
    invoke<number>('segment_count', { packId, imagePath, text, threshold }),
  /** 点提示 → 该处物体的候选掩码 */
  segmentWithPoints: (
    packId: string,
    imagePath: string,
    points: PointPrompt[],
    simplify: number,
  ) => invoke<SegmentHit[]>('segment_with_points', { packId, imagePath, points, simplify }),
  /** 预热：载权重、算好这张图的 embedding。失败不打扰，真分割时才报错 */
  segmentWarmup: (packId: string, imagePath: string) =>
    invoke<void>('segment_warmup', { packId, imagePath }),
};

export default api;

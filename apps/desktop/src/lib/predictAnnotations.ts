import type { Annotation, PredictResult } from '@viz-annotate/types';

/**
 * 推理结果按项目任务类型换成标注：detect / segment / obb / pose 四种，
 * 其余跳过并计数，没有「猜一个类型画上去」这类备选分支。
 */
export function resultsToAnnotations(results: PredictResult[], task: string) {
  const annotations: Annotation[] = [];
  let skipped = 0;
  for (const r of results) {
    if (task === 'detect') {
      annotations.push({
        id: crypto.randomUUID(),
        annotationType: 'rectangle',
        labelId: r.labelName,
        points: [
          { x: r.bbox[0], y: r.bbox[1] },
          { x: r.bbox[2], y: r.bbox[3] },
        ],
        locked: false,
        hidden: false,
        fromPredict: true,
      });
    } else if (task === 'segment') {
      if (r.polygon && r.polygon.length >= 3) {
        annotations.push({
          id: crypto.randomUUID(),
          annotationType: 'polygon',
          labelId: r.labelName,
          points: r.polygon.map(([x, y]) => ({ x, y })),
          locked: false,
          hidden: false,
          fromPredict: true,
        });
      } else {
        skipped++;
      }
    } else if (task === 'obb') {
      if (r.obb && r.obb.length === 8) {
        const o = r.obb;
        annotations.push({
          id: crypto.randomUUID(),
          annotationType: 'obb',
          labelId: r.labelName,
          points: [
            { x: o[0]!, y: o[1]! },
            { x: o[2]!, y: o[3]! },
            { x: o[4]!, y: o[5]! },
            { x: o[6]!, y: o[7]! },
          ],
          locked: false,
          hidden: false,
          fromPredict: true,
        });
      } else {
        skipped++;
      }
    } else if (task === 'pose') {
      if (r.bbox && r.keypoints && r.keypoints.length > 0) {
        annotations.push({
          id: crypto.randomUUID(),
          annotationType: 'pose',
          labelId: r.labelName,
          points: [
            { x: r.bbox[0], y: r.bbox[1] },
            { x: r.bbox[2], y: r.bbox[3] },
          ],
          keypoints: r.keypoints.map(([x, y, vis]) => ({
            x,
            y,
            visibility: vis < 0.2 ? 0 : vis < 0.6 ? 1 : 2,
          })),
          locked: false,
          hidden: false,
          fromPredict: true,
        });
      } else {
        skipped++;
      }
    } else {
      skipped++;
    }
  }
  return { annotations, skipped };
}

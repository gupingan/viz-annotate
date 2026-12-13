import { minAreaRect } from '@viz-annotate/canvas-engine';
import type { Annotation, PredictResult } from '@viz-annotate/types';

/**
 * OBB 任务的四角。
 *
 * 后端给了旋转框就直接用；只有掩码轮廓时按最小外接旋转矩形拟合，
 * 拿到的是贴着物体的旋转框，不是轴对齐外接框。
 */
function obbCornersOf(r: PredictResult): [number, number][] | null {
  if (r.obb && r.obb.length === 8) {
    const o = r.obb;
    return [
      [o[0]!, o[1]!],
      [o[2]!, o[3]!],
      [o[4]!, o[5]!],
      [o[6]!, o[7]!],
    ];
  }
  if (r.polygon && r.polygon.length >= 3) {
    return minAreaRect(r.polygon.map(([x, y]) => ({ x, y }))).map(
      p => [p.x, p.y] as [number, number],
    );
  }
  return null;
}

/**
 * 推理结果按项目任务类型换成标注：detect / segment / obb / pose 四种，
 * 其余跳过并计数，没有「猜一个类型画上去」这类备选分支。
 *
 * 每种任务只出自己那一种形状。分割给的是掩码与外接框，折成什么由这里定：
 * detect 取外接矩形，segment 取轮廓，obb 取最小外接旋转矩形，pose 取外接框当人体框。
 * 绝不把多边形坐标塞进别的任务。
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
      const corners = obbCornersOf(r);
      if (corners) {
        annotations.push({
          id: crypto.randomUUID(),
          annotationType: 'obb',
          labelId: r.labelName,
          points: corners.map(([x, y]) => ({ x, y })),
          locked: false,
          hidden: false,
          fromPredict: true,
        });
      } else {
        skipped++;
      }
    } else if (task === 'pose') {
      if (r.bbox) {
        // 关键点模型给不出，槽位留空由人放。`keypoints` 比定义短时尾部等同于未放置
        annotations.push({
          id: crypto.randomUUID(),
          annotationType: 'pose',
          labelId: r.labelName,
          points: [
            { x: r.bbox[0], y: r.bbox[1] },
            { x: r.bbox[2], y: r.bbox[3] },
          ],
          // 第三位是 0~1 置信度，三条推理产线给的都是它；0/1/2 是映射后的落盘值
          keypoints:
            r.keypoints?.map(([x, y, vis]) => ({
              x,
              y,
              visibility: vis < 0.2 ? 0 : vis < 0.6 ? 1 : 2,
            })) ?? [],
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

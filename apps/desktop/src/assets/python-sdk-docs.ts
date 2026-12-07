/**
 * 辅助标注的 viz_sdk 接口说明。
 *
 * 代码示例两份逐字符一致，只有说明文字随界面语言换，避免两份教程讲不同的事。
 */
import type { Lang } from '@viz-annotate/types';

const ZH = `viz_sdk — Python Detection/Segmentation/OBB/Pose SDK

接口：
  parse_args() → Namespace    # 解析参数：args.image, args.labels, args.project_dir
  submit(results: list[dict]) # 提交结果（自动退出）

输出格式（每个 dict 必须有 label_name，其余字段按任务类型选一）：
  检测 bbox：
    {"label_name": "person", "bbox": [x1, y1, x2, y2]}
  分割 polygon：
    {"label_name": "cat", "polygon": [[x1,y1], [x2,y2], ...]}
  旋转框 obb：
    {"label_name": "ship", "obb": [x1,y1,x2,y2,x3,y3,x4,y4]}
    {"label_name": "ship", "obb": [cx, cy, w, h, angle]}  # angle 为弧度
  姿态估计 pose：
    {"label_name": "person", "bbox": [...], "keypoints": [[x,y,v], ...]}
    v: 0=不可见, 1=遮挡, 2=可见

约定：
  - 所有坐标均为像素坐标
  - confidence 可选（默认 1.0）
  - polygon 和 bbox 可同时提供，polygon 优先

用法：
  from viz_sdk import parse_args, submit
  import json

  def detect(image_path, labels):
      return [{"label_name": "person", "bbox": [100, 50, 300, 400]}]

  if __name__ == "__main__":
      args = parse_args()
      labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
      results = detect(args.image, labels)
      submit(results)`;

const EN = `viz_sdk — Python Detection/Segmentation/OBB/Pose SDK

API:
  parse_args() → Namespace    # Reads args.image, args.labels, args.project_dir
  submit(results: list[dict]) # Submits results, then exits

Output format (every dict needs label_name, the rest depends on the task type):
  Detection bbox:
    {"label_name": "person", "bbox": [x1, y1, x2, y2]}
  Segmentation polygon:
    {"label_name": "cat", "polygon": [[x1,y1], [x2,y2], ...]}
  Rotated box obb:
    {"label_name": "ship", "obb": [x1,y1,x2,y2,x3,y3,x4,y4]}
    {"label_name": "ship", "obb": [cx, cy, w, h, angle]}  # angle is radians
  Pose estimation:
    {"label_name": "person", "bbox": [...], "keypoints": [[x,y,v], ...]}
    v: 0=hidden, 1=occluded, 2=visible

Conventions:
  - All coordinates are pixels in the original image
  - confidence is optional (defaults to 1.0)
  - polygon and bbox may both be given, polygon wins

Usage:
  from viz_sdk import parse_args, submit
  import json

  def detect(image_path, labels):
      return [{"label_name": "person", "bbox": [100, 50, 300, 400]}]

  if __name__ == "__main__":
      args = parse_args()
      labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
      results = detect(args.image, labels)
      submit(results)`;

export function sdkDocs(lang: Lang): string {
  return lang === 'zh-cn' ? ZH : EN;
}

/**
 * Python SDK Template
 *
 * 内联编辑器的默认示例脚本，通过 SDK 模块与 Tauri 后端通信。
 * 支持 bbox（矩形）、polygon（多边形）、obb（旋转框）、keypoints（关键点）四种输出格式。
 */
export const PYTHON_SDK_TEMPLATE = `#!/usr/bin/env python3
"""Python SDK — Detection / Segmentation / OBB / Pose"""
import json
from viz_sdk import parse_args, submit

def detect(image_path: str, labels: list[str]) -> list[dict]:
  """Your detection logic here.

  Args:
    image_path: Path to the image file.
    labels: List of label names from project config.

  Returns:
    Detection results list. Each element is a dict with:
    - label_name (str): detected class name (required)
    - confidence (float): confidence score, default 1.0 (optional)
    And one of the following geometric fields:
    - bbox (list): [x1, y1, x2, y2] — rectangle annotation
    - polygon (list): [[x,y], ...] — polygon annotation (>= 3 points)
    - obb (list): [x1,y1,x2,y2,x3,y3,x4,y4] or [cx,cy,w,h,angle] — rotated box
    - keypoints (list): [[x,y,conf], ...] — pose keypoints (use with bbox); conf is 0~1
  """
  # ---- bbox example ----
  return [
    {"label_name": "person", "bbox": [100, 50, 300, 400]},
  ]

  # ---- polygon example ----
  # return [
  #   {"label_name": "cat", "polygon": [[100,200],[300,200],[300,400],[100,400]]},
  # ]

  # ---- obb example (4 corner points) ----
  # return [
  #   {"label_name": "ship", "obb": [10,10, 50,10, 50,30, 10,30]},
  # ]

  # ---- obb example (center + size + angle) ----
  # return [
  #   {"label_name": "ship", "obb": [50, 50, 40, 20, 0.785]},  # cx,cy,w,h,angle(rad)
  # ]

  # ---- keypoints example ----
  # return [
  #   {"label_name": "person", "bbox": [100,50,300,400], "keypoints": [[150,80,0.95],[200,120,0.4]]},
  # ]

if __name__ == "__main__":
  args = parse_args()
  labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
  results = detect(args.image, labels)
  submit(results)
`;

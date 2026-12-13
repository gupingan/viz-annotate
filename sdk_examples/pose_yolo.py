#!/usr/bin/env python3
"""
Ultralytics YOLO 姿态估计辅助标注脚本（keypoints）

使用 ultralytics 加载 YOLO pose 模型进行人体姿态估计，通过 SDK 协议返回关键点标注结果。

用法：
  1. 将此脚本保存到项目目录
  2. PredictConfig 中选择 Python Script → 脚本文件 → 选择此文件
  3. Python 环境需安装 ultralytics：pip install ultralytics

输出格式：
  同时返回 bbox（检测框）和 keypoints（关键点坐标）。
  keypoints 格式：[[x, y, conf], ...]
    - conf: 该点的置信度 0~1，前端按 0.2 / 0.6 折成不可见 / 遮挡 / 可见

自定义参数：
  MODEL_PATH  — .pt 模型文件路径（需使用 *-pose.pt 模型）
  CONF_THRESH — 置信度阈值
  IOU_THRESH  — NMS IoU 阈值
"""

import json
import sys
from pathlib import Path

from viz_sdk import parse_args, submit

# ===== 自定义参数 =====
MODEL_PATH = "../test_models/pt/yolov8s-pose.pt"  # Pose 模型路径
CONF_THRESH = 0.25               # 置信度阈值
IOU_THRESH = 0.45                # NMS IoU 阈值


def detect_pose(image_path: str, labels: list[str]) -> list[dict]:
    """使用 YOLO pose 模型检测图片中的人体姿态，返回 bbox + keypoints 格式结果。"""
    try:
        from ultralytics import YOLO
    except ImportError:
        print("错误: 请先安装 ultralytics: pip install ultralytics", file=sys.stderr)
        sys.exit(1)

    model_file = Path(MODEL_PATH)
    if not model_file.is_absolute():
        model_file = Path(__file__).parent / model_file

    if not model_file.exists():
        print(f"错误: 模型文件不存在: {model_file}", file=sys.stderr)
        sys.exit(1)

    model = YOLO(str(model_file))
    results = model(image_path, conf=CONF_THRESH, iou=IOU_THRESH, verbose=False)

    detections = []
    for result in results:
        if result.keypoints is None or result.boxes is None:
            continue

        for i in range(len(result.boxes)):
            cls_id = int(result.boxes.cls[i])
            confidence = float(result.boxes.conf[i])

            if cls_id < len(result.names):
                label_name = result.names[cls_id]
            elif cls_id < len(labels):
                label_name = labels[cls_id]
            else:
                label_name = f"class_{cls_id}"

            # 检测框
            x1, y1, x2, y2 = result.boxes.xyxy[i].tolist()
            bbox = [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)]

            # 关键点 shape (1, N_kpts, 3) → [[x, y, conf], ...]
            kpts_data = result.keypoints.data[i].tolist()
            keypoints = [[round(k[0], 1), round(k[1], 1), round(k[2], 1)] for k in kpts_data]

            detections.append({
                "label_name": label_name,
                "confidence": round(confidence, 4),
                "bbox": bbox,
                "keypoints": keypoints,
            })

    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = detect_pose(args.image, labels)
    print(f"[pose_yolo] {args.image} → {len(results)} pose detections", file=sys.stderr)
    submit(results)

#!/usr/bin/env python3
"""
Ultralytics YOLO 实例分割辅助标注脚本（polygon）

使用 ultralytics 加载 YOLO seg 模型进行实例分割，通过 SDK 协议返回多边形标注结果。

前置条件：
  项目任务类型需设为 "segment"。

用法：
  1. 将此脚本保存到项目目录
  2. PredictConfig 中选择 Python Script → 脚本文件 → 选择此文件
  3. Python 环境需安装 ultralytics：pip install ultralytics

自定义参数：
  MODEL_PATH    — .pt 模型文件路径（需使用 *-seg.pt 模型）
  CONF_THRESH   — 置信度阈值
  IOU_THRESH    — NMS IoU 阈值
  MAX_POINTS    — 多边形最大点数（过多时进行简化）
"""

import json
import sys
from pathlib import Path

from viz_sdk import parse_args, submit

# ===== 自定义参数 =====
MODEL_PATH = "../test_models/pt/yolov8n-seg.pt"  # 分割模型路径
CONF_THRESH = 0.25              # 置信度阈值
IOU_THRESH = 0.45               # NMS IoU 阈值
MAX_POINTS = 100                # 单个多边形最大点数（0 = 不限制）


def segment(image_path: str, labels: list[str]) -> list[dict]:
    """使用 YOLO seg 模型分割图片中的目标，返回 polygon 格式结果。"""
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
        if result.masks is None:
            continue

        for i in range(len(result.masks)):
            cls_id = int(result.boxes.cls[i])
            confidence = float(result.boxes.conf[i])

            if cls_id < len(result.names):
                label_name = result.names[cls_id]
            elif cls_id < len(labels):
                label_name = labels[cls_id]
            else:
                label_name = f"class_{cls_id}"

            # masks.xy 返回像素坐标顶点数组 shape (N, 2)
            polygon = result.masks.xy[i].tolist()
            polygon = [[round(x, 1), round(y, 1)] for x, y in polygon]

            # 可选：简化多边形点数
            if MAX_POINTS > 0 and len(polygon) > MAX_POINTS:
                step = len(polygon) / MAX_POINTS
                polygon = [polygon[int(j * step)] for j in range(MAX_POINTS)]

            if len(polygon) >= 3:
                detections.append({
                    "label_name": label_name,
                    "confidence": round(confidence, 4),
                    "polygon": polygon,
                })

    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = segment(args.image, labels)
    print(f"[segment_yolo] {args.image} → {len(results)} segments", file=sys.stderr)
    submit(results)

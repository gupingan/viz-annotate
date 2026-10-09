#!/usr/bin/env python3
"""
Ultralytics YOLO 目标检测辅助标注脚本（bbox）

使用 ultralytics 加载 YOLO 模型进行目标检测，通过 SDK 协议返回矩形标注结果。

用法：
  1. 将此脚本保存到项目目录
  2. PredictConfig 中选择 Python Script → 脚本文件 → 选择此文件
  3. Python 环境需安装 ultralytics：pip install ultralytics

命令行参数（Tauri 自动传入）：
  --image        图片路径
  --labels       标签列表 JSON
  --project-dir  项目目录

自定义参数：
  MODEL_PATH  — .pt 模型文件路径
  CONF_THRESH — 置信度阈值
  IOU_THRESH  — NMS IoU 阈值
"""

import json
import sys
from pathlib import Path

from viz_sdk import parse_args, submit

# ===== 自定义参数 =====
MODEL_PATH = "../test_models/pt/yolov8n.pt"  # 模型路径（绝对路径或相对于此脚本）
CONF_THRESH = 0.25          # 置信度阈值
IOU_THRESH = 0.45           # NMS IoU 阈值


def detect(image_path: str, labels: list[str]) -> list[dict]:
    """使用 YOLO 模型检测图片中的目标，返回 bbox 格式结果。"""
    try:
        from ultralytics import YOLO
    except ImportError:
        print("错误: 请先安装 ultralytics: pip install ultralytics", file=sys.stderr)
        sys.exit(1)

    # 解析模型路径（支持相对路径，相对于脚本所在目录）
    model_file = Path(MODEL_PATH)
    if not model_file.is_absolute():
        model_file = Path(__file__).parent / model_file

    if not model_file.exists():
        print(f"错误: 模型文件不存在: {model_file}", file=sys.stderr)
        sys.exit(1)

    # 加载模型并推理
    model = YOLO(str(model_file))
    results = model(image_path, conf=CONF_THRESH, iou=IOU_THRESH, verbose=False)

    # 转换为 Viz Annotate bbox 格式
    detections = []
    for result in results:
        boxes = result.boxes
        if boxes is None:
            continue
        for i in range(len(boxes)):
            cls_id = int(boxes.cls[i])
            confidence = float(boxes.conf[i])

            # 优先使用模型自带的类别名，否则用项目标签列表
            if cls_id < len(result.names):
                label_name = result.names[cls_id]
            elif cls_id < len(labels):
                label_name = labels[cls_id]
            else:
                label_name = f"class_{cls_id}"

            x1, y1, x2, y2 = boxes.xyxy[i].tolist()
            detections.append({
                "label_name": label_name,
                "confidence": round(confidence, 4),
                "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
            })

    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = detect(args.image, labels)
    print(f"[detect_yolo] {args.image} → {len(results)} detections", file=sys.stderr)
    submit(results)

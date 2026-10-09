#!/usr/bin/env python3
"""
Ultralytics YOLO 旋转目标检测辅助标注脚本（OBB）

使用 ultralytics 加载 YOLO obb 模型进行旋转目标检测，通过 SDK 协议返回旋转框标注结果。

前置条件：
  项目任务类型需设为 "obb"。

用法：
  1. 将此脚本保存到项目目录
  2. PredictConfig 中选择 Python Script → 脚本文件 → 选择此文件
  3. Python 环境需安装 ultralytics：pip install ultralytics

输出格式：
  obb 字段支持两种格式（后端均会自动处理）：
  - 四角点格式 [x1,y1, x2,y2, x3,y3, x4,y4]（推荐，与 ONNX 推理输出一致）
  - [cx, cy, w, h, angle]（angle 为弧度）

自定义参数：
  MODEL_PATH  — .pt 模型文件路径（需使用 *-obb.pt 模型）
  CONF_THRESH — 置信度阈值
  IOU_THRESH  — NMS IoU 阈值
"""

import json
import sys
from pathlib import Path

from viz_sdk import parse_args, submit

# ===== 自定义参数 =====
MODEL_PATH = "../test_models/pt/yolov8m-obb.pt"  # OBB 模型路径
CONF_THRESH = 0.25              # 置信度阈值
IOU_THRESH = 0.45               # NMS IoU 阈值


def detect_obb(image_path: str, labels: list[str]) -> list[dict]:
    """使用 YOLO obb 模型检测图片中的旋转目标，返回 obb 四角点格式结果。"""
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
        if result.obb is None:
            continue

        for i in range(len(result.obb)):
            cls_id = int(result.obb.cls[i])
            confidence = float(result.obb.conf[i])

            if cls_id < len(result.names):
                label_name = result.names[cls_id]
            elif cls_id < len(labels):
                label_name = labels[cls_id]
            else:
                label_name = f"class_{cls_id}"

            # result.obb.xyxyxyxy 返回四角点坐标 (N, 4, 2)
            corners = result.obb.xyxyxyxy[i].tolist()
            # 展平为 [x1,y1, x2,y2, x3,y3, x4,y4]
            obb_flat = [round(c, 1) for pt in corners for c in pt]

            detections.append({
                "label_name": label_name,
                "confidence": round(confidence, 4),
                "obb": obb_flat,
            })

    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = detect_obb(args.image, labels)
    print(f"[obb_yolo] {args.image} → {len(results)} OBB detections", file=sys.stderr)
    submit(results)

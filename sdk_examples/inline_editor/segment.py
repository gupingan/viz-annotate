#!/usr/bin/env python3
"""
内联编辑器示例 — 实例分割（polygon）
项目任务类型：segment
"""

import json
from pathlib import Path

from viz_sdk import parse_args, submit

# 使用 *-seg.pt 分割模型，路径绝对或相对于本脚本
MODEL_PATH = "../../test_models/pt/yolov8n-seg.pt"
CONF = 0.25
IOU_THRESH = 0.45


def segment(image_path: str, labels: list[str]) -> list[dict]:
    from ultralytics import YOLO

    model = YOLO(Path(__file__).parent / MODEL_PATH)
    results = model(image_path, conf=CONF, iou=IOU_THRESH, verbose=False)

    detections = []
    for r in results:
        if r.masks is None:
            continue
        for i in range(len(r.masks)):
            cls_id = int(r.boxes.cls[i])
            conf = float(r.boxes.conf[i])
            name = r.names.get(
                cls_id, labels[cls_id] if cls_id < len(labels) else f"class_{cls_id}"
            )

            # masks.xy → 像素坐标顶点 (N, 2)
            polygon = [[round(x, 1), round(y, 1)] for x, y in r.masks.xy[i].tolist()]
            if len(polygon) >= 3:
                detections.append(
                    {
                        "label_name": name,
                        "confidence": round(conf, 4),
                        "polygon": polygon,
                    }
                )
    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = segment(args.image, labels)
    submit(results)

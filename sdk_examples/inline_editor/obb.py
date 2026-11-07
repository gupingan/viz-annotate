#!/usr/bin/env python3
"""
内联编辑器示例 — 旋转目标检测（obb）
项目任务类型：obb
"""

import json
from pathlib import Path

from viz_sdk import parse_args, submit

# 使用 *-obb.pt 旋转框模型，路径绝对或相对于本脚本
MODEL_PATH = "../../test_models/pt/yolov8m-obb.pt"
CONF = 0.25
IOU_THRESH = 0.45

def detect_obb(image_path: str, labels: list[str]) -> list[dict]:
    from ultralytics import YOLO

    model = YOLO(Path(__file__).parent / MODEL_PATH)
    results = model(image_path, conf=CONF, iou=IOU_THRESH, verbose=False)

    detections = []
    for r in results:
        if r.obb is None:
            continue
        for i in range(len(r.obb)):
            cls_id = int(r.obb.cls[i])
            conf = float(r.obb.conf[i])
            name = r.names.get(
                cls_id, labels[cls_id] if cls_id < len(labels) else f"class_{cls_id}"
            )

            # xyxyxyxy → 四角点坐标 (4, 2)
            corners = r.obb.xyxyxyxy[i].tolist()
            obb_flat = [round(c, 1) for pt in corners for c in pt]

            detections.append(
                {
                    "label_name": name,
                    "confidence": round(conf, 4),
                    "obb": obb_flat,
                }
            )
    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = detect_obb(args.image, labels)
    submit(results)

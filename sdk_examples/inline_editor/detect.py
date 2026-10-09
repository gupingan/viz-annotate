#!/usr/bin/env python3
"""
内联编辑器示例 — 目标检测（bbox）
项目任务类型：detect
"""

import json
from viz_sdk import parse_args, submit

# 模型路径（绝对路径，或 ultralytics 可自动下载的模型名如 "yolov8n.pt"）
MODEL_PATH = "D:\\AppItems\\Webfront\\viz-annotate\\test_models\\pt\\yolov8n.pt"
CONF = 0.25
IOU_THRESH = 0.45


def detect(image_path: str, labels: list[str]) -> list[dict]:
    from ultralytics import YOLO

    model = YOLO(MODEL_PATH)
    results = model(image_path, conf=CONF, iou=IOU_THRESH, verbose=False)

    detections = []
    for r in results:
        if r.boxes is None:
            continue
        for i in range(len(r.boxes)):
            cls_id = int(r.boxes.cls[i])
            conf = float(r.boxes.conf[i])
            name = r.names.get(
                cls_id, labels[cls_id] if cls_id < len(labels) else f"class_{cls_id}"
            )
            x1, y1, x2, y2 = r.boxes.xyxy[i].tolist()
            detections.append(
                {
                    "label_name": name,
                    "confidence": round(conf, 4),
                    "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                }
            )
    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = detect(args.image, labels)
    submit(results)

#!/usr/bin/env python3
"""
内联编辑器示例 — 姿态估计（keypoints）
项目任务类型：pose
"""

import json
from pathlib import Path

from viz_sdk import parse_args, submit

# 使用 *-pose.pt 姿态模型，路径绝对或相对于本脚本
MODEL_PATH = "../../test_models/pt/yolov8n-pose.pt"
CONF = 0.25
IOU_THRESH = 0.45


def detect_pose(image_path: str, labels: list[str]) -> list[dict]:
    from ultralytics import YOLO

    model = YOLO(Path(__file__).parent / MODEL_PATH)
    results = model(image_path, conf=CONF, iou=IOU_THRESH, verbose=False)

    detections = []
    for r in results:
        if r.keypoints is None or r.boxes is None:
            continue
        for i in range(len(r.boxes)):
            cls_id = int(r.boxes.cls[i])
            conf = float(r.boxes.conf[i])
            name = r.names.get(
                cls_id, labels[cls_id] if cls_id < len(labels) else f"class_{cls_id}"
            )

            x1, y1, x2, y2 = r.boxes.xyxy[i].tolist()
            bbox = [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)]

            # keypoints.data → (N_kpts, 3): [x, y, visible]
            kpts = [
                [round(k[0], 1), round(k[1], 1), round(k[2], 1)]
                for k in r.keypoints.data[i].tolist()
            ]

            detections.append(
                {
                    "label_name": name,
                    "confidence": round(conf, 4),
                    "bbox": bbox,
                    "keypoints": kpts,
                }
            )
    return detections


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    results = detect_pose(args.image, labels)
    submit(results)

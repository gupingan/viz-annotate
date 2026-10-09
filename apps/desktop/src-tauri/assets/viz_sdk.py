"""
Viz Python SDK

提供与 Tauri 后端通信的标准接口，用户脚本只需 import 本模块即可。

使用方式：
    from viz_sdk import parse_args, submit

    args = parse_args()
    results = [{"label_name": "person", "bbox": [100, 50, 300, 400]}]
    submit(results)

支持四种输出格式：
    - 目标检测（bbox）：      {"label_name": "person", "bbox": [x1, y1, x2, y2]}
    - 分割（polygon）：        {"label_name": "cat",   "polygon": [[x1,y1], [x2,y2], ...]}
    - 旋转目标检测（obb）：    {"label_name": "ship",  "obb": [x1,y1,x2,y2,x3,y3,x4,y4]}
                              {"label_name": "ship",  "obb": [cx,cy,w,h,angle]}
    - 姿态估计（keypoints）：  {"label_name": "person", "bbox": [...], "keypoints": [[x,y,v], ...]}

所有字段均可同时提供，后端全部保留，前端按项目任务类型选择使用哪个字段。
缺失的 bbox 会从 polygon 或 obb 自动推导。
confidence 可选，默认 1.0。
"""
import sys
import json
import argparse

# 与 Tauri 后端约定的结果标记前缀
RESULT_SENTINEL = "__PREDICT_RESULT__"


def parse_args() -> argparse.Namespace:
    """解析 Tauri 传入的命令行参数。

    Returns:
        argparse.Namespace: 包含 image, labels, project_dir 三个字段。
    """
    p = argparse.ArgumentParser()
    p.add_argument("--image", required=True, help="Image file path")
    p.add_argument("--labels", default="[]", help="Label names JSON array")
    p.add_argument("--project-dir", default=".", help="Project directory")
    return p.parse_args()


def submit(results: list[dict]) -> None:
    """将检测结果输出到 stdout，由 Tauri 后端捕获。

    Args:
        results: 检测结果列表，每个元素格式：

            目标检测：
                {"label_name": str, "bbox": [x1, y1, x2, y2]}
            分割：
                {"label_name": str, "polygon": [[x1,y1], [x2,y2], ...]}
            旋转目标检测（四角点）：
                {"label_name": str, "obb": [x1,y1, x2,y2, x3,y3, x4,y4]}
            旋转目标检测（中心+尺寸+角度）：
                {"label_name": str, "obb": [cx, cy, w, h, angle]}
            姿态估计：
                {"label_name": str, "bbox": [...], "keypoints": [[x,y,visible], ...]}

            - bbox 为像素坐标 [x1, y1, x2, y2]。
            - polygon 为像素坐标顶点数组（≥3 个点）。
            - obb 四角点为 8 个浮点数，或 [cx,cy,w,h,angle] 5 个浮点数（angle 为弧度）。
            - keypoints 为 [[x, y, visible], ...]（visible: 0=不可见, 1=遮挡, 2=可见）。
            - confidence 可选（默认 1.0）。
            - 所有字段均可同时提供，后端全部保留，前端按项目任务类型选择使用哪个字段。
    """
    print(f"{RESULT_SENTINEL} {json.dumps(results, ensure_ascii=False)}")
    sys.exit(0)

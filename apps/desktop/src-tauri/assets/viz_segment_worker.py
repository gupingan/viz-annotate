"""分割常驻进程：把 SAM 类模型的推理关在一个 Python 进程里，宿主走 stdio JSON 行协议。

模型只载入一次，图像 embedding 按图片缓存，之后每次提示都只是解码。
宿主不必装 torch，也不必知道模型内部怎么搭。

协议：一行一个 JSON 对象，请求带 `id`，响应原样回带同一个 `id`。
日志一律走 stderr，stdout 只出协议行。
"""

import json
import sys
import traceback


def _use_utf8():
    """Windows 下子进程 stdio 默认跟系统代码页走（中文机器是 GBK），统一成 UTF-8。"""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", newline="\n")
        except (AttributeError, ValueError, OSError):
            pass


_use_utf8()

PROTOCOL = 1

# 点提示一次给几个候选。人从里面挑一个，给多了翻不动。
# 概念短语那条路不截断：掩码在截断之前就已经算出来了，砍掉只会让标注凭空少
POINT_CANDIDATES = 3


def _reply(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _ok(req, result=None):
    _reply({"id": req.get("id"), "ok": True, "result": result})


def _fail(req, code, message):
    _reply({"id": req.get("id"), "ok": False, "error": {"code": code, "message": message}})


def _to_numpy(t):
    """torch 张量转 numpy。bfloat16 没有 numpy 对应类型，先降成 float32。"""
    import torch

    if isinstance(t, torch.Tensor):
        t = t.detach()
        if t.dtype == torch.bfloat16:
            t = t.float()
        return t.cpu().numpy()
    import numpy as np

    return np.asarray(t)


def _to_bf16(model):
    """实数浮点张量转 bfloat16。complex 缓冲是 RoPE 用的，`.to(bfloat16)` 会把它们裁成实数。"""
    import torch

    for _, tensor in list(model.named_parameters()) + list(model.named_buffers()):
        if tensor.dtype.is_floating_point and not tensor.dtype.is_complex:
            tensor.data = tensor.data.to(torch.bfloat16)


_LAYER_INPUTS_ALIGNED = False


def _align_layer_inputs():
    """Linear/Conv 的输入对齐到权重 dtype。

    sam3 里有写死 fp32 的运行时张量（位置编码等），权重转 bfloat16 后会和它们对不上。
    """
    global _LAYER_INPUTS_ALIGNED
    if _LAYER_INPUTS_ALIGNED:
        return
    _LAYER_INPUTS_ALIGNED = True

    import torch
    import torch.nn as nn

    def wrap(layer, original):
        def forward(self, input, *rest, **kwargs):
            weight = self.weight
            if (
                isinstance(input, torch.Tensor)
                and input.dtype.is_floating_point
                and input.dtype != weight.dtype
            ):
                input = input.to(weight.dtype)
            return original(self, input, *rest, **kwargs)

        return forward

    nn.Linear.forward = wrap(nn.Linear, nn.Linear.forward)
    nn.Conv2d.forward = wrap(nn.Conv2d, nn.Conv2d.forward)


def _to_mask_batch(t):
    """批量掩码统一成 [N, H, W]。分割通路带一个通道维 [N,1,H,W]，取点通路没有。"""
    array = _to_numpy(t).astype(bool)
    return array.reshape(array.shape[0], array.shape[-2], array.shape[-1])


def rle_encode(mask):
    """二值掩码 → 行优先游程。counts[0] 是开头的背景游程长度，之后背景/前景交替。

    只收二维掩码。宿主按 size 的两个数之积解码 counts。
    """
    import numpy as np

    array = np.asarray(mask, dtype=np.uint8)
    if array.ndim != 2:
        raise ValueError(f"mask must be 2-D, got shape {array.shape}")
    height, width = array.shape
    flat = array.reshape(-1)
    if flat.size == 0:
        return {"size": [int(height), int(width)], "counts": []}
    changes = np.flatnonzero(np.diff(flat)) + 1
    runs = np.diff(np.concatenate(([0], changes, [flat.size])))
    counts = [int(x) for x in runs]
    # 首像素是前景时补一条零长度的背景游程，保证 counts[0] 永远是背景
    if flat[0] == 1:
        counts = [0] + counts
    return {"size": [int(height), int(width)], "counts": counts}


class Engine:
    """一个模型包对应一个 Engine。载入后常驻，直到 unload 或进程退出。"""

    def __init__(self):
        self.model = None
        self.processor = None
        self.kind = None
        self.model_path = None
        self.states = {}  # image_id → 推理状态（含 backbone 输出）

    def check(self, kind, model_path):
        """只验环境，不载模型。用户点「检查环境」就走这里，几秒内出结果。"""
        import os

        info = {
            "protocol": PROTOCOL,
            "python": sys.version.split()[0],
            "modelPath": model_path,
            "modelExists": False,
            "modelBytes": 0,
        }
        if model_path and os.path.isfile(model_path):
            info["modelExists"] = True
            info["modelBytes"] = os.path.getsize(model_path)

        try:
            import torch

            info["torch"] = torch.__version__
            info["cuda"] = bool(torch.cuda.is_available())
            if info["cuda"]:
                info["devices"] = [
                    torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())
                ]
        except Exception as e:  # noqa: BLE001 - 环境问题要原样说给人看
            info["torchError"] = f"{type(e).__name__}: {e}"

        try:
            import sam3  # noqa: F401

            info["sam3"] = getattr(sam3, "__version__", "installed")
        except Exception as e:  # noqa: BLE001
            info["sam3Error"] = f"{type(e).__name__}: {e}"
        info["kind"] = kind
        return info

    def load(self, kind, model_path):
        import time

        if self.model is not None and self.model_path == model_path:
            return {"loaded": True, "seconds": 0.0, "reused": True}

        started = time.time()
        self.unload()
        if kind != "sam3":
            raise ValueError(f"unsupported model kind: {kind}")
        if not model_path:
            raise ValueError("model path is empty")

        import contextlib
        import io

        import torch
        from sam3.model_builder import build_sam3_image_model

        device = "cuda" if torch.cuda.is_available() else "cpu"
        use_bf16 = device == "cuda"
        # load_from_HF=False：权重一律用用户自备的那个文件，运行期不联网
        # sam3 加载权重时会往 stdout 打 missing keys，stdout 是协议通道，接走转 stderr
        captured = io.StringIO()
        with contextlib.redirect_stdout(captured):
            # 权重先在 CPU 转 bfloat16 再上 GPU：转完才搬，显存里只有一份
            self.model = build_sam3_image_model(
                checkpoint_path=model_path,
                load_from_HF=False,
                enable_inst_interactivity=True,
                device="cpu" if use_bf16 else device,
            )
            if use_bf16:
                _to_bf16(self.model)
                self.model = self.model.to(device)
            from sam3.model.sam3_image_processor import Sam3Processor

            self.processor = Sam3Processor(model=self.model, device=device)
        if use_bf16:
            _align_layer_inputs()
            # transform 末尾写死 float32，出口再降一次才与权重同型
            inner = self.processor.transform
            self.processor.transform = lambda img: inner(img).to(torch.bfloat16)
        noise = captured.getvalue().strip()
        if noise:
            sys.stderr.write(noise + "\n")
            sys.stderr.flush()
        self.kind = kind
        self.model_path = model_path
        self.states.clear()
        return {
            "loaded": True,
            "seconds": round(time.time() - started, 3),
            "device": device,
            "torch": torch.__version__,
        }

    def unload(self):
        self.states.clear()
        self.processor = None
        self.model = None
        self.model_path = None

    def ensure_loaded(self, kind, model_path):
        """分割请求自带权重路径，没载入就地载入，用户不必先点「载入模型」。"""
        if self.model is not None and self.model_path == model_path:
            return
        self.load(kind, model_path)

    def _state(self, image_id, image_path):
        if self.model is None:
            raise RuntimeError("model not loaded")
        state = self.states.get(image_id)
        if state is None:
            from PIL import Image

            with Image.open(image_path) as im:
                image = im.convert("RGB")
            state = self.processor.set_image(image)
            # 只留一张图的 embedding：切图时旧的那张自然被换掉
            self.states = {image_id: state}
        return state

    def embed(self, image_id, image_path):
        state = self._state(image_id, image_path)
        return {
            "imageId": image_id,
            "width": int(state["original_width"]),
            "height": int(state["original_height"]),
        }

    def segment_text(self, image_id, image_path, text, threshold, need_mask):
        """概念短语 → 该概念的全部实例。

        一条提示只认一个概念短语，多个概念要分开问。
        `need_mask` 为假时只回分数与外接框：数个数用不上掩码，摊开再编码纯属白花。
        """
        import numpy as np

        state = self._state(image_id, image_path)
        # 阈值只需在下一次前向里生效；带上 state 会把 grounding 重跑一遍
        self.processor.set_confidence_threshold(float(threshold))
        state = self.processor.set_text_prompt(text, state)
        masks = state.get("masks")
        if masks is None:
            return {"hits": [], "total": 0}
        boxes = state.get("boxes")
        scores = state.get("scores")
        total = int(masks.shape[0])
        masks_np = _to_mask_batch(masks) if need_mask else None
        boxes_np = _to_numpy(boxes) if boxes is not None else None
        scores_np = _to_numpy(scores) if scores is not None else None

        hits = []
        order = np.argsort(-scores_np) if scores_np is not None else np.arange(total)
        for i in order:
            hit = {"score": float(scores_np[i]) if scores_np is not None else 1.0}
            if masks_np is not None:
                hit["mask"] = rle_encode(masks_np[i])
            if boxes_np is not None:
                x0, y0, x1, y1 = [float(v) for v in boxes_np[i]]
                hit["bbox"] = [x0, y0, x1, y1]
            hits.append(hit)
        return {"hits": hits, "total": total}

    def segment_points(self, image_id, image_path, points, multimask, max_instances):
        """点提示出单个实例。points: [[x, y, positive], ...]，像素坐标。"""
        import numpy as np

        state = self._state(image_id, image_path)
        if not points:
            raise ValueError("at least one point is required")
        coords = np.array([[p[0], p[1]] for p in points], dtype=np.float32)
        labels = np.array([1 if p[2] else 0 for p in points], dtype=np.int32)
        masks, iou, _low = self.model.predict_inst(
            state,
            point_coords=coords,
            point_labels=labels,
            multimask_output=bool(multimask),
        )
        masks_np = _to_mask_batch(masks)
        iou_np = _to_numpy(iou).reshape(-1)
        hits = []
        for i in range(min(masks_np.shape[0], max(1, int(max_instances)))):
            ys, xs = np.nonzero(masks_np[i])
            bbox = (
                [float(xs.min()), float(ys.min()), float(xs.max()) + 1, float(ys.max()) + 1]
                if xs.size
                else [0.0, 0.0, 0.0, 0.0]
            )
            hits.append(
                {
                    "score": float(iou_np[i]) if i < iou_np.size else 1.0,
                    "mask": rle_encode(masks_np[i]),
                    "bbox": bbox,
                }
            )
        return {"hits": hits}


ENGINE = Engine()


def handle(req):
    cmd = req.get("cmd")
    kind = req.get("kind", "sam3")
    model_path = req.get("modelPath", "")
    if cmd == "hello":
        _ok(req, {"protocol": PROTOCOL})
    elif cmd == "check":
        _ok(req, ENGINE.check(kind, model_path))
    elif cmd == "load":
        _ok(req, ENGINE.load(kind, model_path))
    elif cmd == "embed":
        ENGINE.ensure_loaded(kind, model_path)
        _ok(req, ENGINE.embed(req["imageId"], req["imagePath"]))
    elif cmd == "segment-text":
        ENGINE.ensure_loaded(kind, model_path)
        _ok(
            req,
            ENGINE.segment_text(
                req["imageId"],
                req["imagePath"],
                req["text"],
                req.get("threshold", 0.5),
                bool(req.get("needMask", True)),
            ),
        )
    elif cmd == "segment-points":
        ENGINE.ensure_loaded(kind, model_path)
        _ok(
            req,
            ENGINE.segment_points(
                req["imageId"],
                req["imagePath"],
                req.get("points", []),
                req.get("multimask", True),
                req.get("maxInstances", POINT_CANDIDATES),
            ),
        )
    elif cmd == "unload":
        ENGINE.unload()
        _ok(req, {"unloaded": True})
    elif cmd == "quit":
        _ok(req, {"bye": True})
        return False
    else:
        _fail(req, "unknownCommand", f"unknown command: {cmd}")
    return True


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as e:  # noqa: BLE001
            _reply({"id": None, "ok": False, "error": {"code": "badRequest", "message": str(e)}})
            continue
        try:
            if not handle(req):
                break
        except Exception as e:  # noqa: BLE001 - 单条请求失败不该带走整个进程
            _fail(req, type(e).__name__, f"{e}")
            traceback.print_exc(file=sys.stderr)


if __name__ == "__main__":
    main()

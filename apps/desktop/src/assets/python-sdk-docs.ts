/**
 * 辅助标注的 viz_sdk 接口说明，按 Markdown 排版，在弹窗里渲染。
 *
 * 代码示例两份逐字符一致，只有说明文字随界面语言换，避免两份教程讲不同的事。
 */
import type { Lang } from '@viz-annotate/types';

const ZH = `# viz_sdk

\`viz_sdk.py\` 放在脚本同目录，\`import\` 即可。

## 接口

- \`parse_args()\` 解析命令行参数：\`args.image\` 是图片路径，\`args.labels\` 是标签名列表，\`args.project_dir\` 是项目目录
- \`submit(results)\` 提交结果，然后退出进程

## 输出格式

每个 dict 都要有 \`label_name\`，其余字段按项目任务类型选一个。坐标一律是原图像素坐标，不是 0~1。

### 检测

\`\`\`python
{"label_name": "person", "bbox": [x1, y1, x2, y2]}
\`\`\`

### 分割

\`\`\`python
{"label_name": "cat", "polygon": [[x1, y1], [x2, y2], ...]}
\`\`\`

### 旋转框

四角点，8 个浮点数：

\`\`\`python
{"label_name": "ship", "obb": [x1, y1, x2, y2, x3, y3, x4, y4]}
\`\`\`

中心点、宽高加弧度角，5 个浮点数：

\`\`\`python
{"label_name": "ship", "obb": [cx, cy, w, h, angle]}
\`\`\`

### 姿态

外接框加关键点。\`conf\` 是该点的置信度 0~1，界面按 0.2 与 0.6 两档折成不可见、遮挡、可见。

\`\`\`python
{"label_name": "person", "bbox": [x1, y1, x2, y2], "keypoints": [[x, y, conf], ...]}
\`\`\`

## 约定

- \`confidence\` 可选，默认 1.0
- \`polygon\` 与 \`bbox\` 可以一起给，落标注时取 \`polygon\`
- 几个字段可以同时返回，后端全部保留，界面按项目任务类型取用那一个

## 完整例子

\`\`\`python
import json

from viz_sdk import parse_args, submit


def detect(image_path, labels):
    return [{"label_name": "person", "bbox": [100, 50, 300, 400]}]


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    submit(detect(args.image, labels))
\`\`\``;

const EN = `# viz_sdk

Put \`viz_sdk.py\` next to your script and \`import\` it.

## API

- \`parse_args()\` reads the command line: \`args.image\` is the image path, \`args.labels\` is the label name list, \`args.project_dir\` is the project directory
- \`submit(results)\` submits the results and exits

## Output format

Every dict needs \`label_name\`; the other fields depend on the project task type. Coordinates are pixels in the original image, never 0~1.

### Detection

\`\`\`python
{"label_name": "person", "bbox": [x1, y1, x2, y2]}
\`\`\`

### Segmentation

\`\`\`python
{"label_name": "cat", "polygon": [[x1, y1], [x2, y2], ...]}
\`\`\`

### Rotated box

Four corners, 8 floats:

\`\`\`python
{"label_name": "ship", "obb": [x1, y1, x2, y2, x3, y3, x4, y4]}
\`\`\`

Or centre, size and an angle in radians, 5 floats:

\`\`\`python
{"label_name": "ship", "obb": [cx, cy, w, h, angle]}
\`\`\`

### Pose

A bounding box plus keypoints. \`conf\` is the keypoint confidence 0~1; the app maps it to hidden, occluded or visible at 0.2 and 0.6.

\`\`\`python
{"label_name": "person", "bbox": [x1, y1, x2, y2], "keypoints": [[x, y, conf], ...]}
\`\`\`

## Conventions

- \`confidence\` is optional and defaults to 1.0
- \`polygon\` and \`bbox\` may both be given; the annotation takes \`polygon\`
- Several fields may be returned at once, the backend keeps all of them and the app picks the one its task type needs

## Complete example

\`\`\`python
import json

from viz_sdk import parse_args, submit


def detect(image_path, labels):
    return [{"label_name": "person", "bbox": [100, 50, 300, 400]}]


if __name__ == "__main__":
    args = parse_args()
    labels = json.loads(args.labels) if isinstance(args.labels, str) else args.labels
    submit(detect(args.image, labels))
\`\`\``;

export function sdkDocs(lang: Lang): string {
  return lang === 'zh-cn' ? ZH : EN;
}

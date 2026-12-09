# 媒体资产

README 引用的横幅、动图与截图都在这里。

| 文件            | 用途            | 状态                        |
| --------------- | --------------- | --------------------------- |
| `hero.svg`      | README 顶部横幅 | 手写矢量，仓库自持          |
| `gallery/*.gif` | 功能动图        | 按下面的规格录制            |
| `gallery/*.png` | 首页截图        | 路径行打码，接入两份 README |

顶部只放横幅，不单独放应用图标。横幅自带准星纹样呼应 `apps/desktop/src-tauri/icons/`
的取景框，图标本身只出现在安装包与窗口里，仓库不留副本。

## hero.svg

- 画布 1280×320，圆角 24。词标与纹样全部矢量。
- 只用 presentation attribute（`fill`、`font-size`），不写 `<style>`、`class`、外部引用与脚本。
  仓库图片经 camo 代理，脚本与外部引用会被剥掉。横幅不做动效，动效归 GIF。
- 描边图形必须显式 `fill="none"`，缺省填黑会盖住折线自身。
- 字体栈 Segoe UI 与 Cascadia Mono，未把文字转成路径，查看者机器缺字体只回退不改形状。
- 颜色取自应用图标：亮端 `#208dfc`、暗端 `#056cf4`。标注配色沿用界面强调色：
  青 `#22d3ee`、绿 `#34d399`、琥珀 `#fbbf24`、紫 `#a78bfa`。
- 改完渲染成 PNG 再看，不要只读代码。msedge 换成你本机路径，输出写到临时目录，
  `--user-data-dir` 指到临时目录，不碰日常浏览器的配置与登录态：

```sh
msedge --headless=new --no-default-browser-check --disable-gpu --hide-scrollbars \
  --user-data-dir="$TMPDIR/edge" --window-size=1280,320 \
  --screenshot="$TMPDIR/hero.png" "file://$PWD/docs/assets/hero.svg"
```

## 动图

| 文件                       | 画面     | 帧数 | 时长 | 体积 | 用在哪         |
| -------------------------- | -------- | ---- | ---- | ---- | -------------- |
| `01-polygon-edit.gif`      | 1234×749 | 141  | 7.1s | 2.0M | 两份共用       |
| `02-obb-rotate-snap.gif`   | 700×477  | 80   | 5.3s | 0.6M | 两份共用       |
| `03-predict-onnx-en.gif`   | 695×719  | 120  | 6.3s | 4.2M | `README.en.md` |
| `03-predict-onnx-zhcn.gif` | 696×720  | 170  | 8.6s | 4.6M | `README.md`    |
| `04-agent-chat-en.gif`     | 1047×821 | 89   | 5.3s | 4.3M | `README.en.md` |
| `04-agent-chat-zhcn.gif`   | 1046×826 | 65   | 5.2s | 3.9M | `README.md`    |
| `06-pose-keypoints.gif`    | 700×477  | 103  | 6.4s | 0.9M | 两份共用       |

命名：画面含界面文字的素材带 `-en` / `-zhcn` 后缀，两份 README 各用一条；只有画布内容的不带后缀，
两份共用。

显示尺寸按统一高度 620 反推宽度。表格自上而下依次 1022、910、600、600、791、786、910；
`04-agent-chat` 两条的重录裁剪尺寸不同，宽高比也不再一致，各按自己的比例反推。

时长逐帧累加 Graphic Control Extension 里的 2 字节延时，单位 1/100 秒。同一工具导出的
帧数与画面显示源帧数可以不同，以结构里的图像描述符个数为准。

验收条件：

- 总时长 6–9 秒。文字停留段要有 1 秒以上，抽帧导出后按录制帧率压时间轴会让总长掉到两秒内。
- 运动段允许密帧，几 cs 一帧是拖拽的正常密度，不必为凑最小延时逐帧改延时。
- 从空底图到第一条标注出现不超过 0.5 秒。README 打开时停在首帧，首帧空转会让读者以为没有内容。
- 末尾留一段最长停帧，让读者读完最终状态。
- 标签名是真实类别名，不出现调试数据命名。
- 不出现个人图片、真实用户名、绝对路径与密钥。个人图片常常在中间几帧，只看首帧查不出来。

## 截图

| 文件            | 画面     | 体积 | 用在哪         |
| --------------- | -------- | ---- | -------------- |
| `home-en.png`   | 1375×900 | 123K | `README.en.md` |
| `home-zhcn.png` | 1375×900 | 135K | `README.md`    |

首页每张项目卡片都显示 imageDir，带 Windows 用户名，绝对路径整行都要打到不可辨认，
文件夹图标与卡片其余部分保持原样。检查方式是把那一行按 6x 最近邻放大后看，缩小预览里
看着糊的字放大后常常还认得出。

`IMG*`、`微信图片_*` 这类本机照片不入镜，公开样例图（`bus.jpg`、`pose.jpg`、`obb.jpg`、
Wikimedia 的金字塔照片）可以。

## 不收录

缩放框选、云同步推拉、主题与面板布局这几项界面不做动图。README 只演示画布与 Agent，
其余留给使用者自己在应用里发现。

## 录制规格

- 应用窗口 1280×800，暗色主题，与横幅底色一致。裁剪区域按内容选，各条画面尺寸可以不同，
  README 里按统一显示高度对齐。
- 光标可见，画布类操作没有指针读不出意图。
- 界面语言相关的素材中英各录一遍，只有画布内容的录一遍。
- 演示图只用公开样例：Ultralytics 的 `bus.jpg`、`pose.jpg`、`obb.jpg`，加一张 Wikimedia 的
  金字塔照片（本机文件名 `seg-demo.jpg`）。相机与聊天工具生成的文件（`IMG*`、`微信图片_*`）
  不入镜。
- 画面里不出现可读的本机绝对路径。首页每张项目卡片都显示 imageDir，带 Windows 用户名，
  按「截图」一节整行打码；画布动图里没有这行文字，不受影响。
- ScreenToGif：框选窗口区域录制，逐帧删冗余帧，导出带优化。
- 或 OBS / Xbox Game Bar 录 MP4 再转：

```sh
ffmpeg -i in.mp4 -vf "fps=15,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" out.gif
gifsicle -O3 --lossy=60 out.gif -o out.gif
```

## 提交前检查

帧抽检。GDI+ 的 `SelectActiveFrame` 只给出该帧自身的差分块，单独绘制会得到残缺或全透明的图，
必须从第 0 帧顺序重放到目标帧。中帧与末帧各看一张：

```powershell
Add-Type -AssemblyName System.Drawing
function Get-GifFrame($path, $index, $out) {
    $img = [System.Drawing.Image]::FromFile($path)
    $dim = New-Object System.Drawing.Imaging.FrameDimension $img.FrameDimensionsList[0]
    $dst = New-Object System.Drawing.Bitmap $img.Width, $img.Height
    $g = [System.Drawing.Graphics]::FromImage($dst)
    for ($k = 0; $k -le $index; $k++) {
        $null = $img.SelectActiveFrame($dim, $k)
        $g.DrawImage($img, 0, 0, $img.Width, $img.Height)
    }
    $g.Dispose(); $img.Dispose()
    $dst.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $dst.Dispose()
}
Get-GifFrame 'docs/assets/gallery/04-agent-chat-zhcn.gif' 29 "$env:TEMP\frame.png"
```

`GetFrameCount` 给帧数，`Width` 与 `Height` 给尺寸，填清单用这两个值。

浏览器解码。无头浏览器打开一页放全部素材截图确认，`img` 设 `display:block`：行内排会因标签间
空白换行，多出的那张被视口裁掉，看起来像解码失败。

二进制属性。`.gitattributes` 的 `*.gif binary` 与 `*.png binary` 保留。默认规则
`* text=auto eol=lf` 按首 8000 字节内是否存在 NUL 判断二进制，判成文本就做行尾转换，GIF 损坏后
本地仍可能显示、GitHub 上是空白。确认入库字节与磁盘一致：

```sh
git add docs/assets
for f in docs/assets/gallery/*.gif; do
  git cat-file blob ":$f" | cmp -s - "$f" && echo "OK $f" || echo "MANGLED $f"
done
git reset
```

GitHub 侧。README 用相对路径引图，公开分支不剥离 `docs/`，默认分支 `main` 上的 README 直接出图。
GIF 经 camo 按原文件下发，自动播放。

## README 引用写法

一条一段。小标题加粗，句末标点放在加粗之外，用全角冒号引出正文：

```markdown
**Agent 对话式标注**：自然语言提需求，工具调用、思考过程、审计日志与回滚点都在同一个面板。

<p align="center"><img src="docs/assets/gallery/04-agent-chat-zhcn.gif" alt="Agent 对话式标注" width="812"></p>
```

`。**汉字` 不成立。CommonMark 规定紧跟标点的闭合分隔符后面必须是空白或标点才算
right-flanking，否则整段加粗退化成字面星号，GitHub 与 VSCode 表现一致。英文文案因为
句号后本来带空格，不受影响。

中英两份的段落顺序、图片尺寸与语言后缀对应一致，只有文案各自翻译。

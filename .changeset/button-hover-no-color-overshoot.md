---
'@viz-annotate/ui': patch
---

按钮悬停不再闪一下

`buttonVariants` 的基线用 `transition-all ... ease-spring`，而弹簧曲线
`cubic-bezier(0.34, 1.56, 0.64, 1)` 会越过终点再回落，于是它同样作用在颜色上：
从透明跳到 `bg-hover` 的那 150ms 里，实测明度先冲到 0.296 再落回 0.27，看上去像
两种悬停样式前后闪过。

基线改成 `ease-standard`，弹簧只留在 `active:ease-spring`。按下的位移与缩放仍要回弹，
颜色不再过冲。所有变体共用这条基线，所以修一处即全部生效。

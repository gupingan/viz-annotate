---
layout: home

hero:
  name: viz-annotate
  text: Canvas Engine
  tagline: 高性能 2D Canvas 引擎，专为标注工具打造
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: API 参考
      link: /api/stage

features:
  - icon: 🏗️
    title: 场景图架构
    details: Stage → Layer → Group → Shape 层级结构，变换缓存 + 脏标记级联，双画布渲染 + 命中检测
  - icon: 🛠️
    title: 14 种内置工具
    details: 指针/矩形/圆/椭圆/多边形/折线/OBB/文本/数字标/骨骼标等，支持自定义工具扩展
  - icon: ↩️
    title: 完整撤销重做
    details: Command Pattern，11 种命令类型，自动检测形状创建，Ctrl+Z/Ctrl+Shift+Z
  - icon: 📐
    title: 对齐与吸附
    details: 8 种对齐/分布模式，网格 + 形状边缘吸附，实时参考线
  - icon: 📤
    title: 序列化与导出
    details: ShapeSerializer 注册表模式，JSON round-trip，toDataURL/toBlob 图片导出
  - icon: ⌨️
    title: 可配置快捷键
    details: Action-Centric 设计，per-action 作用域，工具激活自动注册/注销
---

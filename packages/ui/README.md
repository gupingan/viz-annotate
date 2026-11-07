# @viz-annotate/ui

Viz-Annotate 项目内部组件库，基于 **Reka UI**（原 Radix Vue）构建无交互逻辑的无障碍原语，使用 **Tailwind CSS** + **class-variance-authority (CVA)** 管理样式变体。

## 技术栈

| 层级     | 技术                                                                      |
| -------- | ------------------------------------------------------------------------- |
| 无头原语 | [Reka UI](https://reka-ui.com/) (SwitchRoot, DialogRoot, SelectRoot, ...) |
| 样式方案 | Tailwind CSS v3                                                           |
| 变体管理 | `class-variance-authority` (CVA)                                          |
| 类名合并 | `cn()` = `tailwind-merge(clsx(...))`，来自 `@viz-annotate/utils`          |
| 图标库   | `@lucide/vue`                                                             |

## 通用约定

- 所有组件通过 `data-slot` 属性标记自身角色，便于父子组件间样式联动（如 `has-[[data-slot=card-footer]]:pb-0`）。
- 所有组件均接受 `class` prop，内部通过 `cn()` 与默认样式合并，允许外部覆盖。
- 弹出层类组件（Dialog、Select、Popover 等）通过 `#app` Portal 渲染。
- 基于 Reka UI 的组件使用 `useForwardPropsEmits` 透传原语的全部 Props 和 Emits。
- 入口文件：`packages/ui/src/index.ts`，所有组件均从此处统一导出。

---

## 目录

1. [Alert](#1-alert) — 行内提示条
2. [AlertDialog](#2-alertdialog) — 警告确认对话框
3. [Badge](#3-badge) — 内联徽章
4. [Button](#4-button) — 按钮
5. [Card](#5-card) — 卡片容器
6. [Collapsible](#6-collapsible) — 折叠面板
7. [Command](#7-command) — 命令面板
8. [Dialog](#8-dialog) — 通用对话框
9. [DropdownMenu](#9-dropdownmenu) — 下拉菜单
10. [Empty](#10-empty) — 空状态占位
11. [HoverCard](#11-hovercard) — 悬停卡片
12. [Input](#12-input) — 文本输入框
13. [InputGroup](#13-inputgroup) — 复合输入框组
14. [Kbd](#14-kbd) — 键盘快捷键指示
15. [Label](#15-label) — 表单标签
16. [Popover](#16-popover) — 弹出框
17. [ScrollArea](#17-scrollarea) — 自定义滚动区域
18. [Select](#18-select) — 下拉选择器
19. [Separator](#19-separator) — 分隔线
20. [Sheet](#20-sheet) — 侧边抽屉面板
21. [Skeleton](#21-skeleton) — 骨架屏占位
22. [Slider](#22-slider) — 滑块
23. [Sonner (Toaster)](#23-sonner-toaster) — Toast 通知
24. [Spinner](#24-spinner) — 加载旋转器
25. [Switch](#25-switch) — 开关切换
26. [Tabs](#26-tabs) — 选项卡
27. [Textarea](#27-textarea) — 多行文本域
28. [ThemePreview](#28-themepreview) — 主题预览卡片
29. [Toggle](#29-toggle) — 切换按钮
30. [ToggleGroup](#30-togglegroup) — 切换按钮组
31. [Tooltip](#31-tooltip) — 工具提示
32. [NumberField](#32-numberfield) — 数字输入框
33. [ColorPicker](#33-colorpicker) — 取色器
34. [Checkbox](#34-checkbox) — 复选框

---

## 1. Alert

行内提示条，用于展示通知、警告或错误信息。

**典型场景：** 表单提交失败提示、系统通知、操作结果反馈。

### 子组件

| 组件               | 说明                                                              |
| ------------------ | ----------------------------------------------------------------- |
| `Alert`            | 根容器，`role="alert"`，当内部有 SVG 图标时自动切换为两列网格布局 |
| `AlertTitle`       | 标题文字，`font-heading`，中等字重                                |
| `AlertDescription` | 描述文字，弱化前景色，支持 `<a>` 链接带下划线样式                 |
| `AlertAction`      | 操作区域，绝对定位于右上角                                        |

### Alert Props

| 属性      | 类型                         | 默认值      | 说明                               |
| --------- | ---------------------------- | ----------- | ---------------------------------- |
| `variant` | `'default' \| 'destructive'` | `'default'` | 样式变体。`destructive` 为红色主题 |
| `class`   | `HTMLAttributes['class']`    | —           | 自定义类名                         |

### 基础用法

```vue
<template>
  <Alert>
    <AlertTitle>操作成功</AlertTitle>
    <AlertDescription>文件已保存至本地。</AlertDescription>
  </Alert>
</template>
```

```vue
<template>
  <Alert variant="destructive">
    <AlertAction><Button size="xs">重试</Button></AlertAction>
    <AlertTitle>上传失败</AlertTitle>
    <AlertDescription>网络连接中断，请重试。</AlertDescription>
  </Alert>
</template>
```

---

## 2. AlertDialog

需要用户确认的阻断式对话框，不可通过点击蒙版关闭（与 Dialog 不同）。自带确认和取消按钮。

**典型场景：** 删除确认、不可逆操作的二次确认、重要提示。

### 子组件

| 组件                     | 说明                                                   |
| ------------------------ | ------------------------------------------------------ |
| `AlertDialog`            | 根容器，透传 Reka UI `AlertDialogRoot` 的 Props/Emits  |
| `AlertDialogTrigger`     | 触发器                                                 |
| `AlertDialogContent`     | 内容面板，Portal 渲染至 `#app`，带蒙版和动画           |
| `AlertDialogHeader`      | 头部区域，当含 `AlertDialogMedia` 时自动调整网格布局   |
| `AlertDialogMedia`       | 图标/媒体容器，40×40px，圆角，弱化背景                 |
| `AlertDialogTitle`       | 标题                                                   |
| `AlertDialogDescription` | 描述文字，弱化前景色，支持链接                         |
| `AlertDialogFooter`      | 底部区域，含确认/取消按钮                              |
| `AlertDialogAction`      | 确认按钮，复用 Button 变体（默认 `variant="default"`） |
| `AlertDialogCancel`      | 取消按钮，复用 Button 变体（默认 `variant="outline"`） |

### AlertDialogContent Props

| 属性    | 类型                      | 默认值      | 说明                                                    |
| ------- | ------------------------- | ----------- | ------------------------------------------------------- |
| `size`  | `'default' \| 'sm'`       | `'default'` | 内容面板尺寸。`sm` 为更紧凑布局（底部按钮变为网格排列） |
| `class` | `HTMLAttributes['class']` | —           | 自定义类名                                              |

### AlertDialogContent Emits

| 事件                 | 参数                               | 说明                   |
| -------------------- | ---------------------------------- | ---------------------- |
| `openAutoFocus`      | `(event: Event)`                   | 打开时自动聚焦触发     |
| `closeAutoFocus`     | `(event: Event)`                   | 关闭时自动聚焦触发     |
| `escapeKeyDown`      | `(event: KeyboardEvent)`           | 按下 Escape 键时触发   |
| `pointerDownOutside` | `(event: PointerDownOutsideEvent)` | 在内容外按下指针时触发 |

### AlertDialogAction / AlertDialogCancel Props

| 属性      | 类型                        | 默认值                                    | 说明         |
| --------- | --------------------------- | ----------------------------------------- | ------------ |
| `variant` | `ButtonVariants['variant']` | Action: `'default'` / Cancel: `'outline'` | 按钮样式变体 |
| `size`    | `ButtonVariants['size']`    | `'default'`                               | 按钮尺寸     |

### 基础用法

```vue
<template>
  <AlertDialog>
    <AlertDialogTrigger as-child>
      <Button variant="destructive">删除项目</Button>
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogMedia><Trash2Icon /></AlertDialogMedia>
        <AlertDialogTitle>确认删除？</AlertDialogTitle>
        <AlertDialogDescription>
          此操作无法撤销，项目的所有数据将被永久删除。
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>取消</AlertDialogCancel>
        <AlertDialogAction @click="handleDelete">确认删除</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
```

---

## 3. Badge

内联徽章/标签组件，用于状态标识、分类标签等。

**典型场景：** 状态标签（"进行中"、"已完成"）、计数标记、分类标识。

### Props

| 属性      | 类型                                                                          | 默认值      | 说明                         |
| --------- | ----------------------------------------------------------------------------- | ----------- | ---------------------------- |
| `variant` | `'default' \| 'secondary' \| 'destructive' \| 'outline' \| 'ghost' \| 'link'` | `'default'` | 样式变体                     |
| `as`      | `string`                                                                      | `'span'`    | 渲染元素类型                 |
| `asChild` | `boolean`                                                                     | `false`     | 插槽模式，将样式传递给子元素 |
| `class`   | `HTMLAttributes['class']`                                                     | —           | 自定义类名                   |

### 变体说明

| variant       | 视觉表现                       |
| ------------- | ------------------------------ |
| `default`     | 主色背景，白色文字             |
| `secondary`   | 次要色背景                     |
| `destructive` | 红色主题，用于错误/警告        |
| `outline`     | 透明背景，带边框               |
| `ghost`       | 透明背景，hover 时显示弱化背景 |
| `link`        | 主色文字，hover 时显示下划线   |

### 基础用法

```vue
<template>
  <Badge>默认</Badge>
  <Badge variant="secondary">次要</Badge>
  <Badge variant="destructive">错误</Badge>
  <Badge variant="outline">轮廓</Badge>
</template>
```

当 Badge 渲染为 `<a>` 标签时（`as="a"`），部分变体会在 hover 时显示背景色变化。

---

## 4. Button

通用按钮组件，支持多种样式变体和尺寸。

**典型场景：** 表单提交、操作触发、导航链接、图标按钮。

### Props

| 属性      | 类型                                                                                 | 默认值      | 说明                                    |
| --------- | ------------------------------------------------------------------------------------ | ----------- | --------------------------------------- |
| `variant` | `'default' \| 'outline' \| 'secondary' \| 'ghost' \| 'destructive' \| 'link'`        | `'default'` | 样式变体                                |
| `size`    | `'default' \| 'xs' \| 'sm' \| 'lg' \| 'icon' \| 'icon-xs' \| 'icon-sm' \| 'icon-lg'` | `'default'` | 按钮尺寸                                |
| `as`      | `string`                                                                             | `'button'`  | 渲染元素类型。可设为 `'a'` 变为链接样式 |
| `asChild` | `boolean`                                                                            | `false`     | 插槽模式，将按钮样式传递给子元素        |
| `class`   | `HTMLAttributes['class']`                                                            | —           | 自定义类名                              |

### 变体说明

| variant       | 视觉表现                               |
| ------------- | -------------------------------------- |
| `default`     | 主色背景，白色文字                     |
| `outline`     | 透明背景，细边框，hover 时显示弱化背景 |
| `secondary`   | 次要色背景                             |
| `ghost`       | 无背景，hover 时显示弱化背景           |
| `destructive` | 红色主题，用于危险操作                 |
| `link`        | 主色文字，hover 时显示下划线           |

### 尺寸说明

| size                                       | 高度         | 用途                           |
| ------------------------------------------ | ------------ | ------------------------------ |
| `xs`                                       | 24px (h-6)   | 紧凑型按钮，常用于表格行内操作 |
| `sm`                                       | 28px (h-7)   | 小按钮，用于工具栏、紧凑布局   |
| `default`                                  | 32px (h-8)   | 标准按钮                       |
| `lg`                                       | 36px (h-9)   | 大按钮，用于重点操作           |
| `icon` / `icon-xs` / `icon-sm` / `icon-lg` | 同上对应高度 | 纯图标按钮（正方形）           |

### 基础用法

```vue
<template>
  <Button>默认按钮</Button>
  <Button variant="outline">轮廓按钮</Button>
  <Button variant="ghost" size="sm">小幽灵按钮</Button>
  <Button variant="destructive">删除</Button>
  <Button size="icon"><SettingsIcon /></Button>
</template>
```

### 状态说明

- **Focus Visible：** 显示聚焦环（ring）
- **Disabled：** 半透明，禁止交互
- **Active（无弹出菜单）：** 轻微下移 1px，提供按压反馈
- **aria-expanded：** outline/secondary/ghost 变体在展开状态下显示背景色

---

## 5. Card

卡片容器组件，用于信息分组展示。

**典型场景：** 内容卡片、设置面板、列表项、数据展示块。

### 子组件

| 组件              | 说明                                              |
| ----------------- | ------------------------------------------------- |
| `Card`            | 根容器，圆角边框，flex 纵向排列，支持 `size` prop |
| `CardHeader`      | 头部区域，使用 CSS Grid 自适应布局                |
| `CardTitle`       | 标题，`font-heading`，中等字重                    |
| `CardDescription` | 描述文字，弱化前景色                              |
| `CardContent`     | 内容区域，带水平内边距                            |
| `CardFooter`      | 底部区域，弱化背景，顶部分隔线                    |
| `CardAction`      | 操作区域，网格定位在头部右侧                      |

### Card Props

| 属性    | 类型                      | 默认值      | 说明                       |
| ------- | ------------------------- | ----------- | -------------------------- |
| `size`  | `'default' \| 'sm'`       | `'default'` | 紧凑模式，减少内边距和间距 |
| `class` | `HTMLAttributes['class']` | —           | 自定义类名                 |

### 布局特性

- 当首子元素为 `<img>` 时，自动取消顶部内边距，图片圆角对齐卡片顶部。
- 当包含 `CardFooter` 时，自动取消底部内边距。
- 当包含 `CardAction` 时，`CardHeader` 自动切换为两列网格布局，`CardAction` 位于右侧。
- 当包含 `CardDescription` 时，`CardHeader` 自动切换为两行网格布局。

### 基础用法

```vue
<template>
  <Card>
    <CardHeader>
      <CardTitle>项目设置</CardTitle>
      <CardDescription>配置项目的各项参数。</CardDescription>
      <CardAction>
        <Button size="icon-xs" variant="ghost"><SettingsIcon /></Button>
      </CardAction>
    </CardHeader>
    <CardContent>
      <!-- 内容 -->
    </CardContent>
    <CardFooter>
      <Button size="sm">保存</Button>
    </CardFooter>
  </Card>
</template>
```

```vue
<!-- 紧凑模式 -->
<template>
  <Card size="sm">
    <CardHeader>
      <CardTitle>紧凑卡片</CardTitle>
    </CardHeader>
    <CardContent>内容</CardContent>
  </Card>
</template>
```

---

## 6. Collapsible

可折叠/展开的内容区域。

**典型场景：** 可收起的设置项、FAQ 展开/折叠、侧边栏分组折叠。

### 子组件

| 组件                 | 说明                                                  |
| -------------------- | ----------------------------------------------------- |
| `Collapsible`        | 根容器，透传 Reka UI `CollapsibleRoot` 的 Props/Emits |
| `CollapsibleTrigger` | 触发器，点击切换展开/折叠                             |
| `CollapsibleContent` | 折叠内容，使用 Reka UI 内置展开/折叠动画              |

### Collapsible Emits

| 事件          | 参数               | 说明                    |
| ------------- | ------------------ | ----------------------- |
| `update:open` | `(value: boolean)` | 展开/折叠状态变化时触发 |

### 基础用法

```vue
<template>
  <Collapsible v-model:open="isOpen">
    <CollapsibleTrigger as-child>
      <Button variant="ghost">展开详情</Button>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <div class="p-4">折叠的内容...</div>
    </CollapsibleContent>
  </Collapsible>
</template>
```

---

## 7. Command

命令面板组件，内置搜索过滤功能。基于 Reka UI `ListboxRoot`。

**典型场景：** 全局搜索、命令执行器、可搜索的选项列表、快捷操作面板（类似 VS Code 的 `Ctrl+P`）。

### 子组件

| 组件               | 说明                                           |
| ------------------ | ---------------------------------------------- |
| `Command`          | 根容器，管理过滤状态和项目注册                 |
| `CommandDialog`    | 将 Command 包装在 Dialog 中，顶部定位          |
| `CommandInput`     | 搜索输入框，带搜索图标                         |
| `CommandList`      | 可滚动列表容器                                 |
| `CommandGroup`     | 选项分组，搜索时无匹配项则自动隐藏             |
| `CommandItem`      | 选项项，搜索时无匹配则自动隐藏，选中后重置搜索 |
| `CommandEmpty`     | 搜索无结果时显示的空状态                       |
| `CommandSeparator` | 分组间的水平分隔线                             |
| `CommandShortcut`  | 快捷键文字，右对齐                             |

### CommandDialog Props

| 属性              | 类型      | 默认值                             | 说明                           |
| ----------------- | --------- | ---------------------------------- | ------------------------------ |
| `title`           | `string`  | `'Command Palette'`                | 无障碍标题（仅屏幕阅读器可见） |
| `description`     | `string`  | `'Search for a command to run...'` | 无障碍描述                     |
| `showCloseButton` | `boolean` | `false`                            | 是否显示关闭按钮               |

### Command Emits

| 事件                | 参数              | 说明             |
| ------------------- | ----------------- | ---------------- |
| `update:modelValue` | `(value: string)` | 选中项变化时触发 |

### CommandDialog Emits

| 事件          | 参数               | 说明                          |
| ------------- | ------------------ | ----------------------------- |
| `update:open` | `(value: boolean)` | 对话框开启/关闭状态变化时触发 |

### CommandItem Emits

| 事件     | 参数                                     | 说明             |
| -------- | ---------------------------------------- | ---------------- |
| `select` | `(event: ListboxItemEmits['select'][0])` | 选项被选中时触发 |

### 基础用法

```vue
<template>
  <CommandDialog v-model:open="showCommand">
    <CommandInput placeholder="输入命令..." />
    <CommandList>
      <CommandEmpty>没有找到匹配的命令</CommandEmpty>
      <CommandGroup heading="文件操作">
        <CommandItem @select="handleNew">新建文件</CommandItem>
        <CommandItem @select="handleOpen">打开文件</CommandItem>
        <CommandItem @select="handleSave">保存文件</CommandItem>
      </CommandGroup>
      <CommandSeparator />
      <CommandGroup heading="编辑">
        <CommandItem @select="handleUndo">
          撤销
          <CommandShortcut>Ctrl+Z</CommandShortcut>
        </CommandItem>
      </CommandGroup>
    </CommandList>
  </CommandDialog>
</template>
```

也可以不使用 Dialog 包装，直接使用 Command：

```vue
<template>
  <Command>
    <CommandInput />
    <CommandList>
      <CommandItem>选项 1</CommandItem>
      <CommandItem>选项 2</CommandItem>
    </CommandList>
  </Command>
</template>
```

---

## 8. Dialog

通用模态对话框，支持通过点击蒙版或关闭按钮关闭。

**典型场景：** 表单弹窗、内容详情展示、设置面板、多步骤操作。

### 子组件

| 组件                  | 说明                                             |
| --------------------- | ------------------------------------------------ |
| `Dialog`              | 根容器，透传 Reka UI `DialogRoot` 的 Props/Emits |
| `DialogTrigger`       | 触发器                                           |
| `DialogContent`       | 内容面板，Portal 渲染至 `#app`，带蒙版和动画     |
| `DialogOverlay`       | 蒙版层（已内置于 DialogContent）                 |
| `DialogScrollContent` | 可滚动的内容变体，当内容过长时使用               |
| `DialogHeader`        | 头部区域，flex 纵向排列                          |
| `DialogTitle`         | 标题                                             |
| `DialogDescription`   | 描述文字，弱化前景色，支持链接                   |
| `DialogFooter`        | 底部区域，弱化背景，移动端纵向排列               |
| `DialogClose`         | 关闭触发器                                       |

### DialogContent Props

| 属性                  | 类型                      | 默认值  | 说明                        |
| --------------------- | ------------------------- | ------- | --------------------------- |
| `showCloseButton`     | `boolean`                 | `true`  | 是否显示右上角关闭按钮（X） |
| `closeOnOutsideClick` | `boolean`                 | `false` | 是否允许点击蒙版关闭        |
| `class`               | `HTMLAttributes['class']` | —       | 自定义类名                  |

### Dialog Emits

| 事件          | 参数               | 说明                          |
| ------------- | ------------------ | ----------------------------- |
| `update:open` | `(value: boolean)` | 对话框开启/关闭状态变化时触发 |

### DialogContent Emits

| 事件                 | 参数                               | 说明                   |
| -------------------- | ---------------------------------- | ---------------------- |
| `openAutoFocus`      | `(event: Event)`                   | 打开时自动聚焦触发     |
| `closeAutoFocus`     | `(event: Event)`                   | 关闭时自动聚焦触发     |
| `escapeKeyDown`      | `(event: KeyboardEvent)`           | 按下 Escape 键时触发   |
| `pointerDownOutside` | `(event: PointerDownOutsideEvent)` | 在内容外按下指针时触发 |
| `interactOutside`    | `(event: InteractOutsideEvent)`    | 在内容外发生交互时触发 |

### DialogFooter Props

| 属性              | 类型      | 默认值  | 说明                       |
| ----------------- | --------- | ------- | -------------------------- |
| `showCloseButton` | `boolean` | `false` | 是否在底部显示 "关闭" 按钮 |

### 基础用法

```vue
<template>
  <Dialog v-model:open="showDialog">
    <DialogTrigger as-child>
      <Button>打开对话框</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>编辑信息</DialogTitle>
        <DialogDescription>修改以下内容后点击保存。</DialogDescription>
      </DialogHeader>
      <!-- 表单内容 -->
      <DialogFooter>
        <Button @click="handleSave">保存</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
```

```vue
<!-- 可滚动内容变体 -->
<template>
  <Dialog>
    <DialogTrigger as-child><Button>查看长内容</Button></DialogTrigger>
    <DialogScrollContent>
      <DialogHeader>
        <DialogTitle>详细说明</DialogTitle>
      </DialogHeader>
      <!-- 很长的内容 -->
    </DialogScrollContent>
  </Dialog>
</template>
```

---

## 9. DropdownMenu

右键/点击弹出的下拉菜单，支持嵌套子菜单、单选/复选项。

**典型场景：** 右键菜单、操作按钮的下拉选项、上下文操作列表。

### 子组件

| 组件                       | 说明                                       |
| -------------------------- | ------------------------------------------ |
| `DropdownMenu`             | 根容器                                     |
| `DropdownMenuTrigger`      | 触发器                                     |
| `DropdownMenuContent`      | 菜单内容面板                               |
| `DropdownMenuGroup`        | 菜单分组                                   |
| `DropdownMenuLabel`        | 分组标签（xs 字体，弱化前景色）            |
| `DropdownMenuItem`         | 菜单项，支持 `inset` 和 `destructive` 变体 |
| `DropdownMenuCheckboxItem` | 复选框菜单项，右侧显示勾选图标             |
| `DropdownMenuRadioGroup`   | 单选组容器                                 |
| `DropdownMenuRadioItem`    | 单选菜单项，右侧显示勾选图标               |
| `DropdownMenuSub`          | 子菜单容器                                 |
| `DropdownMenuSubTrigger`   | 子菜单触发器（右侧显示箭头图标）           |
| `DropdownMenuSubContent`   | 子菜单内容面板                             |
| `DropdownMenuSeparator`    | 水平分隔线                                 |
| `DropdownMenuShortcut`     | 快捷键文字（右对齐，等宽间距）             |
| `DropdownMenuPortal`       | Portal 容器（直接从 reka-ui 导出）         |

### DropdownMenuItem Props

| 属性      | 类型                         | 默认值      | 说明                         |
| --------- | ---------------------------- | ----------- | ---------------------------- |
| `inset`   | `boolean`                    | `false`     | 左侧缩进（与含图标的项对齐） |
| `variant` | `'default' \| 'destructive'` | `'default'` | `destructive` 为红色主题     |

### DropdownMenu Emits

| 事件          | 参数               | 说明                        |
| ------------- | ------------------ | --------------------------- |
| `update:open` | `(value: boolean)` | 菜单开启/关闭状态变化时触发 |

### 基础用法

```vue
<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon"><MoreVerticalIcon /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent>
      <DropdownMenuLabel>操作</DropdownMenuLabel>
      <DropdownMenuItem @click="handleEdit">
        <PencilIcon /> 编辑
        <DropdownShortcut>Ctrl+E</DropdownShortcut>
      </DropdownMenuItem>
      <DropdownMenuCheckboxItem v-model:checked="showGrid"> 显示网格 </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>更多操作</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuItem>导出</DropdownMenuItem>
          <DropdownMenuItem>分享</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" @click="handleDelete">
        <TrashIcon /> 删除
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
```

---

## 10. Empty

空状态占位组件，用于无数据时展示提示信息。

**典型场景：** 列表为空、搜索无结果、首次使用引导。

### 子组件

| 组件               | 说明                           |
| ------------------ | ------------------------------ |
| `Empty`            | 根容器，居中布局，虚线边框     |
| `EmptyHeader`      | 头部区域，居中排列             |
| `EmptyMedia`       | 图标/媒体区域                  |
| `EmptyTitle`       | 标题                           |
| `EmptyContent`     | 内容区域，用于放置操作按钮     |
| `EmptyDescription` | 描述文字，弱化前景色，支持链接 |

### EmptyMedia Props

| 属性      | 类型                  | 默认值      | 说明                                       |
| --------- | --------------------- | ----------- | ------------------------------------------ |
| `variant` | `'default' \| 'icon'` | `'default'` | `icon` 变体显示为 32×32 的圆角弱化背景容器 |

### 基础用法

```vue
<template>
  <Empty>
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <InboxIcon />
      </EmptyMedia>
      <EmptyTitle>暂无数据</EmptyTitle>
    </EmptyHeader>
    <EmptyContent>
      <EmptyDescription>还没有任何项目，点击下方按钮创建。</EmptyDescription>
      <Button size="sm">新建项目</Button>
    </EmptyContent>
  </Empty>
</template>
```

---

## 11. HoverCard

鼠标悬停时弹出的信息卡片。

**典型场景：** 用户头像悬停显示详情、链接预览、提示性信息展示。

### 子组件

| 组件               | 说明                                                |
| ------------------ | --------------------------------------------------- |
| `HoverCard`        | 根容器，透传 Reka UI `HoverCardRoot` 的 Props/Emits |
| `HoverCardTrigger` | 触发器（鼠标悬停时触发）                            |
| `HoverCardContent` | 弹出内容面板，Portal 渲染，宽度 w-64                |

### HoverCardContent Props

| 属性         | 类型                      | 默认值     | 说明               |
| ------------ | ------------------------- | ---------- | ------------------ |
| `align`      | `string`                  | `'center'` | 对齐方式           |
| `sideOffset` | `number`                  | `4`        | 距离触发器的偏移量 |
| `class`      | `HTMLAttributes['class']` | —          | 自定义类名         |

### HoverCard Emits

| 事件          | 参数               | 说明                        |
| ------------- | ------------------ | --------------------------- |
| `update:open` | `(value: boolean)` | 卡片开启/关闭状态变化时触发 |

### 基础用法

```vue
<template>
  <HoverCard>
    <HoverCardTrigger as-child>
      <a href="/user/1">@用户名</a>
    </HoverCardTrigger>
    <HoverCardContent>
      <div class="flex gap-4">
        <Avatar src="..." />
        <div>
          <p class="font-medium">用户名</p>
          <p class="text-muted-foreground text-sm">前端开发者</p>
        </div>
      </div>
    </HoverCardContent>
  </HoverCard>
</template>
```

---

## 12. Input

标准文本输入框，支持 `v-model` 双向绑定。

**典型场景：** 表单输入、搜索框、配置项输入。

### Props

| 属性           | 类型                      | 默认值 | 说明              |
| -------------- | ------------------------- | ------ | ----------------- |
| `modelValue`   | `string \| number`        | —      | 绑定值（v-model） |
| `defaultValue` | `string \| number`        | —      | 初始值            |
| `class`        | `HTMLAttributes['class']` | —      | 自定义类名        |

### Emits

| 事件                | 参数              | 说明         |
| ------------------- | ----------------- | ------------ |
| `update:modelValue` | `(value: string)` | 值变化时触发 |

### 样式说明

- 高度 h-8，圆角 rounded-lg，带边框
- 支持 `file` 类型输入的样式适配
- `:focus-visible` 显示聚焦环
- `:disabled` 半透明，禁止交互
- `aria-invalid` 红色边框+环

### 基础用法

```vue
<template>
  <Input v-model="name" placeholder="请输入名称" />
  <Input type="file" accept="image/*" />
  <Input disabled value="禁用状态" />
</template>
```

---

## 13. InputGroup

复合输入框组，将输入框与前置/后置附加内容组合为一个整体。

**典型场景：** 带图标的搜索框、带单位的数值输入、带按钮的输入框。

### 子组件

| 组件                 | 说明                                                        |
| -------------------- | ----------------------------------------------------------- |
| `InputGroup`         | 容器，统一管理边框、聚焦环、禁用状态                        |
| `InputGroupAddon`    | 附加区域（前置/后置/顶部/底部），点击时聚焦内部输入框       |
| `InputGroupInput`    | 内嵌输入框（已移除独立边框/聚焦环，由 InputGroup 统一管理） |
| `InputGroupTextarea` | 内嵌文本域（同上）                                          |
| `InputGroupText`     | 静态文本标签                                                |
| `InputGroupButton`   | 内嵌按钮                                                    |

### InputGroupAddon Props

| 属性    | 类型                                                             | 默认值           | 说明                                                                                                         |
| ------- | ---------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `align` | `'inline-start' \| 'inline-end' \| 'block-start' \| 'block-end'` | `'inline-start'` | 附加内容的位置。`inline-start` 为左侧前缀，`inline-end` 为右侧后缀，`block-start` 为顶部，`block-end` 为底部 |

### InputGroupButton Props

| 属性      | 类型                                     | 默认值    | 说明         |
| --------- | ---------------------------------------- | --------- | ------------ |
| `variant` | `ButtonVariants['variant']`              | `'ghost'` | 按钮样式变体 |
| `size`    | `'xs' \| 'sm' \| 'icon-xs' \| 'icon-sm'` | `'xs'`    | 按钮尺寸     |

### 基础用法

```vue
<template>
  <!-- 带搜索图标的输入框 -->
  <InputGroup>
    <InputGroupAddon>
      <SearchIcon class="text-muted-foreground" />
    </InputGroupAddon>
    <InputGroupInput v-model="query" placeholder="搜索..." />
  </InputGroup>

  <!-- 带后置按钮的输入框 -->
  <InputGroup>
    <InputGroupInput v-model="url" placeholder="输入 URL" />
    <InputGroupAddon align="inline-end">
      <InputGroupButton @click="handlePaste">粘贴</InputGroupButton>
    </InputGroupAddon>
  </InputGroup>

  <!-- 带顶部标签的输入框 -->
  <InputGroup>
    <InputGroupAddon align="block-start">
      <InputGroupText>标签</InputGroupText>
    </InputGroupAddon>
    <InputGroupInput v-model="value" />
  </InputGroup>
</template>
```

---

## 14. Kbd

键盘快捷键指示组件，渲染为 `<kbd>` 元素。

**典型场景：** 快捷键提示（如 "Ctrl+C"）、Tooltip 中的键盘快捷键说明。

### 子组件

| 组件       | 说明                                               |
| ---------- | -------------------------------------------------- |
| `Kbd`      | 单个按键，弱化背景，xs 字体，`pointer-events-none` |
| `KbdGroup` | 按键组合容器，内联排列，间距 gap-1                 |

### 基础用法

```vue
<template>
  <KbdGroup>
    <Kbd>Ctrl</Kbd>
    <Kbd>K</Kbd>
  </KbdGroup>
</template>
```

与 Tooltip 配合使用时，TooltipContent 会自动调整 Kbd 的 z-index。

---

## 15. Label

表单标签组件，基于 Reka UI `Label`。

**典型场景：** 表单字段的文本标签，与 Input/Select/Textarea 等配合使用。

### Props

| 属性    | 类型                      | 默认值 | 说明       |
| ------- | ------------------------- | ------ | ---------- |
| `class` | `HTMLAttributes['class']` | —      | 自定义类名 |

其他 Props 透传自 Reka UI `LabelProps`。

### 样式说明

- flex 布局，不可选中，中等字重
- 当关联的输入框（peer）禁用时，自动显示禁用样式
- 当所属 group 禁用时（`data-[disabled=true]`），自动显示禁用样式

### 基础用法

```vue
<template>
  <div class="flex flex-col gap-1.5">
    <Label for="name">名称</Label>
    <Input id="name" v-model="name" />
  </div>
</template>
```

---

## 16. Popover

弹出框组件，通过点击触发显示浮层内容。

**典型场景：** 日期选择器、颜色选择器、自定义弹出面板、复杂表单弹窗。

### 子组件

| 组件                 | 说明                                              |
| -------------------- | ------------------------------------------------- |
| `Popover`            | 根容器，透传 Reka UI `PopoverRoot` 的 Props/Emits |
| `PopoverTrigger`     | 触发器                                            |
| `PopoverAnchor`      | 自定义锚点定位元素                                |
| `PopoverContent`     | 弹出内容面板，Portal 渲染，宽度 w-72              |
| `PopoverHeader`      | 头部区域                                          |
| `PopoverTitle`       | 标题                                              |
| `PopoverDescription` | 描述文字                                          |

### PopoverContent Props

| 属性         | 类型                      | 默认值     | 说明               |
| ------------ | ------------------------- | ---------- | ------------------ |
| `align`      | `string`                  | `'center'` | 对齐方式           |
| `sideOffset` | `number`                  | `4`        | 距离触发器的偏移量 |
| `class`      | `HTMLAttributes['class']` | —          | 自定义类名         |

### Popover Emits

| 事件          | 参数               | 说明                          |
| ------------- | ------------------ | ----------------------------- |
| `update:open` | `(value: boolean)` | 弹出框开启/关闭状态变化时触发 |

### PopoverContent Emits

| 事件                 | 参数                               | 说明                   |
| -------------------- | ---------------------------------- | ---------------------- |
| `openAutoFocus`      | `(event: Event)`                   | 打开时自动聚焦触发     |
| `closeAutoFocus`     | `(event: Event)`                   | 关闭时自动聚焦触发     |
| `escapeKeyDown`      | `(event: KeyboardEvent)`           | 按下 Escape 键时触发   |
| `pointerDownOutside` | `(event: PointerDownOutsideEvent)` | 在内容外按下指针时触发 |
| `interactOutside`    | `(event: InteractOutsideEvent)`    | 在内容外发生交互时触发 |

### 基础用法

```vue
<template>
  <Popover>
    <PopoverTrigger as-child>
      <Button variant="outline">打开弹窗</Button>
    </PopoverTrigger>
    <PopoverContent>
      <PopoverHeader>
        <PopoverTitle>设置</PopoverTitle>
        <PopoverDescription>调整以下参数。</PopoverDescription>
      </PopoverHeader>
      <!-- 内容 -->
    </PopoverContent>
  </Popover>
</template>
```

---

## 17. ScrollArea

自定义滚动区域，替换浏览器默认滚动条样式。

**典型场景：** 长列表滚动、代码展示区域、侧边栏内容溢出滚动。

### 子组件

| 组件         | 说明                                     |
| ------------ | ---------------------------------------- |
| `ScrollArea` | 根容器，内含视口、垂直滚动条和角落占位   |
| `ScrollBar`  | 滚动条（可独立使用），支持水平和垂直方向 |

### ScrollArea Props

| 属性    | 类型                      | 默认值 | 说明       |
| ------- | ------------------------- | ------ | ---------- |
| `class` | `HTMLAttributes['class']` | —      | 自定义类名 |

其他 Props 透传自 Reka UI `ScrollAreaRootProps`。

### ScrollArea Emits

| 事件                    | 参数                                                  | 说明               |
| ----------------------- | ----------------------------------------------------- | ------------------ |
| `scrollDirectionChange` | `(direction: 'top' \| 'right' \| 'bottom' \| 'left')` | 滚动方向变化时触发 |

### ScrollBar Props

| 属性          | 类型                         | 默认值       | 说明       |
| ------------- | ---------------------------- | ------------ | ---------- |
| `orientation` | `'horizontal' \| 'vertical'` | `'vertical'` | 滚动条方向 |
| `class`       | `HTMLAttributes['class']`    | —            | 自定义类名 |

### 基础用法

```vue
<template>
  <ScrollArea class="h-72 w-48">
    <div class="p-4">
      <!-- 长内容 -->
      <p v-for="i in 50" :key="i">第 {{ i }} 行</p>
    </div>
  </ScrollArea>
</template>
```

需要同时显示水平和垂直滚动条时，可额外添加 `<ScrollBar orientation="horizontal" />`。

---

## 18. Select

下拉选择器，支持选项分组、滚动和自定义内容。

**典型场景：** 表单中的下拉选择、枚举值选择、过滤器。

### 子组件

| 组件                     | 说明                                                 |
| ------------------------ | ---------------------------------------------------- |
| `Select`                 | 根容器，透传 Reka UI `SelectRoot` 的 Props/Emits     |
| `SelectTrigger`          | 触发器，显示当前选中值和下拉箭头                     |
| `SelectValue`            | 当前选中值的显示区域（在 Trigger 内部使用）          |
| `SelectContent`          | 下拉内容面板，Portal 渲染至 `#app`，带滚动按钮和动画 |
| `SelectGroup`            | 选项分组                                             |
| `SelectLabel`            | 分组标签（xs 字体，弱化前景色）                      |
| `SelectItem`             | 选项项，选中时显示勾选图标                           |
| `SelectItemText`         | 选项文本（在 SelectItem 内部使用）                   |
| `SelectSeparator`        | 水平分隔线                                           |
| `SelectScrollUpButton`   | 向上滚动按钮（自动在内容溢出时显示）                 |
| `SelectScrollDownButton` | 向下滚动按钮（自动在内容溢出时显示）                 |

### SelectTrigger Props

| 属性   | 类型                | 默认值      | 说明                      |
| ------ | ------------------- | ----------- | ------------------------- |
| `size` | `'sm' \| 'default'` | `'default'` | 触发器尺寸。`sm` 高度 h-7 |

### SelectContent Props

| 属性       | 类型                      | 默认值     | 说明       |
| ---------- | ------------------------- | ---------- | ---------- |
| `position` | `string`                  | `'popper'` | 定位方式   |
| `align`    | `string`                  | `'center'` | 对齐方式   |
| `class`    | `HTMLAttributes['class']` | —          | 自定义类名 |

### Select Emits

| 事件                | 参数               | 说明                            |
| ------------------- | ------------------ | ------------------------------- |
| `update:modelValue` | `(value: string)`  | 选中值变化时触发                |
| `update:open`       | `(value: boolean)` | 下拉面板开启/关闭状态变化时触发 |

### 基础用法

```vue
<template>
  <Select v-model="selected">
    <SelectTrigger>
      <SelectValue placeholder="请选择" />
    </SelectTrigger>
    <SelectContent>
      <SelectGroup>
        <SelectLabel>水果</SelectLabel>
        <SelectItem value="apple">苹果</SelectItem>
        <SelectItem value="banana">香蕉</SelectItem>
      </SelectGroup>
      <SelectSeparator />
      <SelectGroup>
        <SelectLabel>蔬菜</SelectLabel>
        <SelectItem value="carrot">胡萝卜</SelectItem>
      </SelectGroup>
    </SelectContent>
  </Select>
</template>
```

---

## 19. Separator

水平或垂直分隔线。

**典型场景：** 菜单项之间的分隔、内容区域的视觉分隔。

### Props

| 属性          | 类型                         | 默认值         | 说明                         |
| ------------- | ---------------------------- | -------------- | ---------------------------- |
| `orientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | 分隔线方向                   |
| `decorative`  | `boolean`                    | `true`         | 是否为纯装饰性（无障碍相关） |
| `class`       | `HTMLAttributes['class']`    | —              | 自定义类名                   |

### 基础用法

```vue
<template>
  <div>
    <p>上方内容</p>
    <Separator class="my-4" />
    <p>下方内容</p>
  </div>

  <!-- 垂直分隔线 -->
  <div class="flex items-center gap-4">
    <span>项目 1</span>
    <Separator orientation="vertical" class="h-4" />
    <span>项目 2</span>
  </div>
</template>
```

---

## 20. Sheet

从屏幕边缘滑入的侧边面板，基于 Reka UI `DialogRoot`。

**典型场景：** 移动端导航菜单、筛选面板、详情查看、设置面板。

### 子组件

| 组件               | 说明                                             |
| ------------------ | ------------------------------------------------ |
| `Sheet`            | 根容器，透传 Reka UI `DialogRoot` 的 Props/Emits |
| `SheetTrigger`     | 触发器                                           |
| `SheetContent`     | 面板内容，Portal 渲染，带蒙版和滑入动画          |
| `SheetOverlay`     | 蒙版层（已内置于 SheetContent）                  |
| `SheetHeader`      | 头部区域                                         |
| `SheetTitle`       | 标题                                             |
| `SheetDescription` | 描述文字                                         |
| `SheetFooter`      | 底部区域，`mt-auto` 推至底部                     |
| `SheetClose`       | 关闭触发器                                       |

### SheetContent Props

| 属性              | 类型                                     | 默认值    | 说明             |
| ----------------- | ---------------------------------------- | --------- | ---------------- |
| `side`            | `'top' \| 'right' \| 'bottom' \| 'left'` | `'right'` | 面板滑出方向     |
| `showCloseButton` | `boolean`                                | `true`    | 是否显示关闭按钮 |
| `class`           | `HTMLAttributes['class']`                | —         | 自定义类名       |

### Sheet Emits

| 事件          | 参数               | 说明                        |
| ------------- | ------------------ | --------------------------- |
| `update:open` | `(value: boolean)` | 面板开启/关闭状态变化时触发 |

### SheetContent Emits

| 事件                 | 参数                               | 说明                   |
| -------------------- | ---------------------------------- | ---------------------- |
| `openAutoFocus`      | `(event: Event)`                   | 打开时自动聚焦触发     |
| `closeAutoFocus`     | `(event: Event)`                   | 关闭时自动聚焦触发     |
| `escapeKeyDown`      | `(event: KeyboardEvent)`           | 按下 Escape 键时触发   |
| `pointerDownOutside` | `(event: PointerDownOutsideEvent)` | 在内容外按下指针时触发 |
| `interactOutside`    | `(event: InteractOutsideEvent)`    | 在内容外发生交互时触发 |

### 基础用法

```vue
<template>
  <Sheet>
    <SheetTrigger as-child>
      <Button variant="outline">打开面板</Button>
    </SheetTrigger>
    <SheetContent>
      <SheetHeader>
        <SheetTitle>设置</SheetTitle>
        <SheetDescription>调整应用设置。</SheetDescription>
      </SheetHeader>
      <!-- 内容 -->
      <SheetFooter>
        <Button>保存</Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
```

```vue
<!-- 从左侧滑入 -->
<template>
  <Sheet>
    <SheetTrigger as-child><Button>菜单</Button></SheetTrigger>
    <SheetContent side="left">
      <SheetHeader>
        <SheetTitle>导航</SheetTitle>
      </SheetHeader>
      <!-- 导航内容 -->
    </SheetContent>
  </Sheet>
</template>
```

---

## 21. Skeleton

加载占位组件，显示脉冲动画的矩形占位块。

**典型场景：** 内容加载中的占位、异步数据等待时的骨架屏。

### Props

| 属性    | 类型                      | 默认值 | 说明                       |
| ------- | ------------------------- | ------ | -------------------------- |
| `class` | `HTMLAttributes['class']` | —      | 自定义类名（用于设置宽高） |

无 slot，自闭合组件。

### 基础用法

```vue
<template>
  <div class="flex items-center gap-4">
    <Skeleton class="size-12 rounded-full" />
    <div class="flex-1 space-y-2">
      <Skeleton class="h-4 w-1/2" />
      <Skeleton class="h-4 w-3/4" />
    </div>
  </div>
</template>
```

---

## 22. Slider

滑块组件，支持单值和范围选择，支持水平和垂直方向。

**典型场景：** 音量调节、亮度调节、价格范围筛选、数值范围输入。

### Props

| 属性          | 类型                         | 默认值         | 说明                                         |
| ------------- | ---------------------------- | -------------- | -------------------------------------------- |
| `modelValue`  | `number[]`                   | —              | 当前值数组。单值为 `[50]`，范围为 `[20, 80]` |
| `orientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | 方向                                         |
| `disabled`    | `boolean`                    | `false`        | 是否禁用                                     |
| `class`       | `HTMLAttributes['class']`    | —              | 自定义类名                                   |

其他 Props 透传自 Reka UI `SliderRootProps`。

### Emits

| 事件                | 参数                | 说明         |
| ------------------- | ------------------- | ------------ |
| `update:modelValue` | `(value: number[])` | 值变化时触发 |

### 组件结构

内部自动渲染 Track、Range 和 Thumb 子元素，无需手动组装。

### 样式说明

- **轨道背景**：使用 `bg-border`（而非 `bg-muted`），确保未填充部分在任何卡片/面板背景上都有可见对比
- **填充区域**：`bg-primary`，`z-10` 确保只在轨道内部，不干扰外部 Popover/Dialog 等高层叠内容
- **Thumb**：白色背景，带 `ring` 聚焦环和 `border-ring` 边框

### 基础用法

```vue
<template>
  <Slider v-model="volume" :max="100" :step="1" />
  <Slider v-model="priceRange" :min="0" :max="1000" :step="10" />
</template>
```

---

## 23. Sonner (Toaster)

Toast 通知系统，基于 `vue-sonner`。

**典型场景：** 操作成功/失败反馈、后台任务进度、全局消息通知。

### 导出名称

组件文件为 `Sonner.vue`，导出名称为 `Toaster`。

### Props

Props 透传自 `vue-sonner` 的 `ToasterProps`。

### 内置图标

| 类型    | 图标                |
| ------- | ------------------- |
| success | CircleCheck         |
| info    | Info                |
| warning | TriangleAlert       |
| error   | OctagonX            |
| loading | Loader2（旋转动画） |
| close   | X                   |

### 基础用法

```vue
<template>
  <Toaster />
</template>

<script setup>
import { toast } from 'vue-sonner';

function handleSave() {
  toast.success('保存成功');
}

function handleError() {
  toast.error('操作失败，请重试');
}
</script>
```

---

## 24. Spinner

加载旋转器，显示旋转动画图标。

**典型场景：** 按钮加载状态、页面加载指示、异步操作等待。

### Props

| 属性    | 类型                      | 默认值 | 说明       |
| ------- | ------------------------- | ------ | ---------- |
| `class` | `HTMLAttributes['class']` | —      | 自定义类名 |

自带 `role="status"` 和 `aria-label="Loading"` 无障碍属性。

### 基础用法

```vue
<template>
  <Button disabled>
    <Spinner class="mr-2" />
    加载中...
  </Button>
</template>
```

---

## 25. Switch

开关切换组件，用于二元状态的切换（开/关）。

**典型场景：** 设置开关（如"启用通知"）、功能开关、布尔选项切换。

### Props

| 属性         | 类型                      | 默认值      | 说明              |
| ------------ | ------------------------- | ----------- | ----------------- |
| `modelValue` | `boolean`                 | —           | 绑定值（v-model） |
| `size`       | `'sm' \| 'default'`       | `'default'` | 开关尺寸          |
| `disabled`   | `boolean`                 | `false`     | 是否禁用          |
| `class`      | `HTMLAttributes['class']` | —           | 自定义类名        |

其他 Props 透传自 Reka UI `SwitchRootProps`。

### Emits

| 事件                | 参数               | 说明       |
| ------------------- | ------------------ | ---------- |
| `update:modelValue` | `(value: boolean)` | 切换时触发 |

### Slots

| 插槽    | 说明                              |
| ------- | --------------------------------- |
| `thumb` | 自定义滑块内容（接收 slot props） |

### 样式说明

- **选中状态（checked）：** 背景色为主色（`bg-primary`），滑块滑向右侧
- **未选中状态（unchecked）：** 背景色为边框色（`bg-border`），滑块在左侧
- 深色模式下，未选中时滑块为前景色，选中时为主色前景色
- `size="sm"` 时更紧凑（高度 h-3.5，宽度 w-6，滑块 size-3）

### 基础用法

```vue
<template>
  <div class="flex items-center gap-2">
    <Switch v-model="isEnabled" />
    <Label>启用功能</Label>
  </div>
</template>
```

```vue
<!-- 小尺寸 -->
<template>
  <Switch v-model="darkMode" size="sm" />
</template>
```

> **注意：** reka-ui 的 Switch 使用 `data-state="checked"` / `data-state="unchecked"` 属性标识状态，不是 `data-checked` / `data-unchecked`。在自定义样式时应使用 `data-[state=checked]:...` 变体。

---

## 26. Tabs

选项卡组件，支持水平和垂直方向，支持两种样式变体。

**典型场景：** 内容分区域展示、设置页面分区、多视图切换。

### 子组件

| 组件          | 说明                          |
| ------------- | ----------------------------- |
| `Tabs`        | 根容器，`group/tabs`          |
| `TabsList`    | 选项卡列表，`group/tabs-list` |
| `TabsTrigger` | 选项卡触发器                  |
| `TabsContent` | 选项卡内容面板                |

### Tabs Props

| 属性          | 类型                         | 默认值         | 说明       |
| ------------- | ---------------------------- | -------------- | ---------- |
| `orientation` | `'horizontal' \| 'vertical'` | `'horizontal'` | 布局方向   |
| `class`       | `HTMLAttributes['class']`    | —              | 自定义类名 |

其他 Props 透传自 Reka UI `TabsRootProps`。

### Tabs Emits

| 事件                | 参数              | 说明                 |
| ------------------- | ----------------- | -------------------- |
| `update:modelValue` | `(value: string)` | 激活标签页变化时触发 |

### TabsList Props

| 属性      | 类型                      | 默认值      | 说明                                                                            |
| --------- | ------------------------- | ----------- | ------------------------------------------------------------------------------- |
| `variant` | `'default' \| 'line'`     | `'default'` | 样式变体。`default` 为弱化背景；`line` 为透明背景，激活标签下方显示下划线指示器 |
| `class`   | `HTMLAttributes['class']` | —           | 自定义类名                                                                      |

### 基础用法

```vue
<template>
  <Tabs default-value="general">
    <TabsList>
      <TabsTrigger value="general">通用</TabsTrigger>
      <TabsTrigger value="appearance">外观</TabsTrigger>
      <TabsTrigger value="advanced">高级</TabsTrigger>
    </TabsList>
    <TabsContent value="general"> 通用设置内容 </TabsContent>
    <TabsContent value="appearance"> 外观设置内容 </TabsContent>
    <TabsContent value="advanced"> 高级设置内容 </TabsContent>
  </Tabs>
</template>
```

```vue
<!-- Line 变体 -->
<template>
  <Tabs default-value="tab1">
    <TabsList variant="line">
      <TabsTrigger value="tab1">标签 1</TabsTrigger>
      <TabsTrigger value="tab2">标签 2</TabsTrigger>
    </TabsList>
    <TabsContent value="tab1">内容 1</TabsContent>
    <TabsContent value="tab2">内容 2</TabsContent>
  </Tabs>
</template>
```

---

## 27. Textarea

多行文本输入域，支持 `v-model` 双向绑定，支持自动高度。

**典型场景：** 长文本输入、描述/备注字段、代码输入。

### Props

| 属性           | 类型                      | 默认值 | 说明              |
| -------------- | ------------------------- | ------ | ----------------- |
| `modelValue`   | `string \| number`        | —      | 绑定值（v-model） |
| `defaultValue` | `string \| number`        | —      | 初始值            |
| `class`        | `HTMLAttributes['class']` | —      | 自定义类名        |

### Emits

| 事件                | 参数              | 说明         |
| ------------------- | ----------------- | ------------ |
| `update:modelValue` | `(value: string)` | 值变化时触发 |

### 样式说明

- 使用 `field-sizing-content` 实现自动高度（内容增加时自动增高）
- 最小高度 min-h-16
- 样式与 Input 一致：圆角边框、聚焦环、禁用/错误状态

### 基础用法

```vue
<template>
  <Textarea v-model="description" placeholder="请输入描述..." />
</template>
```

---

## 28. ThemePreview

主题预览卡片组件，显示一个迷你 UI 模拟图来预览主题效果。

**典型场景：** 主题选择器中的可视化预览、设置页面中的外观选项展示。

### Props

| 属性    | 类型                            | 默认值      | 说明                                                     |
| ------- | ------------------------------- | ----------- | -------------------------------------------------------- |
| `theme` | `'dark' \| 'light' \| 'system'` | **必填**    | 预览的主题模式。`system` 显示左右分屏（深色/浅色各一半） |
| `size`  | `'default' \| 'sm'`             | `'default'` | 预览卡片尺寸                                             |
| `class` | `HTMLAttributes['class']`       | —           | 自定义类名                                               |

### 样式说明

- 宽高比 16:10，圆角，带阴影
- 内部使用 scoped CSS 定义了完整的 OKLCH 颜色 token 集合，独立于全局主题
- 支持通过 `--accent-dark` / `--accent-light` CSS 变量动态注入强调色

### 基础用法

```vue
<template>
  <div class="grid grid-cols-3 gap-4">
    <ThemePreview theme="light" />
    <ThemePreview theme="dark" />
    <ThemePreview theme="system" />
  </div>
</template>
```

---

## 29. Toggle

切换按钮，按下/释放两种状态。

**典型场景：** 工具栏开关按钮（如加粗、斜体）、功能启用/禁用切换。

### Props

| 属性       | 类型                        | 默认值      | 说明                |
| ---------- | --------------------------- | ----------- | ------------------- |
| `pressed`  | `boolean`                   | —           | 按下状态（v-model） |
| `variant`  | `'default' \| 'outline'`    | `'default'` | 样式变体            |
| `size`     | `'default' \| 'sm' \| 'lg'` | `'default'` | 按钮尺寸            |
| `disabled` | `boolean`                   | `false`     | 是否禁用            |
| `class`    | `HTMLAttributes['class']`   | —           | 自定义类名          |

其他 Props 透传自 Reka UI `ToggleProps`。

### Emits

| 事件             | 参数               | 说明           |
| ---------------- | ------------------ | -------------- |
| `update:pressed` | `(value: boolean)` | 状态变化时触发 |

### 基础用法

```vue
<template>
  <Toggle v-model:pressed="isBold">
    <BoldIcon />
  </Toggle>
  <Toggle v-model:pressed="isItalic" variant="outline">
    <ItalicIcon />
  </Toggle>
</template>
```

---

## 30. ToggleGroup

切换按钮组，支持单选和多选模式。

**典型场景：** 工具栏按钮组（文本对齐方式、视图切换）、过滤器组。

### 子组件

| 组件              | 说明                                                          |
| ----------------- | ------------------------------------------------------------- |
| `ToggleGroup`     | 容器，支持水平/垂直方向，`spacing=0` 时按钮紧密连接（无间隙） |
| `ToggleGroupItem` | 单个切换项，继承 Toggle 的样式变体                            |

### ToggleGroup Props

| 属性          | 类型                             | 默认值 | 说明                                                                        |
| ------------- | -------------------------------- | ------ | --------------------------------------------------------------------------- |
| `type`        | `'single' \| 'multiple'`         | —      | 选择模式。`single` 为单选（类似 Radio），`multiple` 为多选（类似 Checkbox） |
| `variant`     | `ToggleGroupVariants['variant']` | —      | 样式变体，传递给子项                                                        |
| `size`        | `ToggleGroupVariants['size']`    | —      | 尺寸，传递给子项                                                            |
| `spacing`     | `number`                         | `0`    | 子项间距。`0` 时按钮紧密连接，边框合并，仅首尾圆角                          |
| `orientation` | `'horizontal' \| 'vertical'`     | —      | 布局方向                                                                    |
| `class`       | `HTMLAttributes['class']`        | —      | 自定义类名                                                                  |

其他 Props 透传自 Reka UI `ToggleGroupRootProps`。

### ToggleGroup Emits

| 事件                | 参数                          | 说明                                                                               |
| ------------------- | ----------------------------- | ---------------------------------------------------------------------------------- |
| `update:modelValue` | `(value: string \| string[])` | 选中值变化时触发。`type="single"` 时为 `string`，`type="multiple"` 时为 `string[]` |

### 基础用法

```vue
<template>
  <!-- 多选，无间距（工具栏按钮组） -->
  <ToggleGroup v-model:value="formats" type="multiple" variant="outline">
    <ToggleGroupItem value="bold"><BoldIcon /></ToggleGroupItem>
    <ToggleGroupItem value="italic"><ItalicIcon /></ToggleGroupItem>
    <ToggleGroupItem value="underline"><UnderlineIcon /></ToggleGroupItem>
  </ToggleGroup>

  <!-- 单选，有间距 -->
  <ToggleGroup v-model:value="alignment" type="single" variant="outline" :spacing="2">
    <ToggleGroupItem value="left"><AlignLeftIcon /></ToggleGroupItem>
    <ToggleGroupItem value="center"><AlignCenterIcon /></ToggleGroupItem>
    <ToggleGroupItem value="right"><AlignRightIcon /></ToggleGroupItem>
  </ToggleGroup>
</template>
```

---

## 31. Tooltip

鼠标悬停时显示的简短提示信息。

**典型场景：** 图标按钮的功能说明、截断文字的完整内容、快捷键提示。

### 子组件

| 组件              | 说明                                                               |
| ----------------- | ------------------------------------------------------------------ |
| `TooltipProvider` | 全局 Provider，必须包裹 Tooltip 使用区域                           |
| `Tooltip`         | 单个提示根容器                                                     |
| `TooltipTrigger`  | 触发器                                                             |
| `TooltipContent`  | 提示内容，Portal 渲染，反色背景（前景色背景 + 背景色文字），带箭头 |

### TooltipProvider Props

| 属性            | 类型     | 默认值 | 说明                                      |
| --------------- | -------- | ------ | ----------------------------------------- |
| `delayDuration` | `number` | `0`    | 延迟显示时间（毫秒），默认为 0 即立即显示 |

### TooltipContent Props

| 属性         | 类型                      | 默认值 | 说明               |
| ------------ | ------------------------- | ------ | ------------------ |
| `sideOffset` | `number`                  | `0`    | 距离触发器的偏移量 |
| `class`      | `HTMLAttributes['class']` | —      | 自定义类名         |

### Tooltip Emits

| 事件          | 参数               | 说明                        |
| ------------- | ------------------ | --------------------------- |
| `update:open` | `(value: boolean)` | 提示开启/关闭状态变化时触发 |

### 基础用法

```vue
<template>
  <TooltipProvider>
    <Tooltip>
      <TooltipTrigger as-child>
        <Button variant="ghost" size="icon">
          <SaveIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>保存</p>
        <KbdGroup>
          <Kbd>Ctrl</Kbd>
          <Kbd>S</Kbd>
        </KbdGroup>
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
```

> **提示：** TooltipContent 中嵌入 Kbd 组件时，会自动调整 z-index 以确保键盘快捷键指示正确定位。

---

## 32. NumberField

数字输入框，支持步进按钮增减、格式化显示（小数、百分比、货币等）。基于 Reka UI `NumberFieldRoot`。

**典型场景：** 数值参数调节、数量输入、价格输入、百分比设置、音量/亮度等带步进的数值输入。

### 子组件

| 组件                          | 说明                                                  |
| ----------------------------- | ----------------------------------------------------- |
| `NumberField`                 | 根容器，整合了输入框和增减按钮，与 Input 样式风格一致 |
| (内部) `NumberFieldInput`     | 数字输入框，居中对齐，自动格式化显示                  |
| (内部) `NumberFieldDecrement` | 递减按钮（左侧，ChevronDown 图标）                    |
| (内部) `NumberFieldIncrement` | 递增按钮（右侧，ChevronUp 图标）                      |

### Props

| 属性                 | 类型                       | 默认值      | 说明                                                                         |
| -------------------- | -------------------------- | ----------- | ---------------------------------------------------------------------------- |
| `modelValue`         | `number \| null`           | —           | 绑定值（v-model）                                                            |
| `defaultValue`       | `number`                   | —           | 初始值                                                                       |
| `min`                | `number`                   | —           | 最小值                                                                       |
| `max`                | `number`                   | —           | 最大值                                                                       |
| `step`               | `number`                   | `1`         | 步进值                                                                       |
| `stepSnapping`       | `boolean`                  | `true`      | 是否吸附到步进值的整数倍                                                     |
| `formatOptions`      | `Intl.NumberFormatOptions` | —           | 数字格式化选项（小数位、百分比、货币等）                                     |
| `locale`             | `string`                   | —           | 格式化使用的区域设置                                                         |
| `disabled`           | `boolean`                  | `false`     | 是否禁用                                                                     |
| `readonly`           | `boolean`                  | `false`     | 是否只读                                                                     |
| `required`           | `boolean`                  | `false`     | 是否必填                                                                     |
| `disableWheelChange` | `boolean`                  | —           | 禁止鼠标滚轮改变值                                                           |
| `invertWheelChange`  | `boolean`                  | —           | 反转滚轮方向                                                                 |
| `focusOnChange`      | `boolean`                  | `true`      | 值变化时是否聚焦输入框                                                       |
| `name`               | `string`                   | —           | 表单字段名                                                                   |
| `id`                 | `string`                   | —           | 元素 ID                                                                      |
| `layout`             | `'stepper' \| 'split'`     | `'stepper'` | 布局模式。`stepper`：增减按钮堆叠在右侧（上加下减）；`split`：左侧减、右侧加 |
| `size`               | `'sm' \| 'default'`        | `'default'` | 组件尺寸                                                                     |
| `class`              | `HTMLAttributes['class']`  | —           | 根容器自定义类名                                                             |
| `inputClass`         | `HTMLAttributes['class']`  | —           | 输入框自定义类名                                                             |

其他 Props 透传自 Reka UI `NumberFieldRootProps`。

### Emits

| 事件                | 参数              | 说明         |
| ------------------- | ----------------- | ------------ |
| `update:modelValue` | `(value: number)` | 值变化时触发 |

### Slots

| 插槽             | 说明                                                                       |
| ---------------- | -------------------------------------------------------------------------- |
| `decrement-icon` | 自定义递减按钮图标。`stepper` 布局默认 ChevronDown，`split` 布局默认 Minus |
| `increment-icon` | 自定义递增按钮图标。`stepper` 布局默认 ChevronUp，`split` 布局默认 Plus    |

### 样式说明

- 整体样式与 Input 组件一致：`border-border bg-elevated rounded-lg h-8`
- 使用 `focus-within` 代替 `focus-visible` 管理聚焦环（因为焦点可能在子按钮上）
- `size="sm"` 时高度为 h-7
- 支持 `aria-invalid` 红色边框+环、`disabled` 禁用样式
- **stepper 布局**：输入框左侧对齐，右侧堆叠区用分隔线隔开上下按钮，按钮宽度 w-6（sm 时 w-5）
- **split 布局**：减号在左侧、加号在右侧，输入框文字居中对齐

### 基础用法

```vue
<template>
  <!-- 默认 stepper 布局：右侧堆叠按钮（上加下减） -->
  <NumberField v-model="count" :min="0" :max="100" />

  <!-- split 布局：左侧减、右侧加 -->
  <NumberField v-model="count" :min="0" :max="100" layout="split" />

  <!-- 小数步进 -->
  <NumberField v-model="price" :step="0.01" :format-options="{ minimumFractionDigits: 2 }" />

  <!-- 百分比 -->
  <NumberField v-model="rate" :step="0.01" :format-options="{ style: 'percent' }" />

  <!-- 货币 -->
  <NumberField v-model="amount" :format-options="{ style: 'currency', currency: 'CNY' }" />

  <!-- 小尺寸 -->
  <NumberField v-model="opacity" :min="0" :max="100" size="sm" />
</template>
```

> **提示：** `formatOptions` 支持所有 `Intl.NumberFormatOptions` 选项，包括 `signDisplay`、`minimumFractionDigits`、`maximumFractionDigits`、`currency` 等，详见 [MDN Intl.NumberFormat](https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat)。

---

## 33. ColorPicker

颜色选择器，Popover 弹出面板，集成 2D 色域、色相滑块、透明度滑块、hex 输入和预设色板。基于 reka-ui 颜色原语（ColorArea / ColorSlider / ColorField / ColorSwatchPicker）构建。

**典型场景：** 标签颜色选择、关键点颜色配置、主题色自定义、十字辅助线颜色（含透明度）、任何需要用户选色的场景。

### Props

| 属性           | 类型                        | 默认值      | 说明                                                                   |
| -------------- | --------------------------- | ----------- | ---------------------------------------------------------------------- |
| `modelValue`   | `string`                    | `'#3b82f6'` | 当前颜色值（hex 字符串），支持 v-model                                 |
| `alpha`        | `number`                    | —           | 透明度（0-1）。传入后显示透明度滑块，触发器也会显示棋盘格 + 透明色预览 |
| `presets`      | `string[]`                  | 项目 12 色  | 预设颜色列表                                                           |
| `showPresets`  | `boolean`                   | `true`      | 是否显示预设色板                                                       |
| `showInput`    | `boolean`                   | `true`      | 是否显示 hex 输入框和原生拾色器                                        |
| `size`         | `'sm' \| 'default' \| 'lg'` | `'default'` | 触发器尺寸。sm=20px，default=28px，lg=36px                             |
| `class`        | `HTMLAttributes['class']`   | —           | 触发器自定义类名                                                       |
| `contentClass` | `HTMLAttributes['class']`   | —           | 弹出面板自定义类名                                                     |

### Emits

| 事件                | 参数              | 说明                                             |
| ------------------- | ----------------- | ------------------------------------------------ |
| `update:modelValue` | `(value: string)` | 颜色变化时触发，返回 hex 字符串                  |
| `update:alpha`      | `(value: number)` | 透明度变化时触发（仅在传入 `alpha` prop 时生效） |

### 面板结构

```
┌────────────────────────────┐
│  ┌──────────────────────┐  │
│  │                      │  │
│  │   2D 色域            │  │  ← ColorArea（饱和度 × 亮度）
│  │   (saturation ×      │  │
│  │    brightness)       │  │
│  └──────────────────────┘  │
│  ════════════════════════   │  ← 色相滑块（hue slider）
│  ░░░░░░░░████████████████   │  ← 透明度滑块（alpha，需传入 alpha prop）
│       Alpha        70%     │
│  ┌────────────────┬───┐    │
│  │ #3b82f6        │ 🎨│    │  ← Hex 输入 + 原生拾色器兜底
│  └────────────────┴───┘    │
│  ● ● ● ● ● ● ● ● ● ● ● ● │  ← 预设色板（12 色）
│  ● ● ●                    │
└────────────────────────────┘
```

### 基础用法

```vue
<template>
  <!-- 基础用法（无透明度） -->
  <ColorPicker v-model="labelColor" />

  <!-- 小尺寸，仅色板 -->
  <ColorPicker v-model="kpColor" size="sm" :show-input="false" />

  <!-- 含透明度控制（如十字辅助线颜色） -->
  <ColorPicker
    v-model="auxiliaryHex"
    :alpha="auxiliaryAlpha"
    size="lg"
    @update:model-value="onColorChange"
    @update:alpha="onAlphaChange"
  />

  <!-- 自定义预设 -->
  <ColorPicker
    v-model="themeColor"
    :presets="['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff']"
  />
</template>
```

### 设计说明

- **2D 色域**：使用 HSB 色彩空间，X 轴为饱和度，Y 轴为亮度，支持点击定位和长按拖拽
- **色相滑块**：彩虹渐变轨道，控制色相（0°-360°）
- **透明度滑块**：棋盘格 + 渐变色背景，控制 alpha（0%-100%）。仅在传入 `alpha` prop 时显示
- **触发器**：无 alpha 时显示纯色方块；有 alpha 时显示棋盘格 + 透明色叠加预览
- **Hex 输入**：直接输入 hex 色值，实时同步到色域和滑块
- **原生拾色器**：右下角吸管图标，作为操作系统拾色器的兜底方案
- **预设色板**：项目默认 12 色，选中时显示白色对勾指示器
- **交互**：色域和色相滑块的 Thumb 设置为 `pointer-events-none`，所有交互由父容器统一处理，避免 Thumb 拦截拖拽事件

### 受控模式

组件内部采用单向受控模式（`:model-value` + `@update:model-value`）与子原语通信，避免 `v-model` 双向绑定导致的重复更新问题。颜色值始终维护为合法 hex 字符串，`parseColor` 内含错误边界，非法值会回退至 `#000000`，不会导致渲染异常。

> **注意：** `ColorSwatchPickerRoot` 是复合容器，必须使用 `v-model` 才能正确初始化色块渲染，因此预设色板部分保留了 `v-model` 绑定。

### 样式说明

预设色板使用 `inline style` 直接渲染每个色块的背景色（`:style="{ background: c }"`），不依赖 reka-ui 的 `ColorSwatch` CSS 变量机制，确保色块始终可见。选中指示器由 `ColorSwatchPickerItemIndicator` 提供。

---

## 34. Checkbox

基于 reka-ui `CheckboxRoot` 的复选框，含勾选、未勾选、半选三态样式。

### Checkbox Props

继承 reka-ui `CheckboxRootProps`，额外加 `class`。

| Prop         | 类型                         | 默认值  | 说明                         |
| ------------ | ---------------------------- | ------- | ---------------------------- |
| `modelValue` | `boolean \| 'indeterminate'` | —       | 三态，半选是字符串不是 false |
| `disabled`   | `boolean`                    | `false` | 禁用                         |
| `class`      | `HTMLAttributes['class']`    | —       | 附加类名                     |

`modelValue` 可以是 `'indeterminate'`，当布尔值处理会把半选当未选。

### Checkbox Emits

继承 reka-ui `CheckboxRootEmits`。

### Slots

| 插槽 | 说明                                   |
| ---- | -------------------------------------- |
| 默认 | 指示器内容，缺省时半选画减号、其余画勾 |

### 基础用法

```vue
<script setup lang="ts">
import { ref } from 'vue';
import { Checkbox } from '@viz-annotate/ui';

const checked = ref<boolean | 'indeterminate'>(false);
</script>

<template>
  <label class="flex items-center gap-2">
    <Checkbox v-model="checked" />
    <span>全选</span>
  </label>
</template>
```

---

## 附录：Design Token 参考

组件库使用以下 CSS 自定义属性（由 Tailwind CSS 主题配置提供）：

| Token                                                                      | 用途                           |
| -------------------------------------------------------------------------- | ------------------------------ |
| `--background` / `--foreground`                                            | 页面背景色 / 前景色（文字）    |
| `--primary` / `--primary-foreground`                                       | 主色调及其前景色               |
| `--secondary` / `--secondary-foreground`                                   | 次要色调                       |
| `--muted` / `--muted-foreground`                                           | 弱化色调（占位文字、描述文字） |
| `--accent` / `--accent-foreground`                                         | 强调色调（选中项背景）         |
| `--destructive` / `--destructive-foreground`                               | 危险/删除色调                  |
| `--card` / `--card-foreground`                                             | 卡片背景色                     |
| `--popover` / `--popover-foreground`                                       | 弹出层背景色                   |
| `--border`                                                                 | 边框颜色                       |
| `--input`                                                                  | 输入框边框颜色                 |
| `--ring`                                                                   | 聚焦环颜色                     |
| `--radius` / `--radius-md` / `--radius-sm` / `--radius-lg` / `--radius-xl` | 圆角半径                       |

## 附录：Reka UI 状态属性速查

组件内部通过以下 `data-*` 属性响应状态，在自定义样式时使用对应的 Tailwind `data-*` 变体：

| 数据属性                                 | 来源                                                                     | 说明       |
| ---------------------------------------- | ------------------------------------------------------------------------ | ---------- |
| `data-[state=open]`                      | Dialog / Popover / Select / Dropdown / AlertDialog / HoverCard / Tooltip | 开启状态   |
| `data-[state=closed]`                    | 同上                                                                     | 关闭状态   |
| `data-[state=delayed-open]`              | Tooltip                                                                  | 延迟开启   |
| `data-[state=active]`                    | Tabs                                                                     | 激活标签页 |
| `data-[state=on]`                        | Toggle                                                                   | 切换开启   |
| `data-[state=checked]`                   | Switch / Checkbox                                                        | 选中状态   |
| `data-[state=unchecked]`                 | Switch                                                                   | 未选中状态 |
| `data-[disabled=true]`                   | 通用                                                                     | 禁用状态   |
| `data-[selected=true]`                   | Listbox / Select / Command                                               | 选中项     |
| `data-[orientation=horizontal/vertical]` | Tabs / Separator / Slider / ScrollBar / ToggleGroup                      | 方向       |
| `data-[side=bottom/left/right/top]`      | Popover / Select / Dropdown / Tooltip / HoverCard                        | 弹出方向   |
| `aria-invalid`                           | 表单元素                                                                 | 验证失败   |
| `aria-pressed`                           | Toggle                                                                   | 按下状态   |
| `aria-expanded`                          | Button                                                                   | 展开状态   |

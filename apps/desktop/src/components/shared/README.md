# Shared Components

Viz Annotate 项目通用 UI 组件库。

## 组件列表

| 组件                            | 用途                    |
| ------------------------------- | ----------------------- |
| [BaseModal](#basemodal)         | 模态弹窗                |
| [BasePopover](#basepopover)     | 气泡卡片浮层            |
| [BasePanel](#basepanel)         | 侧栏面板容器            |
| [BaseSelect](#baseselect)       | 下拉选择器              |
| [BaseEditor](#baseeditor)       | CodeMirror 通用编辑器壳 |
| [JsonEditor](#jsoneditor)       | JSON 专用编辑器         |
| [PythonEditor](#pythoneditor)   | Python 代码编辑器       |
| [NumberInput](#numberinput)     | 数字输入框              |
| [ConfirmDialog](#confirmdialog) | 确认对话框              |
| [FileButton](#filebutton)       | 文件/目录选择按钮       |
| [SliderInput](#sliderinput)     | 滑块输入                |
| [LabelEditor](#labeleditor)     | 标签编辑器              |
| [Toast](#toast)                 | 消息提示                |

---

## BaseModal

模态弹窗，Teleport 到 body。

### Props

| Prop             | 类型      | 默认值    | 说明               |
| ---------------- | --------- | --------- | ------------------ |
| `visible`        | `boolean` | —         | 显示状态           |
| `title`          | `string`  | —         | 标题               |
| `maxWidth`       | `string`  | `'520px'` | 最大宽度           |
| `closeOnOverlay` | `boolean` | `false`   | 点击遮罩关闭       |
| `escapeClose`    | `boolean` | `true`    | 按下 `escape` 关闭 |

### Events

| 事件    | 参数 | 说明 |
| ------- | ---- | ---- |
| `close` | —    | 关闭 |

### Slots

| Slot         | 说明                         |
| ------------ | ---------------------------- |
| `default`    | 弹窗内容                     |
| `footer`     | 底部按钮区（有内容时才渲染） |
| `close-icon` | 自定义关闭图标               |

### 用法

```vue
<BaseModal :visible="show" title="Settings" @close="show = false">
  <p>Content here</p>
  <template #footer>
    <button @click="show = false">Cancel</button>
    <button class="primary" @click="save">Save</button>
  </template>
</BaseModal>
```

---

## BasePopover

气泡卡片浮层，支持 hover/click/focus/contextMenu 触发，12 个弹出位置，空间不足时自动翻转。

### Props

| Prop             | 类型                                                                                                     | 默认值    | 说明                           |
| ---------------- | -------------------------------------------------------------------------------------------------------- | --------- | ------------------------------ |
| `trigger`        | `'hover' \| 'click' \| 'focus' \| 'contextMenu'`                                                         | `'hover'` | 触发方式                       |
| `placement`      | `'top' \| 'tl' \| 'tr' \| 'bottom' \| 'bl' \| 'br' \| 'left' \| 'lt' \| 'lb' \| 'right' \| 'rt' \| 'rb'` | `'top'`   | 弹出位置（空间不足时自动翻转） |
| `visible`        | `boolean`                                                                                                | —         | 受控显隐 (v-model)             |
| `defaultVisible` | `boolean`                                                                                                | `false`   | 非受控默认值                   |
| `title`          | `string`                                                                                                 | —         | 标题文本                       |
| `content`        | `string`                                                                                                 | —         | 内容文本                       |
| `offset`         | `number`                                                                                                 | `8`       | 与触发元素间距 (px)            |
| `showArrow`      | `boolean`                                                                                                | `true`    | 显示箭头                       |
| `contentClass`   | `string`                                                                                                 | —         | 内容区额外 class               |
| `contentStyle`   | `Record<string, string>`                                                                                 | —         | 内容区额外 style               |
| `arrowClass`     | `string`                                                                                                 | —         | 箭头额外 class                 |
| `arrowStyleProp` | `Record<string, string>`                                                                                 | —         | 箭头额外 style                 |
| `popupContainer` | `string`                                                                                                 | `'body'`  | Teleport 挂载容器              |

### Events

| 事件                 | 参数      | 说明         |
| -------------------- | --------- | ------------ |
| `update:visible`     | `boolean` | v-model 绑定 |
| `popupVisibleChange` | `boolean` | 显隐变化回调 |

### Slots

| Slot      | 说明                            |
| --------- | ------------------------------- |
| `trigger` | 触发元素                        |
| `title`   | 标题区域（覆盖 `title` prop）   |
| `default` | 内容区域（覆盖 `content` prop） |

### 用法

```vue
<!-- Hover 触发 -->
<BasePopover trigger="hover" placement="bottom" title="提示">
  <template #trigger><Icon name="info-circle" :size="14" /></template>
  这是一段提示内容
</BasePopover>

<!-- Click 触发，受控模式 -->
<BasePopover v-model:visible="show" trigger="click" placement="bottom-start">
  <template #trigger><button>Options</button></template>
  <div>复杂内容...</div>
</BasePopover>

<!-- 字符串 prop 简写 -->
<BasePopover trigger="hover" title="Warning" content="Annotation is too small" />
```

---

## BasePanel

侧栏面板容器，带可选标题和头部操作区。

### Props

| Prop    | 类型     | 默认值 | 说明     |
| ------- | -------- | ------ | -------- |
| `title` | `string` | —      | 面板标题 |

### Slots

| Slot             | 说明           |
| ---------------- | -------------- |
| `default`        | 面板内容       |
| `header-actions` | 标题右侧操作区 |

### 用法

```vue
<BasePanel title="Images">
  <template #header-actions>
    <button @click="reload"><Icon name="refresh" /></button>
  </template>
  <div>...</div>
</BasePanel>
```

---

## BaseSelect

下拉选择器，支持自定义 trigger、options 渲染。

### Props

| Prop           | 类型                                        | 默认值        | 说明             |
| -------------- | ------------------------------------------- | ------------- | ---------------- |
| `modelValue`   | `string \| number \| boolean`               | —             | 选中值 (v-model) |
| `options`      | `SelectOption[]`                            | —             | 选项列表         |
| `placeholder`  | `string`                                    | `'Select...'` | 占位文本         |
| `width`        | `string \| number`                          | `'auto'`      | 组件宽度         |
| `gotoBlock`    | `'center' \| 'start' \| 'end' \| 'nearest'` | `'center'`    | 滚动定位 block   |
| `gotoBehavior` | `'smooth' \| 'instant' \| 'auto'`           | `'instant'`   | 滚动行为         |

`SelectOption` 类型: `{ value: string | number | boolean; label: string; [key: string]: any }`

### Events

| 事件                | 参数            | 说明                      |
| ------------------- | --------------- | ------------------------- |
| `update:modelValue` | `value`         | v-model 绑定              |
| `change`            | `value, option` | 选中时触发，含完整 option |

### Slots

| Slot              | 作用域                | 说明               |
| ----------------- | --------------------- | ------------------ |
| `trigger`         | `{ option }`          | 自定义触发器显示   |
| `dropdown-header` | —                     | 下拉框顶部区域     |
| `options`         | `{ options, select }` | 自定义整个选项列表 |
| `option`          | `{ option }`          | 自定义单个选项     |

### 用法

```vue
<BaseSelect v-model="selected" :options="options" width="120px" />

<!-- 自定义 trigger -->
<BaseSelect v-model="labelId" :options="labelOptions">
  <template #trigger="{ option }">
    <span class="dot" :style="{ background: option?.color }" />
    <span>{{ option?.label ?? 'None' }}</span>
  </template>
</BaseSelect>
```

---

## BaseEditor

基于 CodeMirror 6 的通用编辑器壳，集成项目设计系统配色 + 通用快捷键 + lint 支持。不包含语言特定功能，由子组件（如 JsonEditor）通过 `language` prop 注入。

### Props

| Prop          | 类型           | 默认值    | 说明                                              |
| ------------- | -------------- | --------- | ------------------------------------------------- |
| `modelValue`  | `string`       | —         | 编辑器内容 (v-model)                              |
| `language`    | `Extension[]`  | `[]`      | 语言扩展，如 `[json()]`                           |
| `readonly`    | `boolean`      | `false`   | 只读模式                                          |
| `placeholder` | `string`       | `''`      | 空内容占位文本                                    |
| `minHeight`   | `string`       | `'200px'` | 编辑器最小高度                                    |
| `diagnostics` | `Diagnostic[]` | `[]`      | CodeMirror lint 诊断列表（红色波浪线 + 行号红点） |

### Events

| 事件                | 参数     | 说明                               |
| ------------------- | -------- | ---------------------------------- |
| `update:modelValue` | `string` | 内容变化时触发 (v-model 绑定)      |
| `change`            | `string` | 同 update:modelValue，便于直接监听 |

### Expose

| 属性/方法 | 类型         | 说明                       |
| --------- | ------------ | -------------------------- |
| `view`    | `EditorView` | CodeMirror EditorView 实例 |
| `focus`   | `() => void` | 聚焦编辑器                 |

### 用法

```vue
<!-- 通常由子组件内部使用，不直接暴露给业务 -->
<BaseEditor v-model="code" :language="[json()]" :diagnostics="diags" min-height="300px" />
```

---

## JsonEditor

JSON 专用编辑器，基于 BaseEditor。提供语法高亮 + 双层校验 + 错误精确定位。

**校验层级**：

1. **语法校验**：`JSON.parse` 失败 → 从错误消息提取字符位置，渲染红色波浪线
2. **结构校验**：通过 Lezer 语法树遍历 `Property` 节点，精确获取 key 位置，调用 `validateEntry` 回调逐条校验

### Props

| Prop            | 类型                     | 默认值    | 说明                  |
| --------------- | ------------------------ | --------- | --------------------- |
| `modelValue`    | `string`                 | —         | JSON 字符串 (v-model) |
| `readonly`      | `boolean`                | `false`   | 只读模式              |
| `placeholder`   | `string`                 | `'{ }'`   | 空内容占位文本        |
| `minHeight`     | `string`                 | `'200px'` | 编辑器最小高度        |
| `validateEntry` | `EntryValidator \| null` | `null`    | 自定义条目校验函数    |

`EntryValidator` 签名: `(key: string, value: unknown, keyFrom: number, keyTo: number) => string | null`

返回错误消息时，对应 key 位置会出现红色波浪线。返回 `null` 表示校验通过。

### Events

| 事件                | 参数      | 说明                                  |
| ------------------- | --------- | ------------------------------------- |
| `update:modelValue` | `string`  | 内容变化时触发 (v-model 绑定)         |
| `valid`             | `boolean` | JSON 语法合法性变化时触发             |
| `parsed`            | `unknown` | JSON 解析成功时触发，携带解析后的数据 |

### Expose

| 属性/方法    | 类型                   | 说明                               |
| ------------ | ---------------------- | ---------------------------------- |
| `isValid`    | `ComputedRef<boolean>` | 语法是否合法                       |
| `parseError` | `Ref<string \| null>`  | 当前语法错误消息                   |
| `view`       | `EditorView`           | 内部 BaseEditor 的 CodeMirror 实例 |

### 用法

```vue
<!-- 基础用法 -->
<JsonEditor v-model="jsonText" min-height="200px" />

<!-- 带结构校验（key 必须为数字，value 必须为字符串） -->
<JsonEditor
  v-model="jsonText"
  :validate-entry="(key, value) => {
    if (!/^\d+$/.test(key)) return `Key "${key}" must be numeric`;
    if (typeof value !== 'string') return `Value at "${key}" must be string`;
    return null;
  }"
  @valid="isValid = $event"
  @parsed="data = $event"
/>
```

---

## PythonEditor

Python 代码编辑器，基于 BaseEditor。提供 Python 语法高亮 + 基础括号匹配检查。

### Props

| Prop         | 类型      | 默认值    | 说明                      |
| ------------ | --------- | --------- | ------------------------- |
| `modelValue` | `string`  | —         | Python 代码内容 (v-model) |
| `readonly`   | `boolean` | `false`   | 只读模式                  |
| `minHeight`  | `string`  | `'300px'` | 编辑器最小高度            |

### Events

| 事件                | 参数     | 说明                          |
| ------------------- | -------- | ----------------------------- |
| `update:modelValue` | `string` | 内容变化时触发 (v-model 绑定) |

### Expose

| 属性/方法 | 类型         | 说明                               |
| --------- | ------------ | ---------------------------------- |
| `view`    | `EditorView` | 内部 BaseEditor 的 CodeMirror 实例 |

### 用法

```vue
<PythonEditor v-model="scriptCode" min-height="300px" />
```

---

## NumberInput

数字输入框，支持鼠标滚轮调节，失焦时提交。

### Props

| Prop         | 类型     | 默认值 | 说明             |
| ------------ | -------- | ------ | ---------------- |
| `modelValue` | `number` | —      | 当前值 (v-model) |

### Events

| 事件                | 参数     | 说明             |
| ------------------- | -------- | ---------------- |
| `update:modelValue` | `number` | 失焦或滚轮时触发 |

### 用法

```vue
<NumberInput v-model="point.x" />
```

---

## ConfirmDialog

确认对话框，基于 BaseModal。

### Props

| Prop          | 类型      | 默认值      | 说明                         |
| ------------- | --------- | ----------- | ---------------------------- |
| `visible`     | `boolean` | —           | 显示状态                     |
| `title`       | `string`  | `'Confirm'` | 标题                         |
| `message`     | `string`  | —           | 提示内容                     |
| `confirmText` | `string`  | `'OK'`      | 确认按钮文本                 |
| `cancelText`  | `string`  | `'Cancel'`  | 取消按钮文本                 |
| `danger`      | `boolean` | —           | 危险操作样式（红色确认按钮） |

### Events

| 事件      | 参数 | 说明     |
| --------- | ---- | -------- |
| `confirm` | —    | 点击确认 |
| `cancel`  | —    | 点击取消 |

### 用法

推荐通过 `useConfirm` composable 使用：

```typescript
const { visible, options, confirm, handleConfirm, handleCancel } = useConfirm();

const ok = await confirm({
  title: 'Delete',
  message: 'Are you sure?',
  confirmText: 'Delete',
  danger: true,
});
```

---

## LabelEditor

标签列表编辑器，支持增删改标签名和颜色。

### Props

| Prop         | 类型         | 默认值 | 说明               |
| ------------ | ------------ | ------ | ------------------ |
| `modelValue` | `LabelDef[]` | —      | 标签列表 (v-model) |

`LabelDef` 类型: `{ id: string; name: string; color: string; shortcut?: string }`

### Events

| 事件                | 参数         | 说明       |
| ------------------- | ------------ | ---------- |
| `update:modelValue` | `LabelDef[]` | 变更时触发 |

### 用法

```vue
<LabelEditor v-model="project.labels" />
```

---

## Toast

消息提示，配合 `useToast` composable 使用。

### Props

| Prop       | 类型            | 默认值        | 说明     |
| ---------- | --------------- | ------------- | -------- |
| `toasts`   | `ToastItem[]`   | —             | 消息列表 |
| `position` | `ToastPosition` | `'top-right'` | 显示位置 |

`ToastItem`: `{ id: number; type: 'success' | 'error' | 'info'; message: string }`

`ToastPosition`: `'top-right' | 'top-left' | 'top-center' | 'bottom-right' | 'bottom-left' | 'bottom-center'`

### Events

| 事件      | 参数 | 说明     |
| --------- | ---- | -------- |
| `dismiss` | `id` | 点击关闭 |

### 用法

```typescript
const toast = useToast();
toast.success('Saved!');
toast.error('Failed to load');
toast.info('Tip: press L to lock');
```

---

## FileButton

文件/目录选择按钮，封装 `@tauri-apps/plugin-dialog` 的 `open()`。

### Props

| Prop        | 类型                                       | 默认值  | 说明                            |
| ----------- | ------------------------------------------ | ------- | ------------------------------- |
| `directory` | `boolean`                                  | `false` | 选择目录模式                    |
| `multiple`  | `boolean`                                  | `false` | 允许多选                        |
| `filters`   | `{ name: string; extensions: string[] }[]` | —       | 文件类型过滤器                  |
| `label`     | `string`                                   | `''`    | 按钮文本（默认：Browse / 浏览） |

### Events

| 事件     | 参数                 | 说明                                             |
| -------- | -------------------- | ------------------------------------------------ |
| `change` | `string \| string[]` | 选中后触发。单选返回路径字符串，多选返回路径数组 |

### Slots

| Slot      | 说明                         |
| --------- | ---------------------------- |
| `default` | 自定义按钮内容（覆盖 label） |

### 用法

```vue
<!-- 选择目录 -->
<FileButton directory @change="dir = $event" />

<!-- 选择单个文件（带过滤器） -->
<FileButton :filters="[{ name: 'ONNX', extensions: ['onnx'] }]" @change="model = $event" />

<!-- 选择多个文件 -->
<FileButton
  multiple
  :filters="[{ name: 'Images', extensions: ['jpg', 'png'] }]"
  @change="files = $event"
/>
```

---

## SliderInput

滑块输入，封装 `<input type="range">` + 当前值显示。

### Props

| Prop         | 类型                        | 默认值   | 说明                                        |
| ------------ | --------------------------- | -------- | ------------------------------------------- |
| `modelValue` | `number`                    | —        | 当前值 (v-model)                            |
| `min`        | `number`                    | —        | 最小值                                      |
| `max`        | `number`                    | —        | 最大值                                      |
| `step`       | `number`                    | `1`      | 步长                                        |
| `label`      | `string`                    | `''`     | 标签文本                                    |
| `width`      | `string \| number`          | `'100%'` | 组件宽度                                    |
| `precision`  | `number`                    | `2`      | 值显示精度（小数位数）                      |
| `format`     | `(value: number) => string` | —        | 自定义值的显示格式（设置后 precision 失效） |

### Events

| 事件                | 参数     | 说明                                       |
| ------------------- | -------- | ------------------------------------------ |
| `update:modelValue` | `number` | 拖拽过程中持续触发（v-model 绑定）         |
| `input`             | `number` | 同 update:modelValue，便于直接监听原生语义 |
| `change`            | `number` | 拖拽结束后触发（松开鼠标时）               |

### Slots

| Slot     | 作用域                 | 说明                                                           |
| -------- | ---------------------- | -------------------------------------------------------------- |
| `header` | `{ value, formatted }` | 自定义头部。`value` 为原始数值，`formatted` 为格式化后的字符串 |

### 用法

```vue
<!-- 基础用法 -->
<SliderInput v-model="width" :min="0.5" :max="4" :step="0.5" label="Width" />

<!-- 自定义精度 -->
<SliderInput
  v-model="conf"
  :min="0.01"
  :max="0.95"
  :step="0.01"
  label="Confidence"
  :precision="2"
/>

<!-- 自定义格式化 -->
<SliderInput
  v-model="ratio"
  :min="0.5"
  :max="0.95"
  :step="0.05"
  label="Split"
  :format="v => `${Math.round(v * 100)}% train`"
/>

<!-- 自定义 header 插槽 -->
<SliderInput v-model="val" :min="0" :max="100" label="Progress">
  <template #header="{ value, formatted }">
    <span>Custom: {{ formatted }} (raw: {{ value }})</span>
  </template>
</SliderInput>
```

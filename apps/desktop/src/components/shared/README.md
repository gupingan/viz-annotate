# Shared Components

Viz Annotate 项目通用 UI 组件库。

## 组件列表

| 组件                              | 用途                    |
| --------------------------------- | ----------------------- |
| [BasePanel](#basepanel)           | 侧栏面板容器            |
| [BaseEditor](#baseeditor)         | CodeMirror 通用编辑器壳 |
| [JsonEditor](#jsoneditor)         | JSON 专用编辑器         |
| [PythonEditor](#pythoneditor)     | Python 代码编辑器       |
| [ConfirmDialog](#confirmdialog)   | 确认对话框              |
| [LabelEditor](#labeleditor)       | 标签编辑器              |
| [FileButton](#filebutton)         | 文件/目录选择按钮       |
| [CheckList](#checklist)           | 可勾选虚拟滚动列表      |
| [TransferBar](#transferbar)       | 全局传输进度指示        |
| [MultiSelectBar](#multiselectbar) | 多选选择控制条          |
| [TaskLockMask](#tasklockmask)     | 任务占用画布蒙版        |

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

## CheckList

带勾选的虚拟滚动列表。行首勾选框，行尾单条操作；顶部是全选与已选计数，底部留给批量操作。
行按虚拟窗口渲染，DOM 行数与条数无关。

泛型组件（`generic="T"`），`items` 是什么类型，插槽里的 `item` 就是什么类型。

### Props

| Prop        | 类型                      | 默认值  | 说明                                   |
| ----------- | ------------------------- | ------- | -------------------------------------- |
| `items`     | `readonly T[]`            | —       | 列表数据                               |
| `selected`  | `readonly string[]`       | —       | 选中项的 key                           |
| `keyOf`     | `(item: T) => string`     | —       | 取项的稳定标识                         |
| `disabled`  | `boolean`                 | `false` | 整表禁用                               |
| `rowHeight` | `number`                  | `40`    | 行高，虚拟窗口按它算，要包得住行内容   |
| `class`     | `HTMLAttributes['class']` | —       | 外层类名，定高用它给（超出在列表里滚） |

### Events

| 事件              | 参数       | 说明                              |
| ----------------- | ---------- | --------------------------------- |
| `update:selected` | `string[]` | 选中集变化，配 `v-model:selected` |

### Slots

| 插槽      | 作用域        | 说明                 |
| --------- | ------------- | -------------------- |
| `header`  | —             | 全选行右侧的补充内容 |
| `row`     | `{ item: T }` | 行主体               |
| `actions` | `{ item: T }` | 行尾单条操作         |
| `footer`  | —             | 底部批量操作区       |

### 用法

```vue
<CheckList v-model:selected="selected" :items="images" :key-of="i => i.name" class="h-72">
  <template #row="{ item }">{{ item.name }}</template>
  <template #actions="{ item }">
    <button @click.stop="remove(item)">删除</button>
  </template>
  <template #footer>
    <button :disabled="!selected.length" @click="download">下载所选</button>
  </template>
</CheckList>
```

行点击即切换选中，所以行内的交互元素要 `stopPropagation`。

---

## TransferBar

全局传输进度指示：标题栏下沿一条细进度条，右上角一个可点的角标。

传输在后台跑，关掉云管理弹窗也照跑，所以进度与收尾汇总不只活在弹窗里。
无 props、无 emits、无插槽，挂上即用；`onMounted` 里自己调 `transfer.init()`。

角标点击的行为按进行中的任务数分：单个任务直接打开该任务的云图面板，多个任务先出选择面板。

完成、取消、失败的汇总 toast 也在这个组件里发，不在各调用点发。

---

## MultiSelectBar

多选时的选择控制条：勾选计数、全选、反选、清空、退出多选。

批量动作不写在这里，由调用方塞进 `actions` 插槽，摆在选择动作与退出之间。
`compact` 切换窄容器排版：短文案、更紧的内边距、占满整行；空间不够时计数截短，按钮不压缩。

三个快捷键写死在组件里，不进快捷键系统：`Ctrl+A` 全选切换、`Ctrl+Shift+A` 反选、`Esc` 退出。
组合键只出现在按钮的 `title` 上，界面上不摆出来。弹层开着、或焦点在输入框里时快捷键不生效。
全选是切换：已经全选时再走一次就是清空，按钮与快捷键同一条路。

### Props

| 名称            | 类型      | 默认值  | 说明                         |
| --------------- | --------- | ------- | ---------------------------- |
| `selectedCount` | `number`  | —       | 勾选了几个                   |
| `totalCount`    | `number`  | —       | 可选的一共几个，筛选后那批   |
| `busy`          | `boolean` | `false` | 批量操作进行中，选择动作让路 |
| `compact`       | `boolean` | `false` | 窄容器排版                   |

### Events

| 事件               | 说明               |
| ------------------ | ------------------ |
| `select-all`       | 全选当前筛选后那批 |
| `invert-selection` | 反选               |
| `clear-selection`  | 清空勾选           |
| `exit-multi`       | 退出多选           |

### Slots

| 插槽      | 说明                           |
| --------- | ------------------------------ |
| `actions` | 选择动作与退出之间的批量动作区 |

### 用法

```vue
<MultiSelectBar
  compact
  :selected-count="selected.size"
  :total-count="rows.length"
  @select-all="selectAll"
  @invert-selection="invert"
  @clear-selection="clear"
  @exit-multi="exit"
>
  <template #actions>
    <Button variant="ghost" size="xs" @click="remove">删除</Button>
  </template>
</MultiSelectBar>
```

---

## TaskLockMask

任务占用某张图时铺在画布上的蒙版：吞掉指针，外圈一圈缓慢呼吸的描边。

### Props

| 名称    | 类型     | 说明             |
| ------- | -------- | ---------------- |
| `label` | `string` | 蒙版上的提示文字 |

### 用法

```vue
<main class="relative">
  <AnnotationCanvas />
  <TaskLockMask v-if="locked" label="辅助标注进行中" />
</main>
```

父容器要是定位容器，否则蒙版铺不到画布上。蒙版只吞指针不吞键盘，快捷键仍需调用方自己拦。

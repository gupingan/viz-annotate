# Settings 组件

设置面板的基础组件和状态管理。

## 架构概览

```
useSettingsSections.ts          ← 唯一数据源 + 搜索 + 滚动追踪
  ├── sections[]                ← Section/Card 结构定义 + 搜索关键词
  ├── activeId / scrollTo()     ← 滚动追踪 + 侧栏高亮
  └── searchQuery / visibleSections ← 搜索过滤

SettingsPage.vue                ← 设置页面（侧栏 + 内容区）
  │   直接渲染组件，不需要 v-if（搜索过滤由 base 组件内部处理）
  ├── GeneralSection.vue        ← 通用（首页显示 / 主题 / 语言）
  ├── WorkspaceSection.vue      ← 工作区（面板布局 / 十字辅助线 / 绘图对象 / 交互设置）
  ├── ShortcutsSection.vue      ← 快捷键（配置快捷键）
  └── AdvancedSection.vue       ← 高级（项目存储路径 / 重置设置）
```

## 基础组件

| 组件                 | 用途                   | 关键 prop                      |
| -------------------- | ---------------------- | ------------------------------ |
| `BaseSettingSection` | 页面区域容器，带大标题 | `sectionId` — 搜索过滤用       |
| `BaseSettingCard`    | 卡片容器，带可选标题   | `cardId` — 滚动追踪 + 搜索过滤 |
| `BaseSettingRow`     | 单行设置项             | `label`, `hint`, `actions`     |
| `BaseSettingDivider` | 卡片内分割线           | —                              |

### BaseSettingSection

```vue
<BaseSettingSection section-id="general" :title="t('settings.general.title')">
  <!-- cards -->
</BaseSettingSection>
```

内部通过 `isSectionCardSearched(sectionId)` 控制 `v-if`，搜索时无匹配 card 自动隐藏。

### BaseSettingCard

```vue
<BaseSettingCard card-id="general-home" :title="t('settings.sidebar.homeDisplay')">
  <!-- rows -->
</BaseSettingCard>
```

- `card-id` 用于 IntersectionObserver 滚动追踪
- 内部通过 `isCardSearched(cardId)` 控制 `v-if`，搜索时自动隐藏
- 通过 `useSettingsSections().register()` 自动注册 DOM

### BaseSettingRow

控件放哪一栏，看它是**短设置**还是**长设置**：

- **短设置** — 开关、取色器、数字框、紧凑的三选组、按钮。加 `actions`，控件进 `#actions` 槽，标签与说明靠左、控件靠右。
- **长设置** — 滑条、整宽文本输入、可拖拽预览。不加 `actions`，控件留在默认槽纵向铺满，横着压到右列会拖不准也看不清。

数值类标签**不要拼值**（别写 `线宽: 2px`）——值和单位都在控件里，用 `NumberField` 的 `unit` 显示。

```vue
<!-- 短设置：标签靠左、控件靠右 -->
<BaseSettingRow label="显示最近项目" hint="在首页顶部显示" actions>
  <template #actions>
    <Switch v-model="on" />
  </template>
</BaseSettingRow>

<!-- 短设置：数值框带单位，标题不拼值 -->
<BaseSettingRow label="线宽" hint="描边宽度" actions>
  <template #actions>
    <NumberField v-model="width" unit="px" :min="0.5" :max="10" :step="0.5" />
  </template>
</BaseSettingRow>

<!-- 长设置：整块内容留在默认槽 -->
<BaseSettingRow label="面板布局">
  <LayoutPanelPreview />
</BaseSettingRow>

<!-- 只有控件 -->
<BaseSettingRow>
  <div class="theme-grid">...</div>
</BaseSettingRow>
```

### BaseSettingDivider

```vue
<BaseSettingRow label="行1">...</BaseSettingRow>
<BaseSettingDivider />
<BaseSettingRow label="行2">...</BaseSettingRow>
```

---

## 状态管理：useSettingsSections

模块级单例，所有组件共享同一份状态。

### 数据源

`sections` 数组是唯一定义，侧栏和组件都从这里读取：

```typescript
const sections = [
  {
    id: 'general', // section id
    titleKey: 'settings.sidebar.general',
    cards: [
      {
        id: 'general-home', // card id（用于滚动追踪和搜索）
        titleKey: 'settings.sidebar.homeDisplay',
        searchKey: 'general recent projects home show display toggle',
      },
    ],
  },
];
```

### 模块级导出

```typescript
export const visibleSections; // 搜索过滤后的 section 列表（侧栏用）
```

### 函数导出（通过 useSettingsSections()）

```typescript
const {
  sections, // 原始数据
  activeId, // 当前高亮的 card id
  searchQuery, // 搜索关键词（v-model 绑定）
  visibleCardIds, // 搜索命中的 card id 集合
  isCardSearched, // (cardId) => boolean — card 是否可见
  isSectionCardSearched, // (sectionId) => boolean — section 内任意 card 可见
  isGroupActive, // (groupId) => boolean — section 内任意 card 被选中
  register, // (id, el) => void — card 注册 DOM
  setupObserver, // (scrollEl) => void — 启动 IntersectionObserver
  scrollTo, // (id) => void — 侧栏点击跳转
  destroy, // () => void — 清理 observer
} = useSettingsSections();
```

---

## 如何添加一个新设置项

### 1. 数据层

三处要一起改，缺一处前后端就对不上：

- `packages/types/src/settings.ts` 的 `AppSettings` 加字段（TS 侧）
- `apps/desktop/src-tauri/src/models/settings.rs` 的 `AppSettings` 加同名字段 + `Default`（Rust 侧）
- `apps/desktop/src/lib/config.ts` 的 `defaultSettings` 加默认值（前端兜底，Rust 读不到时用它）

字段名两边按 `#[serde(rename_all = "camelCase")]` 对齐：Rust 写 `my_field`，TS 写 `myField`。
加字段要带 `Default`，否则老 `settings.json` 反序列化时读成零值。

### 2. i18n

`packages/i18n/src/locales/en.json` 和 `zh-cn.json` 加（两份键要同步）：

```json
{
  "settings": {
    "sidebar": { "myCard": "My Setting" },
    "mySection": {
      "title": "...",
      "mySetting": "...",
      "mySettingHint": "..."
    }
  }
}
```

### 3. 注册 section

`packages/composables/src/useSettingsSections.ts` 的 `sections` 数组中添加：

```typescript
{
  id: 'my-group',
  titleKey: 'settings.sidebar.myGroup',
  cards: [
    {
      id: 'my-card',
      titleKey: 'settings.sidebar.myCard',
      searchKey: 'keywords for search',
    },
  ],
}
```

### 4. 创建组件

```vue
<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useAppStore } from '@/stores/app';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';

const { t } = useI18n();
const appStore = useAppStore();
</script>

<template>
  <BaseSettingSection section-id="my-group" :title="t('settings.mySection.title')">
    <BaseSettingCard card-id="my-card" :title="t('settings.sidebar.myCard')">
      <BaseSettingRow
        :label="t('settings.mySection.mySetting')"
        :hint="t('settings.mySection.mySettingHint')"
        actions
      >
        <template #actions>
          <button @click="...">Toggle</button>
        </template>
      </BaseSettingRow>
    </BaseSettingCard>
  </BaseSettingSection>
</template>
```

### 5. 注册到 SettingsPage

只需导入并在模板中渲染：

```vue
<MySection />
```

---

## 注意事项

- `section-id` 在 `BaseSettingSection` 上，`card-id` 在 `BaseSettingCard` 上
- `useI18n()` 只能在组件 setup 中调用，模块级用 `i18n.global.t`
- 搜索关键词写在 `searchKey` 中，空格分词
- 所有设置变更通过 `appStore.saveSettings()` 持久化
- 不需要手动写 `v-if` 控制 section/card 显示，base 组件内部处理

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { XIcon } from '@lucide/vue';
import {
  Button,
  ColorPicker,
  Slider,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from '@viz-annotate/ui';
import { rgbaToHex, getAlpha } from '@viz-annotate/utils';
import { RULER_INDICATOR_COLOR } from '@viz-annotate/canvas-vue';
import type { PanelKey } from '@viz-annotate/types';
import { useAppStore } from '@/stores/app';
import BaseSettingSection from './BaseSettingSection.vue';
import BaseSettingCard from './BaseSettingCard.vue';
import BaseSettingRow from './BaseSettingRow.vue';
import BaseSettingDivider from './BaseSettingDivider.vue';
import LayoutPanelPreview from './LayoutPanelPreview.vue';

const { t } = useI18n();
const appStore = useAppStore();

async function save() {
  await appStore.saveSettings({ ...appStore.settings });
}

// ===================== 面板布局预设 =====================

const layoutPresets = computed(() => appStore.getLayoutPresets());

/** 预设 i18n 映射（id → labelKey） */
const presetLabelKeys: Record<string, string> = {
  default: 'settings.workspace.presetDefault',
  'left-heavy': 'settings.workspace.presetLeftHeavy',
  'right-heavy': 'settings.workspace.presetRightHeavy',
  custom: 'settings.workspace.presetCustom',
};

/** 所有可选项：3 个固定预设 + custom */
const allPresetIds = [...layoutPresets.value.map(p => p.id), 'custom'];

/** 当前选择的预设 id */
const currentPresetId = computed(() => appStore.settings.workspace.panel.selectedPresetId);

/** 中转变量：交互式预览的显示数据，不涉及持久化 */
const displayLayout = reactive({
  leftLayout: [] as PanelKey[],
  rightLayout: [] as PanelKey[],
});

/** 预设切换时，从预设或 custom_layout 加载到 displayLayout */
function loadDisplayLayout(presetId: string) {
  if (presetId === 'custom') {
    const cl = appStore.settings.workspace.panel.customLayout;
    displayLayout.leftLayout.splice(0, displayLayout.leftLayout.length, ...cl.leftLayout);
    displayLayout.rightLayout.splice(0, displayLayout.rightLayout.length, ...cl.rightLayout);
  } else {
    const preset = layoutPresets.value.find(p => p.id === presetId);
    if (preset) {
      displayLayout.leftLayout.splice(0, displayLayout.leftLayout.length, ...preset.leftLayout);
      displayLayout.rightLayout.splice(0, displayLayout.rightLayout.length, ...preset.rightLayout);
    }
  }
}

// 初始化 + 监听 selected_preset_id 变化（含外部 resetPanelSettings 等场景）
loadDisplayLayout(currentPresetId.value);
watch(currentPresetId, id => loadDisplayLayout(id));

/** 应用指定的预设 */
function applyPreset(id: string) {
  appStore.settings.workspace.panel.selectedPresetId = id;
  save();
}

/** 交互式预设拖拽回调：将拖拽结果写入 custom_layout，自动切到 custom */
function onCustomLayoutChange(left: PanelKey[], right: PanelKey[]) {
  const cl = appStore.settings.workspace.panel.customLayout;
  cl.leftLayout.splice(0, cl.leftLayout.length, ...left);
  cl.rightLayout.splice(0, cl.rightLayout.length, ...right);
  appStore.settings.workspace.panel.selectedPresetId = 'custom';
  appStore.persistSettings();
}

/** 十字辅助线不透明度 */
const auxiliaryAlpha = computed(() =>
  getAlpha(appStore.settings.workspace.drawing.auxiliary.color),
);

/** 颜色变化时更新辅助线颜色 */
function onColorPickerChange(hex: string) {
  const alpha = getAlpha(appStore.settings.workspace.drawing.auxiliary.color);
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  appStore.settings.workspace.drawing.auxiliary.color = `rgba(${r},${g},${b},${alpha})`;
  save();
}

/** 不透明度变化时更新辅助线颜色 */
function onAlphaChange(alpha: number) {
  const hex = rgbaToHex(appStore.settings.workspace.drawing.auxiliary.color);
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  appStore.settings.workspace.drawing.auxiliary.color = `rgba(${r},${g},${b},${alpha})`;
  save();
}

// ===================== 鼠标指示线 =====================

/**
 * 指示线颜色。
 *
 * 空字符串表示「用预设色」，而取色器只能表达具体颜色，所以回显时补上预设；
 * 取色器写出的值则直接成为覆盖值。
 */
const indicatorColor = computed(
  () => appStore.settings.workspace.drawing.ruler.indicator.color || RULER_INDICATOR_COLOR,
);

function onIndicatorColor(v: string) {
  appStore.settings.workspace.drawing.ruler.indicator.color = v;
  save();
}

function onIndicatorColorReset() {
  appStore.settings.workspace.drawing.ruler.indicator.color = '';
  save();
}
</script>

<template>
  <BaseSettingSection section-id="workspace" :title="t('settings.workspace.title')">
    <!-- 面板布局 -->
    <BaseSettingCard card-id="workspace-panels" :title="t('settings.sidebar.panelPositions')">
      <!-- 预设布局 -->
      <BaseSettingRow :label="t('settings.workspace.layoutPreset')">
        <ToggleGroup
          type="single"
          variant="outline"
          class="w-full gap-3"
          :model-value="currentPresetId"
          @update:model-value="
            (v: any) => {
              if (v) applyPreset(v);
            }
          "
        >
          <ToggleGroupItem
            v-for="id in allPresetIds"
            :key="id"
            :value="id"
            class="h-auto flex-1 flex-col gap-2 py-3 data-[state=on]:border-primary data-[state=on]:bg-primary/10"
          >
            <LayoutPanelPreview
              :left_layout="
                id === 'custom'
                  ? appStore.settings.workspace.panel.customLayout.leftLayout
                  : layoutPresets.find(p => p.id === id)!.leftLayout
              "
              :right_layout="
                id === 'custom'
                  ? appStore.settings.workspace.panel.customLayout.rightLayout
                  : layoutPresets.find(p => p.id === id)!.rightLayout
              "
              size="sm"
            />
            <span class="text-xs font-medium">{{
              t(presetLabelKeys[id] ?? 'settings.workspace.presetCustom')
            }}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </BaseSettingRow>

      <BaseSettingDivider />

      <!-- 自定义布局：拖拽面板到不同区域 -->
      <BaseSettingRow :label="t('settings.workspace.customLayout')">
        <div class="w-full">
          <LayoutPanelPreview
            :left_layout="displayLayout.leftLayout"
            :right_layout="displayLayout.rightLayout"
            @change="onCustomLayoutChange"
            interactive
          />
          <p class="mt-1.5 text-[11px] text-muted-foreground">
            {{ t('settings.workspace.customLayoutHint') }}
          </p>
        </div>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 十字辅助线 -->
    <BaseSettingCard card-id="workspace-auxiliary" :title="t('settings.sidebar.auxiliary')">
      <BaseSettingRow :label="t('settings.workspace.auxiliary.enabled')">
        <Switch
          :model-value="appStore.settings.workspace.drawing.auxiliary.enabled"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.workspace.drawing.auxiliary.enabled = v;
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.workspace.auxiliary.color')">
        <ColorPicker
          :model-value="rgbaToHex(appStore.settings.workspace.drawing.auxiliary.color)"
          :alpha="auxiliaryAlpha"
          size="lg"
          @update:model-value="onColorPickerChange"
          @update:alpha="onAlphaChange"
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="
          t('settings.workspace.auxiliary.width', {
            value: appStore.settings.workspace.drawing.auxiliary.lineWidth,
          })
        "
      >
        <Slider
          :model-value="[appStore.settings.workspace.drawing.auxiliary.lineWidth]"
          :min="0.5"
          :max="4"
          :step="0.5"
          @update:model-value="
            (v: any) => {
              appStore.settings.workspace.drawing.auxiliary.lineWidth = v[0];
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.workspace.auxiliary.style')">
        <ToggleGroup
          type="single"
          variant="outline"
          class="gap-2"
          :model-value="appStore.settings.workspace.drawing.auxiliary.lineStyle"
          @update:model-value="
            (v: any) => {
              if (v) {
                appStore.settings.workspace.drawing.auxiliary.lineStyle = v;
                save();
              }
            }
          "
        >
          <ToggleGroupItem
            v-for="s in ['solid', 'dashed', 'dotted'] as const"
            :key="s"
            :value="s"
            class="h-8 gap-1.5 text-xs"
          >
            <span class="inline-block h-0 w-6 border-t-2" :style="{ borderStyle: s }" />
            {{ s }}
          </ToggleGroupItem>
        </ToggleGroup>
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 画布：标尺与吸附 -->
    <BaseSettingCard card-id="workspace-canvas" :title="t('settings.sidebar.canvas')">
      <BaseSettingRow
        :label="t('settings.workspace.rulerEnabled')"
        :hint="t('settings.workspace.rulerEnabledHint')"
      >
        <Switch
          :model-value="appStore.settings.workspace.drawing.ruler.enabled"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.workspace.drawing.ruler.enabled = v;
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.workspace.rulerIndicator')">
        <Switch
          :model-value="appStore.settings.workspace.drawing.ruler.indicator.enabled"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.workspace.drawing.ruler.indicator.enabled = v;
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="t('settings.workspace.rulerIndicatorColor')"
        :hint="t('settings.workspace.rulerIndicatorColorHint')"
      >
        <div class="flex items-center gap-1">
          <ColorPicker
            :model-value="indicatorColor"
            size="lg"
            @update:model-value="onIndicatorColor"
          />
          <Button
            v-if="appStore.settings.workspace.drawing.ruler.indicator.color"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground"
            @click="onIndicatorColorReset"
          >
            <XIcon />
          </Button>
        </div>
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.workspace.snapEnabled')">
        <Switch
          :model-value="appStore.settings.workspace.drawing.snap.enabled"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.workspace.drawing.snap.enabled = v;
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.workspace.snapGrid')">
        <Switch
          :model-value="appStore.settings.workspace.drawing.snap.gridSnap"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.workspace.drawing.snap.gridSnap = v;
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow :label="t('settings.workspace.snapEdge')">
        <Switch
          :model-value="appStore.settings.workspace.drawing.snap.edgeSnap"
          @update:model-value="
            (v: boolean) => {
              appStore.settings.workspace.drawing.snap.edgeSnap = v;
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="
          t('settings.workspace.snapGridSize', {
            value: appStore.settings.workspace.drawing.snap.gridSize,
          })
        "
        :hint="t('settings.workspace.snapGridSizeHint')"
      >
        <Slider
          :model-value="[appStore.settings.workspace.drawing.snap.gridSize]"
          :min="10"
          :max="200"
          :step="10"
          @update:model-value="
            (v: any) => {
              appStore.settings.workspace.drawing.snap.gridSize = v[0];
              save();
            }
          "
        />
      </BaseSettingRow>
    </BaseSettingCard>

    <!-- 绘图对象 -->
    <BaseSettingCard card-id="workspace-drawing" :title="t('settings.sidebar.drawingTools')">
      <BaseSettingRow
        :label="
          t('settings.workspace.lineWidth', {
            value: appStore.settings.workspace.drawing.lineWidth,
          })
        "
        :hint="t('settings.workspace.lineWidthHint')"
      >
        <Slider
          :model-value="[appStore.settings.workspace.drawing.lineWidth]"
          :min="0.5"
          :max="10"
          :step="0.5"
          @update:model-value="
            (v: any) => {
              appStore.settings.workspace.drawing.lineWidth = v[0];
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="
          t('settings.workspace.handleSize', {
            value: appStore.settings.workspace.drawing.resizeHandleSize,
          })
        "
        :hint="t('settings.workspace.handleSizeHint')"
      >
        <Slider
          :model-value="[appStore.settings.workspace.drawing.resizeHandleSize]"
          :min="4"
          :max="12"
          :step="1"
          @update:model-value="
            (v: any) => {
              appStore.settings.workspace.drawing.resizeHandleSize = v[0];
              save();
            }
          "
        />
      </BaseSettingRow>
      <BaseSettingDivider />
      <BaseSettingRow
        :label="
          t('settings.workspace.labelFontSize', {
            value: appStore.settings.workspace.drawing.labelFontSize,
          })
        "
        :hint="t('settings.workspace.labelFontSizeHint')"
      >
        <Slider
          :model-value="[appStore.settings.workspace.drawing.labelFontSize]"
          :min="8"
          :max="20"
          :step="1"
          @update:model-value="
            (v: any) => {
              appStore.settings.workspace.drawing.labelFontSize = v[0];
              save();
            }
          "
        />
      </BaseSettingRow>
    </BaseSettingCard>
  </BaseSettingSection>
</template>

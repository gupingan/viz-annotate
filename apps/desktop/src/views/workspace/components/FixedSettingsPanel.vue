<script setup lang="ts">
/**
 * Fixed 系工具（fixed_rect / fixed_obb / line_obb）的预设参数面板。
 *
 * 原本这些控件直接铺在 toolbar 上，一排 W/H/Ref/Rot 要占约 200px，
 * 挤占工具按钮的溢出预算（recalcOverflow 按 90px/钮估算）。
 * 现在抽成独立面板，由工具按钮的 HoverCard 悬浮弹出，toolbar 只保留按钮本身。
 *
 * 各工具消费的字段并不一致（引擎侧 ToolConfig 是 Record<string,unknown> + !=null 守卫，
 * 拼错的键会被静默忽略），所以按工具裁剪控件：
 * - line_obb 只吃 height：长度由拖拽距离决定，引擎的 rectWidth / anchor 均不生效
 * - fixed_obb 额外吃 angle（单位：度）
 */
import type { DrawTool } from '@viz-annotate/types';
import { useI18n } from 'vue-i18n';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
  NumberField,
} from '@viz-annotate/ui';

const { t } = useI18n();

const props = defineProps<{
  tool: DrawTool;
  fixedSettings: {
    width: number;
    height: number;
    reference: 'center' | 'top-left' | 'bottom-right';
    rotation: number;
  };
}>();

const emit = defineEmits<{
  updateFixedSettings: [
    settings: Partial<{
      width: number;
      height: number;
      reference: 'center' | 'top-left' | 'bottom-right';
      rotation: number;
    }>,
  ];
}>();

const referenceOptions = [
  { value: 'center', labelKey: 'workspace.fixed.referenceCenter' },
  { value: 'top-left', labelKey: 'workspace.fixed.referenceTopLeft' },
  { value: 'bottom-right', labelKey: 'workspace.fixed.referenceBottomRight' },
];

/** 宽 / 参考点只对 fixed_rect、fixed_obb 有意义 */
const showWidthAndRef = () => props.tool !== 'line_obb';
/** 预设角度只有 FixedOBBTool 消费 */
const showRotation = () => props.tool === 'fixed_obb';
</script>

<template>
  <div class="flex items-center gap-2.5 whitespace-nowrap">
    <div
      v-if="showWidthAndRef()"
      class="flex shrink-0 items-center gap-1.5 text-[11px] text-secondary-foreground"
    >
      <span class="font-medium">{{ t('workspace.fixed.widthLabel') }}</span>
      <!--
        数字框宽度必须显式给足：NumberField 内部 stepper 占 24px、容器边框 2px、
        输入区左右 padding 默认 20px，扣完只剩 text-area。
        w-14(56px) 时 text-area ≈ 9px → 只够显示 1 位数字；
        w-20(80px) + px-1.5 → text-area ≈ 41px → 5 位数字（含 Rot 的负号）可完整显示。
      -->
      <NumberField
        :model-value="fixedSettings.width"
        :min="1"
        size="sm"
        class="w-20"
        input-class="px-1.5"
        @update:model-value="(v: number) => emit('updateFixedSettings', { width: v })"
      />
    </div>

    <div class="flex shrink-0 items-center gap-1.5 text-[11px] text-secondary-foreground">
      <span class="font-medium">{{ t('workspace.fixed.heightLabel') }}</span>
      <NumberField
        :model-value="fixedSettings.height"
        :min="1"
        size="sm"
        class="w-20"
        input-class="px-1.5"
        @update:model-value="(v: number) => emit('updateFixedSettings', { height: v })"
      />
    </div>

    <div
      v-if="showWidthAndRef()"
      class="flex shrink-0 items-center gap-1.5 text-[11px] text-secondary-foreground"
    >
      <span class="font-medium">{{ t('workspace.fixed.referenceLabel') }}</span>
      <Select
        :model-value="fixedSettings.reference"
        @update:model-value="(v: any) => emit('updateFixedSettings', { reference: v })"
      >
        <!-- 116px 而非 90px：chevron 占 16px + gap 6px + padding 12px，
             90px 只剩 54px 文本区，"Bottom-right" 会被 line-clamp-1 截断 -->
        <SelectTrigger class="h-5 w-[116px] px-1.5 text-[11px]">
          <SelectValue />
        </SelectTrigger>
        <!--
          两个 prop 都是「别把外层悬浮面板一起带走」的保险，缺一条就复现「点下拉、鼠标一动整个
          面板就没了」：
          1. :disable-outside-pointer-events="false"：Select 的 DismissableLayer 默认是模态的，
             打开时给 body 写 pointer-events:none，并把比它早注册的悬浮面板整块置成
             pointer-events:none（控件点不进去，指针也不再命中面板）。关掉这层模态，
             面板和整个应用都保持可点；点面板别处仍会正常关掉下拉（pointerDownOutside 照发）。
          2. :portal="false"：浮层就地渲染，留在悬浮面板的 DOM 子树里。虽然面板被点过之后
             就不再因指针移出而关（见 packages/ui/src/hover-card/hold.ts），但留在子树里
             仍是最省事的定位：面板挪动时浮层跟着走，点浮层也算点在面板里，不多一层 portal。
        -->
        <SelectContent :portal="false" :disable-outside-pointer-events="false">
          <SelectGroup>
            <SelectItem v-for="opt in referenceOptions" :key="opt.value" :value="opt.value">{{
              t(opt.labelKey)
            }}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>

    <!-- Rot：FixedOBBTool 的预设角度（度），与详情面板里选中 OBB 的实时角度是两回事 -->
    <div
      v-if="showRotation()"
      class="flex shrink-0 items-center gap-1.5 text-[11px] text-secondary-foreground"
    >
      <span class="font-medium">{{ t('workspace.fixed.rotationLabel') }}</span>
      <NumberField
        :model-value="fixedSettings.rotation"
        :min="-360"
        :max="360"
        size="sm"
        class="w-20"
        input-class="px-1.5"
        @update:model-value="(v: number) => emit('updateFixedSettings', { rotation: v })"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { computed, ref, watch } from 'vue';
import { cn } from '@viz-annotate/utils';
import { i18n } from '@viz-annotate/i18n';
import {
  ColorAreaArea,
  ColorAreaRoot,
  ColorAreaThumb,
  ColorFieldInput,
  ColorFieldRoot,
  ColorSliderRoot,
  ColorSliderThumb,
  ColorSliderTrack,
  ColorSwatchPickerItem,
  ColorSwatchPickerItemIndicator,
  ColorSwatchPickerRoot,
  PopoverRoot,
  PopoverContent,
  PopoverTrigger,
  getAreaBackgroundStyle,
  getSliderBackgroundStyle,
  parseColor,
} from 'reka-ui';
import type { AcceptableValue, ColorAreaRootProps } from 'reka-ui';
import { PipetteIcon } from '@lucide/vue';

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    /** 透明度 0-1，传入则显示 alpha 滑块 */
    alpha?: number;
    presets?: string[];
    showPresets?: boolean;
    showInput?: boolean;
    size?: 'sm' | 'default' | 'lg';
    class?: HTMLAttributes['class'];
    contentClass?: HTMLAttributes['class'];
  }>(),
  {
    modelValue: '#3b82f6',
    presets: () => [
      '#ef4444',
      '#f97316',
      '#eab308',
      '#22c55e',
      '#06b6d4',
      '#3b82f6',
      '#8b5cf6',
      '#ec4899',
      '#f43f5e',
      '#14b8a6',
      '#84cc16',
      '#a855f7',
    ],
    showPresets: true,
    showInput: true,
    size: 'default',
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'update:alpha': [value: number];
}>();

const open = ref(false);
const color = ref(props.modelValue || '#3b82f6');
const colorSpace: ColorAreaRootProps['colorSpace'] = 'hsb';
const internalAlpha = ref(props.alpha ?? 1);

const parsed = computed(() => {
  try {
    return parseColor(color.value);
  } catch {
    return parseColor('#000000');
  }
});

/** 修正 alpha 后的 Color 对象，用于 alpha 滑块定位 */
const parsedWithAlpha = computed(() => ({
  ...parsed.value,
  alpha: internalAlpha.value,
}));

watch(
  () => props.modelValue,
  v => {
    if (v && v !== color.value) color.value = v;
  },
);

watch(
  () => props.alpha,
  v => {
    if (v !== undefined && v !== internalAlpha.value) internalAlpha.value = v;
  },
);

const hasAlpha = computed(() => props.alpha !== undefined);

function onChange(v: string | { toString(): string }) {
  const hex = typeof v === 'string' ? v : String(v);
  color.value = hex;
  emit('update:modelValue', hex);
}

function onSwatch(v: AcceptableValue) {
  if (typeof v === 'string') onChange(v);
}

function onAlphaSlide(v: string | { toString(): string }) {
  const s = String(v);
  let a: number | undefined;
  // 纯数字 (0-1)
  const num = parseFloat(s);
  if (!isNaN(num) && num >= 0 && num <= 1 && !s.includes('#') && !s.includes('rgb')) {
    a = num;
  }
  // rgba 格式
  if (a === undefined) {
    const m = s.match(/rgba?\([^)]*\)/);
    if (m) {
      const parts = m[0].match(/[\d.]+/g);
      if (parts && parts.length >= 4) a = parseFloat(parts[3]!);
    }
  }
  // hex8 格式
  if (a === undefined && s.length === 9 && s.startsWith('#')) {
    const byte = parseInt(s.slice(7, 9), 16);
    a = (byte >= 248 ? 255 : byte) / 255; // >= f8 snap to ff
  }
  if (a !== undefined && !isNaN(a)) {
    internalAlpha.value = a >= 0.991 ? 1 : Math.round(a * 100) / 100;
    emit('update:alpha', internalAlpha.value);
  }
}

const sizeClasses = computed(() => ({ sm: 'size-5', default: 'size-7', lg: 'size-9' })[props.size]);

const alphaPercent = computed(() => Math.round(internalAlpha.value * 100));

/** 内置文案跟界面语言走。全局实例不要求宿主装 i18n 插件，useI18n 要求 */
const t = i18n.global.t;
</script>

<template>
  <PopoverRoot v-model:open="open" :modal="false">
    <PopoverTrigger as-child>
      <button
        type="button"
        :class="
          cn(
            'border-border hover:border-primary/40 focus-visible:border-primary shrink-0 cursor-pointer rounded-md border p-0.5 transition-all focus-visible:outline-none',
            sizeClasses,
            props.class,
          )
        "
      >
        <!-- 透明棋盘格背景 + 颜色叠加 -->
        <span class="relative block size-full overflow-hidden rounded-[3px]">
          <span
            class="absolute inset-0 rounded-[3px]"
            style="
              background-image:
                linear-gradient(45deg, #ccc 25%, transparent 25%),
                linear-gradient(-45deg, #ccc 25%, transparent 25%),
                linear-gradient(45deg, transparent 75%, #ccc 75%),
                linear-gradient(-45deg, transparent 75%, #ccc 75%);
              background-size: 6px 6px;
              background-position:
                0 0,
                0 3px,
                3px -3px,
                -3px 0px;
            "
          />
          <span
            class="absolute inset-0 rounded-[3px]"
            :style="{ background: modelValue, opacity: hasAlpha ? internalAlpha : 1 }"
          />
        </span>
      </button>
    </PopoverTrigger>

    <PopoverContent
      :side-offset="8"
      align="start"
      :class="
        cn(
          'border-border bg-popover text-popover-foreground z-40 w-56 rounded-lg border p-2.5 shadow-md outline-none',
          props.contentClass,
        )
      "
    >
      <div class="flex flex-col gap-2">
        <!-- 2D 色域 -->
        <ColorAreaRoot
          :model-value="color"
          :color-space="colorSpace"
          x-channel="saturation"
          y-channel="brightness"
          class="relative h-36 w-full touch-none select-none overflow-hidden rounded-md"
          @update:model-value="onChange"
          @pointerdown.stop
        >
          <ColorAreaArea
            class="size-full rounded-md"
            :style="getAreaBackgroundStyle(parsed, 'saturation', 'brightness', colorSpace)"
          />
          <ColorAreaThumb
            class="pointer-events-none block size-3.5 rounded-full border-2 border-white shadow-md outline-none ring-1 ring-black/15"
          />
        </ColorAreaRoot>

        <!-- 色相滑块 -->
        <ColorSliderRoot
          :model-value="color"
          channel="hue"
          :color-space="colorSpace"
          class="relative flex h-5 w-full touch-none select-none items-center"
          @update:model-value="onChange"
          @pointerdown.stop
        >
          <ColorSliderTrack
            class="h-2 w-full rounded-full"
            :style="getSliderBackgroundStyle(parsed, 'hue', colorSpace)"
          />
          <ColorSliderThumb
            class="pointer-events-none block size-3.5 shrink-0 rounded-full border-2 border-white shadow-md outline-none ring-1 ring-black/15"
          />
        </ColorSliderRoot>

        <!-- 透明度滑块 -->
        <div v-if="hasAlpha" class="flex flex-col gap-1" @pointerdown.stop>
          <ColorSliderRoot
            :model-value="parsedWithAlpha"
            channel="alpha"
            :color-space="colorSpace"
            class="relative flex h-5 w-full touch-none select-none items-center"
            @update:model-value="onAlphaSlide"
          >
            <ColorSliderTrack class="relative h-2 w-full overflow-hidden rounded-full">
              <!-- 棋盘格 -->
              <div
                class="absolute inset-0"
                style="
                  background-image:
                    linear-gradient(45deg, #ccc 25%, transparent 25%),
                    linear-gradient(-45deg, #ccc 25%, transparent 25%),
                    linear-gradient(45deg, transparent 75%, #ccc 75%),
                    linear-gradient(-45deg, transparent 75%, #ccc 75%);
                  background-size: 8px 8px;
                  background-position:
                    0 0,
                    0 4px,
                    4px -4px,
                    -4px 0px;
                "
              />
              <div
                class="absolute inset-0 rounded-full"
                :style="{ background: `linear-gradient(to right, transparent, ${color})` }"
              />
            </ColorSliderTrack>
            <ColorSliderThumb
              class="pointer-events-none block size-3.5 shrink-0 rounded-full border-2 border-white shadow-md outline-none ring-1 ring-black/15"
            />
          </ColorSliderRoot>
          <div class="flex items-center justify-between px-0.5">
            <span class="text-foreground-muted text-[10px]">{{ t('common.alpha') }}</span>
            <span class="text-foreground-muted font-mono text-[10px]">{{ alphaPercent }}%</span>
          </div>
        </div>

        <!-- Hex 输入 -->
        <div v-if="showInput" class="flex items-center gap-1.5">
          <ColorFieldRoot
            :model-value="color"
            class="bg-elevated shadow-[shadow:var(--field-shadow)] focus-within:shadow-[shadow:var(--field-shadow-focus)] flex h-7 flex-1 items-center rounded-md px-2 transition-all"
            @update:model-value="onChange"
          >
            <span class="text-foreground-muted mr-0.5 select-none text-[10px]">#</span>
            <ColorFieldInput class="w-full bg-transparent font-mono text-xs outline-none" />
          </ColorFieldRoot>
          <label
            class="text-foreground-muted hover:text-foreground border-border relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors"
          >
            <PipetteIcon class="size-3.5" />
            <input
              type="color"
              :value="color"
              class="absolute inset-0 size-full cursor-pointer opacity-0"
              @input="onChange(($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>

        <!-- 预设色板 -->
        <div v-if="showPresets && presets.length">
          <ColorSwatchPickerRoot v-model="color" @update:model-value="onSwatch">
            <div class="flex flex-wrap gap-1">
              <ColorSwatchPickerItem
                v-for="c in presets"
                :key="c"
                :value="c"
                class="focus-visible:border-primary relative size-4 cursor-pointer rounded border border-transparent transition-transform hover:scale-110 active:scale-95 focus-visible:outline-none"
              >
                <span
                  class="block size-full rounded ring-1 ring-inset ring-black/10"
                  :style="{ background: c }"
                />
                <ColorSwatchPickerItemIndicator
                  class="absolute inset-0 flex items-center justify-center rounded ring-2 ring-inset ring-white"
                >
                  <svg
                    class="size-2 drop-shadow"
                    viewBox="0 0 12 12"
                    fill="none"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <path
                      d="M2 6l3 3 5-6"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </ColorSwatchPickerItemIndicator>
              </ColorSwatchPickerItem>
            </div>
          </ColorSwatchPickerRoot>
        </div>
      </div>
    </PopoverContent>
  </PopoverRoot>
</template>

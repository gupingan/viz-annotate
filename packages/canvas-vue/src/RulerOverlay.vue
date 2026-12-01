<script setup lang="ts">
/**
 * RulerOverlay — 标尺叠加层。
 *
 * 绝对定位铺满容器，不参与场景图：左上角方块、顶部水平标尺、左侧垂直标尺，
 * 以及跟随鼠标的指示线与刻度值气泡。
 *
 * 刻度值是世界坐标并跟着刻度取整；指示线的刻度值保留小数位，因为它要即时跟随指针，
 * 取整就看不出指针压在哪两条刻度之间了。
 *
 * 样式全部自带（scoped CSS），不依赖宿主的 Tailwind 配置：
 * 包的 content glob 扫不到这里，用工具类等于把外观交给宿主碰运气。
 */
import { computed } from 'vue';
import {
  chipAlign,
  computeRulerMarks,
  formatRulerValue,
  indicatorChipFont,
  indicatorChipHeight,
  indicatorLabelColor,
  type RulerPointer,
  type RulerViewportState,
  type ResolvedRulerConfig,
} from './ruler';

const props = defineProps<{
  /** 已补全默认值的标尺配置 */
  config: ResolvedRulerConfig;
  /** 视口状态（由外层轮询提供） */
  state: RulerViewportState;
  /** 容器尺寸 px */
  width: number;
  height: number;
  /** 指针在容器内的位置；null = 不在画布上 */
  pointer: RulerPointer | null;
}>();

const marks = computed(() =>
  computeRulerMarks(props.state, {
    size: props.config.size,
    step: props.config.step,
    width: props.width,
    height: props.height,
  }),
);

// ── 指示线 ──

interface IndicatorLayout {
  x: number;
  y: number;
  size: number;
  chipH: number;
  chipFont: number;
  color: string;
  labelColor: string;
  xLabel: string;
  yLabel: string;
  hAlign: 'start' | 'center' | 'end';
  above: boolean;
}

const indicator = computed<IndicatorLayout | null>(() => {
  const p = props.pointer;
  if (!props.config.indicatorEnabled || !p) return null;
  const { size, indicatorColor: color } = props.config;
  const { scale, offsetX, offsetY } = props.state;
  const chipH = indicatorChipHeight(size, props.config.fontSize);
  return {
    x: p.x,
    y: p.y,
    size,
    chipH,
    chipFont: indicatorChipFont(chipH),
    color,
    labelColor: indicatorLabelColor(color),
    xLabel: formatRulerValue((p.x - offsetX) / scale),
    yLabel: formatRulerValue((p.y - offsetY) / scale),
    hAlign: chipAlign(p.x, props.width),
    // 纵向气泡贴在横线「上方」，上方塞不下才翻到线下方
    above: p.y - 1 - chipH >= 0,
  };
});

/** 水平标尺气泡：压在竖线顶端，快贴到左右边缘时翻到线的另一侧 */
function hChipStyle(i: IndicatorLayout) {
  const gap = 4;
  const base = {
    top: '1px',
    height: `${i.chipH}px`,
    lineHeight: `${i.chipH}px`,
    fontSize: `${i.chipFont}px`,
  };
  if (i.hAlign === 'start') return { ...base, left: `${i.x + gap}px` };
  if (i.hAlign === 'end') return { ...base, right: `${props.width - i.x + gap}px` };
  return { ...base, left: `${i.x}px`, transform: 'translateX(-50%)' };
}

/** 垂直标尺气泡：贴在横线上方，左边对齐标尺带起点 */
function vChipStyle(i: IndicatorLayout) {
  return {
    left: '2px',
    top: `${i.above ? i.y - 1 - i.chipH : i.y + 1}px`,
    height: `${i.chipH}px`,
    lineHeight: `${i.chipH}px`,
    fontSize: `${i.chipFont}px`,
  };
}

/** 刻度线与外框：两者默认同色（RULER_LINE_COLOR），可分别用 borderColor / tickColor 覆盖 */
function hairline() {
  return props.config.borderColor;
}

function tickLine() {
  return props.config.tickColor;
}
</script>

<template>
  <div class="ruler-overlay">
    <!-- 左上角方块 -->
    <div
      class="ruler-corner"
      :style="{
        width: config.size + 'px',
        height: config.size + 'px',
        background: config.background,
        borderRight: '1px solid ' + hairline(),
        borderBottom: '1px solid ' + hairline(),
      }"
    />

    <!-- 顶部水平标尺 -->
    <div
      class="ruler-band ruler-band-h"
      :style="{
        left: config.size + 'px',
        height: config.size + 'px',
        background: config.background,
        borderBottom: '1px solid ' + hairline(),
      }"
    >
      <div class="ruler-band-inner">
        <span
          v-for="m in marks.horizontal"
          :key="'h' + m.pos"
          class="ruler-mark ruler-mark-h"
          :style="{
            left: m.pos - config.size + 'px',
            borderLeft: '1px solid ' + tickLine(),
            fontSize: config.fontSize,
            fontFamily: config.fontFamily,
            color: config.color,
          }"
          >{{ m.label }}</span
        >
      </div>
    </div>

    <!-- 左侧垂直标尺 -->
    <div
      class="ruler-band ruler-band-v"
      :style="{
        top: config.size + 'px',
        width: config.size + 'px',
        background: config.background,
        borderRight: '1px solid ' + hairline(),
      }"
    >
      <div class="ruler-band-inner">
        <span
          v-for="m in marks.vertical"
          :key="'v' + m.pos"
          class="ruler-mark ruler-mark-v"
          :style="{
            top: m.pos - config.size + 'px',
            borderTop: '1px solid ' + tickLine(),
            fontSize: config.fontSize,
            fontFamily: config.fontFamily,
            color: config.color,
          }"
          >{{ m.label }}</span
        >
      </div>
    </div>

    <!-- 鼠标指示线：只画在标尺带上，用色区别于常规刻度线 -->
    <template v-if="indicator">
      <div
        class="ruler-indicator"
        :style="{
          left: indicator.x + 'px',
          top: '0',
          width: '1px',
          height: indicator.size + 'px',
          background: indicator.color,
        }"
      />
      <div
        class="ruler-indicator"
        :style="{
          left: '0',
          top: indicator.y + 'px',
          width: indicator.size + 'px',
          height: '1px',
          background: indicator.color,
        }"
      />

      <!-- 指示线刻度值：贴在指示线上方，气泡底色即指示线色 -->
      <div
        class="ruler-chip"
        :style="{
          ...hChipStyle(indicator),
          background: indicator.color,
          color: indicator.labelColor,
        }"
      >
        {{ indicator.xLabel }}
      </div>
      <div
        class="ruler-chip"
        :style="{
          ...vChipStyle(indicator),
          background: indicator.color,
          color: indicator.labelColor,
        }"
      >
        {{ indicator.yLabel }}
      </div>
    </template>
  </div>
</template>

<style scoped>
.ruler-overlay {
  position: absolute;
  inset: 0;
  z-index: 10;
  /* 整层先放行指针：指示线和刻度气泡是瞬时叠加，挡住画布就没法画了 */
  pointer-events: none;
  user-select: none;
}

/* 标尺本体要吃掉指针事件 —— 不挡的话点标尺会穿到画布上，
   把压在标尺底下的形状点中甚至拖走 */
.ruler-corner,
.ruler-band {
  pointer-events: auto;
}

.ruler-corner {
  position: absolute;
  left: 0;
  top: 0;
  box-sizing: border-box;
}

.ruler-band {
  position: absolute;
  overflow: hidden;
  box-sizing: border-box;
}

.ruler-band-h {
  top: 0;
  right: 0;
}

.ruler-band-v {
  left: 0;
  bottom: 0;
}

.ruler-band-inner {
  position: relative;
  width: 100%;
  height: 100%;
}

.ruler-mark {
  position: absolute;
  display: flex;
  box-sizing: border-box;
  white-space: nowrap;
}

/* 水平标尺刻度：贴在带底，文字压在刻度线右侧 */
.ruler-mark-h {
  top: 0;
  height: 100%;
  align-items: flex-end;
  padding-left: 2px;
}

/* 垂直标尺刻度：贴在带右，文字压在刻度线上方 */
.ruler-mark-v {
  left: 0;
  width: 100%;
  align-items: center;
  justify-content: flex-end;
  padding-right: 2px;
}

.ruler-indicator {
  position: absolute;
}

/* 指示线刻度值气泡：底色即指示线色，前景按亮度反选，永远和常规刻度值不是一个色 */
.ruler-chip {
  position: absolute;
  box-sizing: border-box;
  padding: 0 4px;
  border-radius: 2px;
  font-family: monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 140px;
}
</style>

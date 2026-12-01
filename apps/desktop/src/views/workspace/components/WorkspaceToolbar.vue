<script setup lang="ts">
/** 工作台底部工具条：工具切换、缩放、面板开关与计数。 */
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { DrawTool } from '@viz-annotate/types';
import {
  Button,
  Separator,
  Kbd,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Slider,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
  FocusScope,
} from '@viz-annotate/ui';
import { Icon, type IconName } from '@/components/icons';
import FixedSettingsPanel from './FixedSettingsPanel.vue';

const { t } = useI18n();

const props = defineProps<{
  tools: { tool: DrawTool; icon: IconName; labelKey: string; slot: number }[];
  activeTool: DrawTool;
  currentImageIndex: number;
  imageCount: number;
  canvasScale: number;
  annotationCount: number;
  selectedCount: number;
  activeLabelName: string;
  activeLabelColor: string;
  mousePos: { x: number; y: number } | null;
  leftPanelVisible: boolean;
  rightPanelVisible: boolean;
  agentPanelVisible: boolean;
  fixedSettings: {
    width: number;
    height: number;
    reference: 'center' | 'top-left' | 'bottom-right';
    rotation: number;
  };
}>();

const emit = defineEmits<{
  selectTool: [tool: DrawTool];
  updateFixedSettings: [
    settings: Partial<{
      width: number;
      height: number;
      reference: 'center' | 'top-left' | 'bottom-right';
      rotation: number;
    }>,
  ];
  zoomSet: [scale: number];
  zoomTo100: [];
  zoomFit: [];
  toggleLeftPanel: [];
  toggleRightPanel: [];
  toggleAgentPanel: [];
}>();

/** L/R/A 面板开关按钮的配色，亮起表示面板开着 */
function panelBtnClass(active: boolean) {
  return active
    ? 'border-primary/30 bg-primary/15 text-primary hover:border-primary/40 hover:bg-primary/20 hover:text-primary'
    : 'border-transparent bg-transparent text-secondary-foreground hover:border-border hover:bg-muted hover:text-foreground';
}

// ── 可配置工具的预设参数：改由工具按钮 hover 悬浮弹出 ──

/** 需要额外预设（宽/高/参考点/角度）的工具 */
const CONFIGURABLE_TOOLS: readonly string[] = ['fixed_rect', 'fixed_obb', 'line_obb'];

function isConfigurable(tool: string): boolean {
  return CONFIGURABLE_TOOLS.includes(tool);
}

// ── 工具溢出检测 ──
const toolsContainerRef = ref<HTMLDivElement | null>(null);
const visibleCount = ref(props.tools.length);

/**
 * 每个工具按钮的估算宽度：
 * shadcn Button sm padding (px-3=24px) + icon(13) + gap(4) + span(文字) + gap(4) + kbd(~16) + border(2)
 * 中文平均 2-3 字 ≈ 30px，英文平均 6-8 字母 ≈ 50px
 * 取 90px 作为保守估算，宁可少显示也不溢出
 */
const BTN_ESTIMATE = 90;
const OVERFLOW_BTN_W = 40;
const GAP = 4;

function recalcOverflow() {
  const el = toolsContainerRef.value;
  if (!el) return;
  const total = el.clientWidth;
  if (total <= 0) return;
  const available = total - OVERFLOW_BTN_W;
  let used = 0;
  let count = 0;
  for (const _ of props.tools) {
    if (count > 0) used += GAP;
    if (used + BTN_ESTIMATE > available && count > 0) break;
    used += BTN_ESTIMATE;
    count++;
  }
  visibleCount.value = Math.max(1, count);
}

const visibleTools = computed(() => props.tools.slice(0, visibleCount.value));
const overflowTools = computed(() => props.tools.slice(visibleCount.value));
const hasOverflow = computed(() => overflowTools.value.length > 0);

/**
 * 活动工具的按钮被挤进「更多工具」下拉时，补一个悬浮入口。
 *
 * 不能把面板塞进下拉菜单里：DropdownMenu 的 modal 默认 true，模态时会给
 * `document.body` 设 `pointer-events:none`，而 HoverCard 面板是独立 portal、
 * 拿不到 auto —— 会渲染出来但点不动，设置就彻底不可达了。
 *
 * 不会来回抖动：容器变窄 → 补入口 → 容器更窄 → 按钮更不可能回到可见区（单调）。
 */
const needsFallbackPanel = computed(
  () =>
    isConfigurable(props.activeTool) && !visibleTools.value.some(t => t.tool === props.activeTool),
);

const activeToolLabelKey = computed(
  () => props.tools.find(t => t.tool === props.activeTool)?.labelKey ?? '',
);

const leftSectionRef = ref<HTMLDivElement | null>(null);

let ro: ResizeObserver | null = null;
onMounted(() => {
  // 等待浏览器完成首次布局
  requestAnimationFrame(() => {
    recalcOverflow();
    // 观察左侧区域（宽度变化时重新计算）
    const target = leftSectionRef.value ?? toolsContainerRef.value;
    if (target) {
      ro = new ResizeObserver(recalcOverflow);
      ro.observe(target);
    }
  });
});
onUnmounted(() => ro?.disconnect());
watch(
  () => props.tools,
  () => requestAnimationFrame(recalcOverflow),
  { deep: true },
);
</script>

<template>
  <div
    class="flex h-[30px] shrink-0 select-none items-center justify-between gap-1.5 bg-card px-2.5"
  >
    <!-- 左侧部分 -->
    <div ref="leftSectionRef" class="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
      <Button
        variant="ghost"
        size="sm"
        class="h-6 min-w-6 border text-xs"
        :class="panelBtnClass(leftPanelVisible)"
        :title="t('workspace.hints.leftPanel')"
        @click="emit('toggleLeftPanel')"
        >L</Button
      >
      <Button
        variant="ghost"
        size="sm"
        class="h-6 min-w-6 border text-xs"
        :class="panelBtnClass(rightPanelVisible)"
        :title="t('workspace.hints.rightPanel')"
        @click="emit('toggleRightPanel')"
        >R</Button
      >
      <Button
        variant="ghost"
        size="sm"
        class="h-6 min-w-6 border text-xs"
        :class="panelBtnClass(agentPanelVisible)"
        :title="t('workspace.hints.agentPanel')"
        @click="emit('toggleAgentPanel')"
        >A</Button
      >
      <Separator orientation="vertical" class="mx-0.5 h-4" />
      <!-- 实际显示的可见按钮 -->
      <div ref="toolsContainerRef" class="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
        <!-- 可配置工具（fixed_rect / fixed_obb / line_obb）hover 弹出预设面板；
             其余工具不渲染 HoverCardContent，hover 时不会出现空框。 -->
        <template v-for="toolDef in visibleTools" :key="toolDef.tool">
          <HoverCard :open-delay="350" :close-delay="200">
            <HoverCardTrigger as-child>
              <Button
                variant="ghost"
                size="sm"
                class="h-6 gap-1 border text-xs"
                :class="
                  activeTool === toolDef.tool
                    ? 'border-primary/30 bg-primary/15 text-primary hover:border-primary/40 hover:bg-primary/20 hover:text-primary'
                    : 'border-transparent bg-transparent text-secondary-foreground hover:border-border hover:bg-muted hover:text-foreground'
                "
                :title="`${t(toolDef.labelKey)} (${toolDef.slot})`"
                @click="emit('selectTool', toolDef.tool)"
              >
                <Icon :name="toolDef.icon" :size="13" />
                <span>{{ t(toolDef.labelKey) }}</span>
                <Kbd class="ml-0.5 text-[9px]">{{ toolDef.slot }}</Kbd>
              </Button>
            </HoverCardTrigger>
            <HoverCardContent
              v-if="isConfigurable(toolDef.tool)"
              interactive
              side="top"
              :side-offset="6"
              align="center"
              class="w-auto p-2"
            >
              <FixedSettingsPanel
                :tool="toolDef.tool"
                :fixed-settings="fixedSettings"
                @update-fixed-settings="emit('updateFixedSettings', $event)"
              />
            </HoverCardContent>
          </HoverCard>
        </template>
        <!-- 溢出工具下拉菜单 -->
        <DropdownMenu v-if="hasOverflow">
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              class="h-6 min-w-6 border border-transparent text-xs text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
              >…</Button
            >
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" class="w-40">
            <!--
              溢出菜单里的可配置工具同样 hover 弹出预设面板，与 toolbar 上的按钮共用一套 HoverCard。
              面板叠在模态 DropdownMenu 之上，有三条独立机制要同时满足（缺一条就点不进去）：
              1. pointer-events —— DismissableLayer 按「layer 下标 ≥ 最高模态层下标」判定，
                 面板在菜单之后注册，拿到 auto；interactive 把这一点固定住，防止面板自己
                 内嵌的模态浮层（例如 Select）反过来把面板冻住；
              2. dismiss —— isLayerExist 按 document 顺序判定「是否算层内」，面板晚于菜单，
                 在面板里 pointerdown / focusin 都不会让菜单关闭；
              3. focus —— 模态菜单的 FocusScope 是 trapped 的，会把焦点夺回菜单项，
                 由下面的 FocusScope 占栈位去 pause 它（见该处注释）。
              面板是 portal，不受菜单自身 overflow-x-hidden 裁剪。
              锚点是被 hover 的那一项（HoverCardTrigger 即 PopperAnchor），align=start 让面板
              与该行顶部对齐，而不是笼统地对齐整个菜单。
              除此之外，面板一旦被点击 / 聚焦过就钉住：不再因指针移出而关，只认外部点击和 Esc，
              开合里面的下拉、输入框都不会把整块带走（见 packages/ui/src/hover-card/hold.ts）。
            -->
            <template v-for="toolDef in overflowTools" :key="toolDef.tool">
              <DropdownMenuItem
                :class="
                  activeTool === toolDef.tool
                    ? '!bg-primary/10 !text-primary hover:!bg-primary/15 hover:!text-primary'
                    : ''
                "
                @click="emit('selectTool', toolDef.tool)"
              >
                <HoverCard :open-delay="350" :close-delay="200">
                  <HoverCardTrigger as-child>
                    <div class="flex flex-1 items-center gap-1.5">
                      <Icon :name="toolDef.icon" :size="14" class="mr-2" />
                      <span class="flex-1">{{ t(toolDef.labelKey) }}</span>
                      <Kbd class="text-[9px]">{{ toolDef.slot }}</Kbd>
                    </div>
                  </HoverCardTrigger>
                  <HoverCardContent
                    v-if="isConfigurable(toolDef.tool)"
                    interactive
                    side="right"
                    :side-offset="8"
                    align="start"
                    class="w-auto p-2"
                  >
                    <!--
                      FocusScope 是修「输入框点不进去」的关键，不是装饰。
                      模态 DropdownMenu 的 FocusScope 是 trapped 的，它挂着 document 级
                      focusin/focusout：焦点一落到菜单容器之外，就 focus(lastFocusedElementRef)
                      把焦点夺回菜单项 —— 输入框拿不到焦点，按键还会被菜单当作快捷键/typeahead 处理。
                      FocusScope/stack.js 的栈是全局单例，这里挂一个（不 trapped、不 loop）
                      就会在挂载时 pause() 栈顶的菜单 scope，那两个处理器直接 return。
                      @mount-auto-focus.prevent：面板只是 hover 出来的，不能夺取焦点。
                    -->
                    <FocusScope @mount-auto-focus.prevent>
                      <FixedSettingsPanel
                        :tool="toolDef.tool"
                        :fixed-settings="fixedSettings"
                        @update-fixed-settings="emit('updateFixedSettings', $event)"
                      />
                    </FocusScope>
                  </HoverCardContent>
                </HoverCard>
              </DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Separator orientation="vertical" class="mx-1 h-4" />

      <span class="px-0.5 text-xs text-muted-foreground">{{
        t('workspace.toolbar.total', { count: annotationCount })
      }}</span>
      <span class="px-0.5 text-xs text-primary">{{
        t('workspace.toolbar.select', { count: selectedCount })
      }}</span>

      <!-- 可配置工具的按钮被挤进「更多工具」下拉时补的入口（原因见 needsFallbackPanel 注释） -->
      <template v-if="needsFallbackPanel">
        <Separator orientation="vertical" class="mx-1 h-4" />
        <HoverCard :open-delay="250" :close-delay="200">
          <HoverCardTrigger as-child>
            <Button
              variant="ghost"
              size="sm"
              class="h-6 min-w-6 border border-transparent text-secondary-foreground hover:border-border hover:bg-muted hover:text-foreground"
              :title="`${t(activeToolLabelKey)} — settings`"
            >
              <Icon name="settings" :size="13" />
            </Button>
          </HoverCardTrigger>
          <HoverCardContent interactive side="top" :side-offset="6" align="end" class="w-auto p-2">
            <FixedSettingsPanel
              :tool="activeTool"
              :fixed-settings="fixedSettings"
              @update-fixed-settings="emit('updateFixedSettings', $event)"
            />
          </HoverCardContent>
        </HoverCard>
      </template>
    </div>

    <!-- 右侧部分 -->
    <div class="flex shrink-0 items-center gap-5 text-right font-mono text-[11px]">
      <!-- 当前选择的 Label -->
      <div class="flex items-center gap-1.5 text-xs text-secondary-foreground">
        <span
          class="size-2.5 shrink-0 rounded-full"
          :style="{ background: activeLabelColor || '#666' }"
        />
        <span class="font-medium">{{ activeLabelName || t('workspace.toolbar.noLabel') }}</span>
      </div>
      <!-- 所选图片的顺序 -->
      <span class="text-muted-foreground"> {{ currentImageIndex + 1 }} / {{ imageCount }} </span>
      <!-- 当前图片的缩放比 -->
      <Popover>
        <PopoverTrigger as-child>
          <span class="text-muted-foreground hover:cursor-pointer hover:text-secondary-foreground"
            >{{ Math.round(canvasScale * 100) }}%</span
          >
        </PopoverTrigger>
        <PopoverContent side="top" :side-offset="6" align="end" class="w-52">
          <Slider
            scrollable
            :model-value="[Math.log10(canvasScale)]"
            :min="Math.log10(0.1)"
            :max="Math.log10(20)"
            :step="0.01"
            @update:model-value="
              (v: number[] | undefined) => {
                if (v?.[0] != null) emit('zoomSet', Math.pow(10, v[0]));
              }
            "
          />
          <div class="flex items-center justify-between gap-1.5 pt-1">
            <div class="justify-start">
              <Button variant="secondary" size="sm" class="h-6 text-xs" @click="emit('zoomTo100')">
                100%
              </Button>
              <Button variant="secondary" size="sm" class="h-6 text-xs" @click="emit('zoomFit')">
                {{ t('workspace.hints.fit') }}
              </Button>
            </div>

            <div class="justify-end">
              <span class="h-6 text-xs text-muted-foreground"
                >{{ Math.round(canvasScale * 100) }}%</span
              >
            </div>
          </div>
        </PopoverContent>
      </Popover>
      <!-- 当前鼠标在 canvas 中的坐标 -->
      <span class="text-muted-foreground">
        {{
          mousePos
            ? `${mousePos.x.toFixed(2)}, ${mousePos.y.toFixed(2)}`
            : t('workspace.toolbar.waitingToEnter')
        }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { HoverCardRootEmits, HoverCardRootProps } from 'reka-ui';
import { ref, watch } from 'vue';
import { reactiveOmit, useVModel } from '@vueuse/core';
import { HoverCardRoot, useForwardProps } from 'reka-ui';
import { provideHoverCardHold, registerOpenPanel } from './hold';

const props = defineProps<HoverCardRootProps>();
const emits = defineEmits<HoverCardRootEmits>();

/**
 * open / defaultOpen 必须留在本组件里，不能透传给 reka：透传过去 reka 就自己维护开合状态，
 * 它的 useGraceArea 一判定「指针离开」就直接 open=false，外面没有任何拦截点。
 */
const forwarded = useForwardProps(reactiveOmit(props, 'open', 'defaultOpen'));

/** 受控 open：reka 内部的 `open.value = x` 只会 emit update:open，最终开合由这里决定 */
const open = useVModel(props, 'open', emits, {
  defaultValue: props.defaultOpen ?? false,
  passive: true,
});

/**
 * 面板一旦被点击或聚焦过就钉住：此后不再因指针移出 / trigger 的 blur 而关，
 * 只有外部点击或 Esc（都走 dismiss()）才关。纯 hover 预览时保持 false，移出即关。
 */
const touched = ref(false);
let unregisterOpen: (() => void) | undefined;

provideHoverCardHold({
  markTouched: () => {
    touched.value = true;
  },
  dismiss: () => {
    touched.value = false;
    open.value = false;
  },
});

function handleOpenChange(value: boolean) {
  // 关闭请求来自宽限区指针离开、trigger 的 blur、滚动等；外部点击与 Esc 由
  // HoverCardContent 转成 dismiss()，不走这里，所以钉住时可以放心全部拦下。
  if (!value && touched.value) return;
  open.value = value;
}

watch(open, (value, wasOpen) => {
  if (!value) {
    unregisterOpen?.();
    unregisterOpen = undefined;
    return;
  }
  if (wasOpen) return;
  // 每次重新展开都回到 hover 预览语义，并让上一个面板退场
  touched.value = false;
  unregisterOpen = registerOpenPanel(() => {
    touched.value = false;
    open.value = false;
  });
});
</script>

<template>
  <HoverCardRoot
    v-slot="slotProps"
    data-slot="hover-card"
    v-bind="forwarded"
    :open="open"
    @update:open="handleOpenChange"
  >
    <slot v-bind="slotProps" />
  </HoverCardRoot>
</template>

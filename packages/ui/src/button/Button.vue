<script setup lang="ts">
import type { PrimitiveProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import type { ButtonVariants } from '.';
import { Primitive } from 'reka-ui';
import { cn } from '@viz-annotate/utils';
import { buttonVariants } from '.';

interface Props extends PrimitiveProps {
  variant?: ButtonVariants['variant'];
  size?: ButtonVariants['size'];
  class?: HTMLAttributes['class'];
}

// 注意：**不要把 `disabled` / `title` / `onClick` 这类原生属性或事件声明成 prop**。
// 它们现在走 $attrs 自动透传到 Primitive 再落到按钮上；一旦声明成 prop 就会被
// defineProps 收走、从 $attrs 里消失 —— `<Button disabled>` 会悄悄失效，
// 而 `onClick` 声明成 prop 后 asChild 链合并出的监听器数组还会触发 prop 校验告警。

const props = withDefaults(defineProps<Props>(), {
  as: 'button',
});
</script>

<template>
  <Primitive
    data-slot="button"
    :data-variant="variant"
    :data-size="size"
    :as="as"
    :as-child="asChild"
    :class="cn(buttonVariants({ variant, size }), props.class)"
  >
    <slot />
  </Primitive>
</template>

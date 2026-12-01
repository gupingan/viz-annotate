<script setup lang="ts">
/**
 * 任务进行中的画布蒙版。
 *
 * 铺在画布容器上拦截指针事件，外面一圈缓慢呼吸的描边表示任务进行中。
 * 不靠提示文字劝阻，靠看得见的状态；真要动笔的地方才硬拦。
 */
defineProps<{
  /** 蒙版上写什么，比如「辅助标注进行中」 */
  label: string;
}>();
</script>

<template>
  <div class="absolute inset-0 z-20 flex items-center justify-center">
    <!-- 拦截指针事件，画布不可操作 -->
    <div class="absolute inset-0 bg-background/35" data-slot="task-lock-veil"></div>
    <!-- 呼吸描边 -->
    <div
      class="task-lock-breathe pointer-events-none absolute inset-2 rounded-md ring-2 ring-primary/60"
    ></div>
    <p
      class="pointer-events-none rounded-full bg-background/90 px-3 py-1 text-xs text-muted-foreground shadow-sm"
    >
      {{ label }}
    </p>
  </div>
</template>

<style scoped>
.task-lock-breathe {
  animation: task-lock-breathe 2.4s ease-in-out infinite;
}

@keyframes task-lock-breathe {
  0%,
  100% {
    opacity: 0.45;
  }

  50% {
    opacity: 1;
  }
}
</style>

<script setup lang="ts">
/**
 * App：canvas-demo 根组件。
 */
import { RouterView, RouterLink } from 'vue-router';
</script>

<template>
  <div class="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
    <!-- 顶部标题栏 + 导航 -->
    <header class="flex h-12 shrink-0 items-center gap-6 border-b border-border px-4">
      <h1 class="text-sm font-semibold tracking-tight">Canvas Engine Demo</h1>
      <nav class="flex items-center gap-1 text-xs">
        <RouterLink
          to="/"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 0
        </RouterLink>
        <RouterLink
          to="/math"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 1 Math
        </RouterLink>
        <RouterLink
          to="/geometry"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Geometry + BVH
        </RouterLink>
        <RouterLink
          to="/scene-graph"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 2/3 Shapes
        </RouterLink>
        <RouterLink
          to="/events"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 4 Events
        </RouterLink>
        <RouterLink
          to="/viewport"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 5 Viewport
        </RouterLink>
        <RouterLink
          to="/tools"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 6/7 Tools
        </RouterLink>
        <RouterLink
          to="/animation"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 8 Anim
        </RouterLink>
        <RouterLink
          to="/phase9"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Phase 9 Keys
        </RouterLink>
        <RouterLink
          to="/zindex"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Z-Index
        </RouterLink>
        <RouterLink
          to="/custom-tool"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Custom Tool
        </RouterLink>
        <RouterLink
          to="/layout"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Layout
        </RouterLink>
        <RouterLink
          to="/export"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Export
        </RouterLink>
        <RouterLink
          to="/multi-stage"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Multi-Stage
        </RouterLink>
        <RouterLink
          to="/pose"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Pose
        </RouterLink>
        <RouterLink
          to="/bench"
          class="rounded px-2 py-1 transition-colors hover:bg-hover"
          active-class="bg-active text-primary"
        >
          Bench
        </RouterLink>
      </nav>
    </header>

    <!-- 内容区域 -->
    <main class="flex-1 overflow-auto">
      <RouterView />
    </main>
  </div>
</template>

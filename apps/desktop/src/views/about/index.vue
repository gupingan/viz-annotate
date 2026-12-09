<script setup lang="ts">
/** 关于页：版本、技术栈、授权与版权。入场用 spring 缓动做弹性 popping。 */
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { ArrowLeftIcon, CopyIcon, LinkIcon } from '@lucide/vue';
import { Badge, Button } from '@viz-annotate/ui';
import { useToast } from '@viz-annotate/composables';
import TitleBar from '@/layouts/TitleBar.vue';
import { version } from '../../../package.json';
import logoUrl from '@/assets/favicon.ico';

const { t } = useI18n();
const router = useRouter();
const toast = useToast();

const REPO = 'https://github.com/gupingan/viz-annotate';
const stack = ['Tauri 2', 'Vue 3', 'TypeScript', 'Rust', 'canvas-engine'];

function goBack() {
  router.back();
}

async function copyRepo() {
  try {
    await navigator.clipboard.writeText(REPO);
    toast.success(t('about.copied'));
  } catch (e) {
    toast.error(String(e));
  }
}
</script>

<template>
  <div class="relative flex h-full flex-col bg-background">
    <TitleBar>
      <template #left>
        <Button variant="ghost" size="icon-sm" class="text-muted-foreground" @click="goBack">
          <ArrowLeftIcon />
        </Button>
        <span class="text-sm font-semibold text-foreground">{{ t('about.title') }}</span>
      </template>
    </TitleBar>

    <main class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      <div class="mx-auto flex w-full max-w-[560px] flex-col items-center px-6 pb-16 pt-12">
        <!-- 英雄区：光晕呼吸 + 图标弹性落位 -->
        <div class="relative flex flex-col items-center">
          <div
            class="home-glow about-breathe pointer-events-none absolute -inset-x-24 -top-16 h-[240px]"
            aria-hidden="true"
          />
          <div
            class="about-pop relative rounded-2xl border border-border bg-card p-3 shadow-lg transition-transform duration-slow ease-spring hover:-rotate-2 hover:scale-105"
          >
            <img :src="logoUrl" alt="" class="size-16 rounded-xl" draggable="false" />
          </div>
          <h1
            class="about-rise mt-5 font-heading text-2xl font-bold tracking-tight text-foreground"
            style="animation-delay: 70ms"
          >
            Viz Annotate
          </h1>
          <div class="about-rise mt-2 flex items-center gap-2" style="animation-delay: 130ms">
            <Badge variant="secondary" class="font-mono text-[11px]">v{{ version }}</Badge>
            <span class="text-xs text-muted-foreground">{{ t('about.tagline') }}</span>
          </div>
        </div>

        <!-- 技术栈：逐个弹入 -->
        <div class="mt-8 flex flex-wrap items-center justify-center gap-2">
          <span
            v-for="(name, i) in stack"
            :key="name"
            class="about-pop rounded-full border border-border bg-card px-3 py-1 text-[11px] text-muted-foreground transition-[transform,color,border-color] duration-slow ease-spring hover:-translate-y-0.5 hover:border-primary/50 hover:text-foreground"
            :style="{ animationDelay: `${200 + i * 55}ms` }"
          >
            {{ name }}
          </span>
        </div>

        <!-- 信息卡 -->
        <div
          class="about-rise mt-8 w-full divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
          style="animation-delay: 480ms"
        >
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <span class="text-xs text-muted-foreground">{{ t('about.version') }}</span>
            <span class="font-mono text-xs text-foreground">{{ version }}</span>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <span class="text-xs text-muted-foreground">{{ t('about.license') }}</span>
            <span class="text-right text-xs text-foreground">{{ t('about.licenseValue') }}</span>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <span class="text-xs text-muted-foreground">{{ t('about.copyright') }}</span>
            <span class="text-right text-xs text-foreground">© 2026 顾平安 (gupingan)</span>
          </div>
          <div class="flex items-center justify-between gap-4 px-4 py-3">
            <span class="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <LinkIcon class="size-3.5" />
              {{ t('about.repo') }}
            </span>
            <span class="flex min-w-0 items-center gap-1.5">
              <span class="truncate font-mono text-[11px] text-muted-foreground">{{ REPO }}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                class="shrink-0 text-muted-foreground hover:text-foreground"
                :title="t('about.copyRepo')"
                @click="copyRepo"
              >
                <CopyIcon />
              </Button>
            </span>
          </div>
        </div>

        <p class="about-rise mt-6 text-xs text-muted-foreground" style="animation-delay: 560ms">
          {{ t('about.footer') }}
        </p>
      </div>
    </main>
  </div>
</template>

<style scoped>
/* 弹性落位：spring 缓动自带过冲，keyframes 只动 transform 与 opacity */
@keyframes about-pop {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.7);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
@keyframes about-rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes about-breathe {
  0%,
  100% {
    opacity: 0.65;
  }
  50% {
    opacity: 1;
  }
}
.about-pop {
  animation: about-pop 420ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
.about-rise {
  animation: about-rise 320ms cubic-bezier(0.2, 0, 0, 1) both;
}
.about-breathe {
  animation: about-breathe 4s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .about-pop,
  .about-rise,
  .about-breathe {
    animation: none;
  }
}
</style>
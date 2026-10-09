<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { computed } from 'vue';
import { cn } from '@viz-annotate/utils';

interface Props {
  /** 主题模式 */
  theme: 'dark' | 'light' | 'system';
  /** 尺寸 */
  size?: 'default' | 'sm';
  class?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  size: 'default',
});

const isCompact = computed(() => props.size === 'sm');
</script>

<template>
  <div
    :class="
      cn(
        'theme-preview flex aspect-[16/10] w-full overflow-hidden rounded-sm shadow-[0_0_8px_2px_rgba(0,0,0,0.12)] dark:shadow-[0_0_10px_3px_rgba(255,255,255,0.08)]',
        props.class,
      )
    "
  >
    <!-- Dark -->
    <template v-if="theme === 'dark'">
      <div class="theme-preview-dark flex w-full">
        <div class="bg-background flex w-full">
          <div :class="cn('bg-card flex w-[30%] flex-col p-1', isCompact ? 'gap-1' : 'gap-1.5')">
            <div :class="cn('bg-primary/70 rounded-sm', isCompact ? 'h-1 w-3/4' : 'h-1.5 w-3/4')" />
            <div :class="cn('bg-foreground/10 w-1/2 rounded-sm', isCompact ? 'h-1' : 'h-1.5')" />
            <div v-if="!isCompact" class="bg-foreground/10 h-1.5 w-2/3 rounded-sm" />
          </div>
          <div class="flex flex-1 flex-col">
            <div
              :class="
                cn(
                  'border-border bg-card flex items-center border-b',
                  isCompact ? 'h-[20%] px-1' : 'h-[20%] px-1.5',
                )
              "
            >
              <div :class="cn('bg-primary rounded-sm', isCompact ? 'h-1 w-4' : 'h-1.5 w-6')" />
            </div>
            <div class="bg-background flex flex-1 items-center justify-center">
              <div :class="cn('bg-primary/50 rounded-sm', isCompact ? 'h-1.5 w-3' : 'h-2 w-4')" />
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- Light -->
    <template v-else-if="theme === 'light'">
      <div class="theme-preview-light flex w-full">
        <div class="bg-background flex w-full">
          <div :class="cn('bg-card flex w-[30%] flex-col p-1', isCompact ? 'gap-1' : 'gap-1.5')">
            <div :class="cn('bg-primary/70 rounded-sm', isCompact ? 'h-1 w-3/4' : 'h-1.5 w-3/4')" />
            <div :class="cn('bg-foreground/10 w-1/2 rounded-sm', isCompact ? 'h-1' : 'h-1.5')" />
            <div v-if="!isCompact" class="bg-foreground/10 h-1.5 w-2/3 rounded-sm" />
          </div>
          <div class="flex flex-1 flex-col">
            <div
              :class="
                cn(
                  'border-border bg-card flex items-center border-b',
                  isCompact ? 'h-[20%] px-1' : 'h-[20%] px-1.5',
                )
              "
            >
              <div :class="cn('bg-primary rounded-sm', isCompact ? 'h-1 w-4' : 'h-1.5 w-6')" />
            </div>
            <div class="bg-background flex flex-1 items-center justify-center">
              <div :class="cn('bg-primary/50 rounded-sm', isCompact ? 'h-1.5 w-3' : 'h-2 w-4')" />
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- System: split dark / light -->
    <template v-else>
      <div class="flex w-full">
        <div class="theme-preview-dark flex w-1/2">
          <div class="bg-background flex w-full">
            <div
              :class="
                cn('bg-card flex w-[30%] flex-col', isCompact ? 'gap-1 p-0.5' : 'gap-1.5 p-1')
              "
            >
              <div
                :class="cn('bg-primary/70 rounded-sm', isCompact ? 'h-1 w-3/4' : 'h-1.5 w-3/4')"
              />
              <div :class="cn('bg-foreground/10 w-1/2 rounded-sm', isCompact ? 'h-1' : 'h-1.5')" />
            </div>
            <div class="flex flex-1 flex-col">
              <div
                :class="
                  cn(
                    'border-border bg-card flex items-center border-b',
                    isCompact ? 'h-[20%] px-1' : 'h-[20%] px-1.5',
                  )
                "
              >
                <div :class="cn('bg-primary rounded-sm', isCompact ? 'h-1 w-4' : 'h-1.5 w-6')" />
              </div>
              <div class="bg-background flex flex-1 items-center justify-center">
                <div :class="cn('bg-primary/50 rounded-sm', isCompact ? 'h-1.5 w-3' : 'h-2 w-4')" />
              </div>
            </div>
          </div>
        </div>
        <div class="theme-preview-light flex w-1/2">
          <div class="bg-background flex w-full">
            <div
              :class="
                cn('bg-card flex w-[30%] flex-col', isCompact ? 'gap-1 p-0.5' : 'gap-1.5 p-1')
              "
            >
              <div
                :class="cn('bg-primary/70 rounded-sm', isCompact ? 'h-1 w-3/4' : 'h-1.5 w-3/4')"
              />
              <div :class="cn('bg-foreground/10 w-1/2 rounded-sm', isCompact ? 'h-1' : 'h-1.5')" />
            </div>
            <div class="flex flex-1 flex-col">
              <div
                :class="
                  cn(
                    'border-border bg-card flex items-center border-b',
                    isCompact ? 'h-[20%] px-1' : 'h-[20%] px-1.5',
                  )
                "
              >
                <div :class="cn('bg-primary rounded-sm', isCompact ? 'h-1 w-4' : 'h-1.5 w-6')" />
              </div>
              <div class="bg-background flex flex-1 items-center justify-center">
                <div :class="cn('bg-primary/50 rounded-sm', isCompact ? 'h-1.5 w-3' : 'h-2 w-4')" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Dark preview: self-contained dark color tokens */
.theme-preview-dark {
  --background: 0.13 0.004 260;
  --surface: 0.165 0.004 260;
  --elevated: 0.2 0.004 260;
  --overlay: 0.2 0.004 260;
  --foreground: 0.935 0.002 260;
  --foreground-subtle: 0.62 0.004 260;
  --foreground-muted: 0.5 0.004 260;
  --foreground-faint: 0.35 0.003 260;
  --border: 0.3 0.004 260;
  --border-strong: 0.38 0.004 260;
  --hover: 0.23 0.004 260;
  --active: 0.26 0.004 260;
  --primary: var(--accent-dark, 0.55 0.22 250);
  --primary-foreground: 0.98 0 0;
  --ring: var(--accent-dark, 0.55 0.22 250);
  --destructive: 0.55 0.22 25;
  --destructive-foreground: 0.985 0 0;
  --destructive-subtle: 0.22 0.035 25;
  --card: 0.165 0.004 260;
  --card-foreground: 0.935 0.002 260;
  --popover: 0.2 0.004 260;
  --popover-foreground: 0.935 0.002 260;
  --secondary: 0.165 0.004 260;
  --secondary-foreground: 0.62 0.004 260;
  --muted: 0.165 0.004 260;
  --muted-foreground: 0.5 0.004 260;
  --accent: 0.23 0.004 260;
  --accent-foreground: 0.935 0.002 260;
  --input: 0.2 0.004 260;
}

/* Light preview: self-contained light color tokens */
.theme-preview-light {
  --background: 0.988 0.002 260;
  --surface: 0.973 0.002 260;
  --elevated: 1 0 0;
  --overlay: 1 0 0;
  --foreground: 0.145 0.004 260;
  --foreground-subtle: 0.45 0.004 260;
  --foreground-muted: 0.555 0.004 260;
  --foreground-faint: 0.73 0.003 260;
  --border: 0.895 0.003 260;
  --border-strong: 0.835 0.003 260;
  --hover: 0.945 0.003 260;
  --active: 0.92 0.003 260;
  --primary: var(--accent-light, 0.4 0.22 250);
  --primary-foreground: 0.9876 0.0017 247.84;
  --ring: var(--accent-light, 0.4 0.22 250);
  --destructive: 0.577 0.245 27.325;
  --destructive-foreground: 0.985 0 0;
  --destructive-subtle: 0.935 0.025 25;
  --card: 0.973 0.002 260;
  --card-foreground: 0.145 0.004 260;
  --popover: 1 0 0;
  --popover-foreground: 0.145 0.004 260;
  --secondary: 0.973 0.002 260;
  --secondary-foreground: 0.45 0.004 260;
  --muted: 0.973 0.002 260;
  --muted-foreground: 0.555 0.004 260;
  --accent: 0.945 0.003 260;
  --accent-foreground: 0.145 0.004 260;
  --input: 1 0 0;
}
</style>

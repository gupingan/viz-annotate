import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

export { default as Toggle } from './Toggle.vue';

/**
 * 分段格子。选中块由 ToggleGroup 画在下面滑动，这里只管文字与悬停。
 *
 * 选中态认 aria-pressed，不认 data-state：reka 的 Toggle 和 TooltipTrigger 都写
 * data-state，格子套了提示时后者覆盖前者，选中样式连同滑块一起丢。
 */
export const toggleVariants = cva(
  'text-foreground-subtle hover:bg-hover hover:text-foreground aria-pressed:text-primary-foreground aria-pressed:hover:bg-transparent focus-visible:ring-ring/50 focus-visible:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg text-sm font-medium outline-none transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg:not([class*=size-])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      size: {
        default:
          'h-8 min-w-8 px-2.5 has-[[data-icon=inline-end]]:pr-2 has-[[data-icon=inline-start]]:pl-2',
        sm: 'h-7 min-w-7 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] has-[[data-icon=inline-end]]:pr-1.5 has-[[data-icon=inline-start]]:pl-1.5 [&_svg:not([class*=size-])]:size-3.5',
        lg: 'h-9 min-w-9 px-2.5 has-[[data-icon=inline-end]]:pr-2 has-[[data-icon=inline-start]]:pl-2',
      },
    },
    defaultVariants: {
      size: 'default',
    },
  },
);

export type ToggleVariants = VariantProps<typeof toggleVariants>;

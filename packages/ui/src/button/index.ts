import type { VariantProps } from 'class-variance-authority';
import { cva } from 'class-variance-authority';

export { default as Button } from './Button.vue';

/**
 * 按压反馈分两档，别一刀切：
 *
 * - 文字按钮下沉 1px + 底色压到 `active`，这是「按下去了」的最小信号；整块缩放
 *   会让密集排布的文字条（多选控制条、页签）看起来在抖。
 * - 图标按钮再叠 0.96 缩放，方按钮没有文字基线可参照，只靠下沉读不出来。
 *
 * 两档都用 `:not([aria-haspopup])` 排除菜单触发器：它按下去是开面板，不是提交动作。
 *
 * 曲线只在按下的那一下用弹簧：`transition-all` 的一条 timing-function 管所有属性，
 * 弹簧曲线会越过目标色再回落，悬停时底色就闪一下（实测 150ms 内 lightness 冲到
 * 0.296 再落回 0.27）。位移和缩放要回弹，颜色不要。
 */
const PRESS_SCALE = 'active:[&:not([aria-haspopup])]:scale-[0.96]';

export const buttonVariants = cva(
  'focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 focus-visible:ring-3 aria-invalid:ring-3 group/button inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-lg border border-transparent bg-clip-padding text-sm font-medium outline-none transition-all duration-150 ease-standard active:ease-spring disabled:pointer-events-none disabled:opacity-50 active:[&:not([aria-haspopup])]:translate-y-px [&_svg:not([class*=size-])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80',
        outline: 'border-border bg-background text-foreground hover:bg-hover active:bg-active',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-hover active:bg-active',
        ghost: 'text-foreground-subtle hover:bg-hover hover:text-foreground active:bg-active',
        // 纯图标按钮：底色永远透明，悬停只提亮图标本身，不浮出底色块
        bare: 'text-foreground-subtle hover:text-foreground',
        destructive:
          'bg-destructive-subtle text-destructive hover:bg-destructive/15 active:bg-destructive/25 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 focus-visible:border-destructive/40',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default:
          'h-8 gap-1.5 px-2.5 has-[[data-icon=inline-end]]:pr-2 has-[[data-icon=inline-start]]:pl-2',
        xs: 'h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs has-[[data-icon=inline-end]]:pr-1.5 has-[[data-icon=inline-start]]:pl-1.5 [&_svg:not([class*=size-])]:size-3',
        sm: 'h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] has-[[data-icon=inline-end]]:pr-1.5 has-[[data-icon=inline-start]]:pl-1.5 [&_svg:not([class*=size-])]:size-3.5',
        lg: 'h-9 gap-1.5 px-2.5 has-[[data-icon=inline-end]]:pr-2 has-[[data-icon=inline-start]]:pl-2',
        icon: `size-8 ${PRESS_SCALE}`,
        'icon-xs': `size-6 rounded-[min(var(--radius-md),10px)] [&_svg:not([class*=size-])]:size-3 ${PRESS_SCALE}`,
        'icon-sm': `size-7 rounded-[min(var(--radius-md),12px)] [&_svg:not([class*=size-])]:size-3.5 ${PRESS_SCALE}`,
        'icon-lg': `size-9 ${PRESS_SCALE}`,
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);
export type ButtonVariants = VariantProps<typeof buttonVariants>;

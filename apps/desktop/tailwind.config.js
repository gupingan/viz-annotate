import tailwindcssAnimate from 'tailwindcss-animate';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    './index.html',
    './src/**/*.{vue,ts,tsx,js,jsx}',
    '../../packages/ui/src/**/*.{vue,ts,tsx,js,jsx}',
  ],
  theme: {
    extend: {
      colors: {
        /* Surface layers */
        background: 'oklch(var(--background) / <alpha-value>)',
        surface: 'oklch(var(--surface) / <alpha-value>)',
        elevated: 'oklch(var(--elevated) / <alpha-value>)',
        overlay: 'oklch(var(--overlay) / <alpha-value>)',

        /* Foregrounds */
        foreground: 'oklch(var(--foreground) / <alpha-value>)',
        'foreground-subtle': 'oklch(var(--foreground-subtle) / <alpha-value>)',
        'foreground-muted': 'oklch(var(--foreground-muted) / <alpha-value>)',
        'foreground-faint': 'oklch(var(--foreground-faint) / <alpha-value>)',

        /* Interactive surfaces */
        hover: 'oklch(var(--hover) / <alpha-value>)',
        active: 'oklch(var(--active) / <alpha-value>)',

        /* Borders */
        border: 'oklch(var(--border) / <alpha-value>)',
        'border-strong': 'oklch(var(--border-strong) / <alpha-value>)',

        /* Semantic */
        primary: 'oklch(var(--primary) / <alpha-value>)',
        'primary-foreground': 'oklch(var(--primary-foreground) / <alpha-value>)',
        accent: 'oklch(var(--accent) / <alpha-value>)',
        'accent-foreground': 'oklch(var(--accent-foreground) / <alpha-value>)',
        destructive: 'oklch(var(--destructive) / <alpha-value>)',
        'destructive-foreground': 'oklch(var(--destructive-foreground) / <alpha-value>)',
        'destructive-subtle': 'oklch(var(--destructive-subtle) / <alpha-value>)',
        ring: 'oklch(var(--ring) / <alpha-value>)',
        input: 'oklch(var(--input) / <alpha-value>)',

        /* shadcn compatibility aliases (mapped in CSS via --card: var(--surface) etc.) */
        card: 'oklch(var(--card) / <alpha-value>)',
        'card-foreground': 'oklch(var(--card-foreground) / <alpha-value>)',
        popover: 'oklch(var(--popover) / <alpha-value>)',
        'popover-foreground': 'oklch(var(--popover-foreground) / <alpha-value>)',
        secondary: 'oklch(var(--secondary) / <alpha-value>)',
        'secondary-foreground': 'oklch(var(--secondary-foreground) / <alpha-value>)',
        muted: 'oklch(var(--muted) / <alpha-value>)',
        'muted-foreground': 'oklch(var(--muted-foreground) / <alpha-value>)',

      },
      borderRadius: {
        xs: 'var(--radius-sm)',
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        '4xl': '2rem',
      },
      ringWidth: {
        3: '3px',
      },
      /* ease-[cubic-bezier(...)] 会被判成 ambiguous 而一个类都不生成，命名档才编译得出来 */
      transitionTimingFunction: {
        spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
        standard: 'cubic-bezier(0.2, 0, 0, 1)',
        exit: 'cubic-bezier(0.4, 0, 1, 1)',
      },
      transitionDuration: {
        fast: '100ms',
        base: '150ms',
        slow: '200ms',
      },
      /* animate-in 的 keyframes 带 transform，结束那一帧回到 none 会重新栅格化、抖一下；
         纯淡入用这条只动 opacity 的 */
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: {
        'fade-in': 'fade-in 150ms cubic-bezier(0.2, 0, 0, 1) both',
      },
      /* Tailwind 默认的 aria 变体表里没有 invalid，不补则 aria-invalid:* 一律不生成 */
      aria: {
        invalid: 'invalid="true"',
      },
      zIndex: {
        60: '60',
      },
      backdropBlur: {
        xs: '2px',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        heading: ['var(--font-heading)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

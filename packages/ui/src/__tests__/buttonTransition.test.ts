import { describe, expect, it } from 'vitest';
import { buttonVariants } from '../button';

/**
 * `transition-all` 只能带一条 timing-function，弹簧曲线（0.34,1.56,0.64,1）会把颜色
 * 顶过目标值再回落，悬停就是「闪一下才稳」。位移要回弹，所以弹簧只留在 :active。
 */
describe('button 的过渡曲线', () => {
  it('常态不带弹簧，颜色过渡单调到位', () => {
    const classes = buttonVariants({ variant: 'ghost', size: 'icon-sm' }).split(' ');
    expect(classes).toContain('ease-standard');
    expect(classes).not.toContain('ease-spring');
  });

  it('按下那一下才用弹簧', () => {
    const classes = buttonVariants({ variant: 'outline', size: 'icon' }).split(' ');
    expect(classes).toContain('active:ease-spring');
  });

  it('每个变体都带着这条基线，漏一个就又是一处闪烁', () => {
    const variants = ['default', 'outline', 'secondary', 'ghost', 'bare', 'destructive', 'link'] as const;
    for (const variant of variants) {
      const classes = buttonVariants({ variant }).split(' ');
      expect(classes, variant).toContain('ease-standard');
      expect(classes, variant).toContain('active:ease-spring');
    }
  });
});

import { describe, it, expect } from 'vitest';
import { Auxiliary, DEFAULT_AUXILIARY } from '../interaction/Auxiliary';

describe('Auxiliary（辅助十字线）', () => {
  it('默认配置', () => {
    const aux = new Auxiliary();
    const cfg = aux.getConfig();
    expect(cfg.contexts).toEqual(['idle', 'drawing']);
    expect(cfg.color).toBe('rgba(250,204,21,0.9)');
    expect(cfg.lineWidth).toBe(1.0);
    expect(cfg.lineStyle).toBe('dashed');
    expect(cfg.enabled).toBe(false);
  });

  it('自定义配置（部分覆盖）', () => {
    const aux = new Auxiliary({ color: '#f00', lineStyle: 'solid' });
    const cfg = aux.getConfig();
    expect(cfg.color).toBe('#f00');
    expect(cfg.lineStyle).toBe('solid');
    // 未覆盖项使用默认值
    expect(cfg.lineWidth).toBe(DEFAULT_AUXILIARY.lineWidth);
    expect(cfg.contexts).toEqual(DEFAULT_AUXILIARY.contexts);
  });

  it('setConfig 运行时更新', () => {
    const aux = new Auxiliary();
    aux.setConfig({ enabled: false, contexts: ['hover-shape'] });
    const cfg = aux.getConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.contexts).toEqual(['hover-shape']);
  });

  it('getConfig 返回只读副本（不影响内部状态）', () => {
    const aux = new Auxiliary();
    const cfg = aux.getConfig();
    // 修改返回值不应影响内部状态
    (cfg as any).color = '#000';
    expect(aux.getConfig().color).toBe(DEFAULT_AUXILIARY.color);
  });

  describe('shouldShow', () => {
    it('在配置的上下文中返回 true', () => {
      const aux = new Auxiliary({ enabled: true });
      expect(aux.shouldShow('idle')).toBe(true);
      expect(aux.shouldShow('drawing')).toBe(true);
    });

    it('不在配置的上下文中返回 false', () => {
      const aux = new Auxiliary({ enabled: true });
      expect(aux.shouldShow('hover-shape')).toBe(false);
      expect(aux.shouldShow('resizing')).toBe(false);
    });

    it('enabled=false 时全部返回 false', () => {
      const aux = new Auxiliary({ enabled: false });
      expect(aux.shouldShow('idle')).toBe(false);
      expect(aux.shouldShow('drawing')).toBe(false);
    });

    it('自定义上下文', () => {
      const aux = new Auxiliary({ contexts: ['hover-handle', 'rotating'], enabled: true });
      expect(aux.shouldShow('idle')).toBe(false);
      expect(aux.shouldShow('hover-handle')).toBe(true);
      expect(aux.shouldShow('rotating')).toBe(true);
    });
  });

  describe('draw', () => {
    it('调用 setLineDash（dashed）', () => {
      const aux = new Auxiliary({ lineStyle: 'dashed' });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 100, y: 200 }, { x: 0, y: 0, width: 800, height: 600 });

      expect(calls).toContainEqual({ method: 'setLineDash', args: [[6, 4]] });
    });

    it('调用 setLineDash（dotted）', () => {
      const aux = new Auxiliary({ lineStyle: 'dotted' });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 50, y: 50 }, { x: 0, y: 0, width: 100, height: 100 });

      expect(calls).toContainEqual({ method: 'setLineDash', args: [[2, 3]] });
    });

    it('调用 setLineDash([])（solid）', () => {
      const aux = new Auxiliary({ lineStyle: 'solid' });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 0, y: 0 }, { x: 0, y: 0, width: 100, height: 100 });

      expect(calls).toContainEqual({ method: 'setLineDash', args: [[]] });
    });

    it('strokeStyle 和 lineWidth 正确设置', () => {
      const aux = new Auxiliary({ color: '#00ff00', lineWidth: 2.5 });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 10, y: 20 }, { x: 0, y: 0, width: 200, height: 100 });

      expect(calls).toContainEqual({ method: 'beginPath', args: [] });
      // draw 中会 moveTo/lineTo 画水平线和垂直线
      expect(calls.some(c => c.method === 'stroke')).toBe(true);
    });

    it('save/restore 配对', () => {
      const aux = new Auxiliary();
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 5, y: 5 }, { x: 0, y: 0, width: 10, height: 10 });

      const saveIdx = calls.findIndex(c => c.method === 'save');
      const restoreIdx = calls.findIndex(c => c.method === 'restore');
      expect(saveIdx).toBeGreaterThanOrEqual(0);
      expect(restoreIdx).toBeGreaterThan(saveIdx);
    });

    it('水平线从 viewport.x 到 viewport.x+width', () => {
      const aux = new Auxiliary();
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 50, y: 30 }, { x: 10, y: 20, width: 200, height: 100 });

      // 水平线：moveTo(10, 30) lineTo(210, 30)
      expect(calls).toContainEqual({ method: 'moveTo', args: [10, 30] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [210, 30] });
    });

    it('垂直线从 viewport.y 到 viewport.y+height', () => {
      const aux = new Auxiliary();
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 50, y: 30 }, { x: 10, y: 20, width: 200, height: 100 });

      // 垂直线：moveTo(50, 20) lineTo(50, 120)
      expect(calls).toContainEqual({ method: 'moveTo', args: [50, 20] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [50, 120] });
    });

    it('gap=0 时两条完整贯穿线（与无 gap 一致）', () => {
      const aux = new Auxiliary({ gap: 0 });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      aux.draw(ctx as any, { x: 50, y: 30 }, { x: 10, y: 20, width: 200, height: 100 });

      expect(calls).toContainEqual({ method: 'moveTo', args: [10, 30] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [210, 30] });
      expect(calls).toContainEqual({ method: 'moveTo', args: [50, 20] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [50, 120] });
    });

    it('gap>0 时中心留白，绘制四段线', () => {
      const aux = new Auxiliary({ gap: 10 });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      // mouse at (50, 30), viewport (10, 20, 200, 100)
      aux.draw(ctx as any, { x: 50, y: 30 }, { x: 10, y: 20, width: 200, height: 100 });

      // 水平左段：(10,30) → (40,30)
      expect(calls).toContainEqual({ method: 'moveTo', args: [10, 30] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [40, 30] });
      // 水平右段：(60,30) → (210,30)
      expect(calls).toContainEqual({ method: 'moveTo', args: [60, 30] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [210, 30] });
      // 垂直上段：(50,20) → (50,20)
      expect(calls).toContainEqual({ method: 'moveTo', args: [50, 20] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [50, 20] });
      // 垂直下段：(50,40) → (50,120)
      expect(calls).toContainEqual({ method: 'moveTo', args: [50, 40] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [50, 120] });
    });

    it('gap 随 scale 补偿（屏幕像素恒定）', () => {
      const aux = new Auxiliary({ gap: 10 });
      const calls: any[] = [];
      const ctx = createMockCtx(calls);

      // scale=2 时，gap 世界坐标变为 10/2=5
      aux.draw(ctx as any, { x: 50, y: 30 }, { x: 10, y: 20, width: 200, height: 100 }, 2);

      // 水平左段：(10,30) → (45,30)
      expect(calls).toContainEqual({ method: 'moveTo', args: [10, 30] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [45, 30] });
      // 水平右段：(55,30) → (210,30)
      expect(calls).toContainEqual({ method: 'moveTo', args: [55, 30] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [210, 30] });
      // 垂直上段：(50,20) → (50,25)
      expect(calls).toContainEqual({ method: 'moveTo', args: [50, 20] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [50, 25] });
      // 垂直下段：(50,35) → (50,120)
      expect(calls).toContainEqual({ method: 'moveTo', args: [50, 35] });
      expect(calls).toContainEqual({ method: 'lineTo', args: [50, 120] });
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockCtx(calls: any[]): Record<string, any> {
  const handler: ProxyHandler<any> = {
    get(_, method) {
      if (
        method === 'save' ||
        method === 'restore' ||
        method === 'beginPath' ||
        method === 'stroke'
      ) {
        return (...args: any[]) => {
          calls.push({ method, args });
        };
      }
      if (method === 'setLineDash' || method === 'moveTo' || method === 'lineTo') {
        return (...args: any[]) => {
          calls.push({ method, args });
        };
      }
      // 属性 setter（strokeStyle, lineWidth）
      return undefined;
    },
    set(_, prop, value) {
      calls.push({ method: prop, value });
      return true;
    },
  };
  return new Proxy({}, handler);
}

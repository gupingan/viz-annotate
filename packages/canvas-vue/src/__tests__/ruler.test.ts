import { describe, it, expect } from 'vitest';
import {
  RULER_INDICATOR_COLOR,
  RULER_LINE_COLOR,
  chipAlign,
  computeRulerMarks,
  formatRulerValue,
  indicatorChipFont,
  indicatorChipHeight,
  indicatorLabelColor,
  resolveRulerConfig,
  resolveTickStep,
} from '../ruler';

// ---------------------------------------------------------------------------
// 刻度计算：世界坐标 → 屏幕坐标，只产出落在标尺带上的那一段
// ---------------------------------------------------------------------------

describe('标尺刻度：坐标换算', () => {
  const band = { size: 24, step: 50, width: 300, height: 200 };

  it('刻度取 step 的整数倍世界值，屏幕位置 = 世界值 × scale + offset', () => {
    const { horizontal, vertical } = computeRulerMarks({ scale: 1, offsetX: 0, offsetY: 0 }, band);

    // 世界 0 落在屏幕 0，被左上角方块挡住，不产出
    expect(horizontal.map(m => m.pos)).toEqual([50, 100, 150, 200, 250, 300]);
    expect(horizontal.map(m => m.label)).toEqual(['50', '100', '150', '200', '250', '300']);
    expect(vertical.map(m => m.pos)).toEqual([50, 100, 150, 200]);
  });

  it('缩放与偏移都参与换算，标签仍是世界值', () => {
    const { horizontal, vertical } = computeRulerMarks(
      { scale: 2, offsetX: -30, offsetY: 10 },
      band,
    );

    expect(horizontal).toEqual([
      { pos: 70, label: '50' },
      { pos: 170, label: '100' },
      { pos: 270, label: '150' },
    ]);
    expect(vertical).toEqual([{ pos: 110, label: '50' }]);
  });

  it('视野挪到负坐标区同样出刻度，负号要留着', () => {
    const { horizontal } = computeRulerMarks(
      { scale: 1, offsetX: 100, offsetY: 100 },
      { size: 24, step: 50, width: 150, height: 150 },
    );

    expect(horizontal).toEqual([
      { pos: 50, label: '-50' },
      { pos: 100, label: '0' },
      { pos: 150, label: '50' },
    ]);
  });

  it('scale 或 step 非法时直接空手而归，不进死循环', () => {
    for (const state of [
      { scale: 0, offsetX: 0, offsetY: 0 },
      { scale: -1, offsetX: 0, offsetY: 0 },
    ]) {
      expect(computeRulerMarks(state, band)).toEqual({ horizontal: [], vertical: [] });
    }
    expect(computeRulerMarks({ scale: 1, offsetX: 0, offsetY: 0 }, { ...band, step: 0 })).toEqual({
      horizontal: [],
      vertical: [],
    });
  });
});

describe('标尺刻度：指示线刻度值', () => {
  it('保留两位小数并去掉多余的 0 —— 它要跟手，不能跟着刻度一起取整', () => {
    expect(formatRulerValue(123)).toBe('123');
    expect(formatRulerValue(123.456)).toBe('123.46');
    expect(formatRulerValue(-12.5)).toBe('-12.5');
    // 浮点加法的尾数不该漏出来
    expect(formatRulerValue(0.1 + 0.2)).toBe('0.3');
  });
});

// ---------------------------------------------------------------------------
// 气泡排版：贴边翻转、高度让开常规刻度文字
// ---------------------------------------------------------------------------

describe('指示线气泡：贴边翻转', () => {
  it('居中是常态，快碰到边缘就改成从指示线往外长，避免被容器裁掉半截', () => {
    expect(chipAlign(400, 800)).toBe('center');
    expect(chipAlign(72, 800)).toBe('center');
    expect(chipAlign(10, 800)).toBe('start');
    expect(chipAlign(729, 800)).toBe('end');
    expect(chipAlign(760, 800)).toBe('end');
  });
});

describe('指示线气泡：尺寸', () => {
  it('气泡只占刻度文字上方那块空地，不把常规刻度值盖掉', () => {
    // 24 带高、8px 刻度字：底部留给刻度，气泡收到 11
    expect(indicatorChipHeight(24, '8px')).toBe(11);
    // 带子够高就用满 16
    expect(indicatorChipHeight(40, '8px')).toBe(16);
  });

  it('带子窄到没有空地时保底装得下一个数字，宁可压住一点刻度', () => {
    expect(indicatorChipHeight(16, '8px')).toBe(11);
    expect(indicatorChipHeight(24, '12px')).toBe(11);
  });

  it('字号跟着气泡高度走，矮气泡用小一号，保证不顶破', () => {
    expect(indicatorChipFont(16)).toBe(10);
    expect(indicatorChipFont(12)).toBe(10);
    expect(indicatorChipFont(11)).toBe(9);
  });
});

describe('指示线气泡：配色', () => {
  it('前景按背景亮度反选，自定义指示线颜色下仍然读得清', () => {
    expect(indicatorLabelColor('#ffffff')).toBe('#111111');
    expect(indicatorLabelColor('#000000')).toBe('#ffffff');
    // 预设青色偏亮，配深字
    expect(indicatorLabelColor(RULER_INDICATOR_COLOR)).toBe('#111111');
    expect(indicatorLabelColor('rgba(10,10,10,1)')).toBe('#ffffff');
  });
});

// ---------------------------------------------------------------------------
// 配置：指示线默认开启、默认预设色
// ---------------------------------------------------------------------------

describe('标尺配置', () => {
  it('指示线默认开启并用预设色 —— 不配置也能直接用', () => {
    const cfg = resolveRulerConfig({});
    expect(cfg.indicatorEnabled).toBe(true);
    expect(cfg.indicatorColor).toBe(RULER_INDICATOR_COLOR);
    expect(cfg.size).toBe(24);
    expect(cfg.step).toBe(50);
    expect(cfg.fontSize).toBe('8px');
    expect(cfg.fontFamily).toBe('monospace');
  });

  it('指示线可单独关闭、单独换色，不影响刻度那套配置', () => {
    const cfg = resolveRulerConfig({
      size: 32,
      step: 100,
      color: '#eee',
      indicator: { enabled: false, color: '#f472b6' },
    });
    expect(cfg.indicatorEnabled).toBe(false);
    expect(cfg.indicatorColor).toBe('#f472b6');
    expect(cfg.size).toBe(32);
    expect(cfg.step).toBe(100);
    expect(cfg.color).toBe('#eee');
  });

  it('只关开关不给颜色时，颜色仍走预设', () => {
    const cfg = resolveRulerConfig({ indicator: { enabled: false } });
    expect(cfg.indicatorEnabled).toBe(false);
    expect(cfg.indicatorColor).toBe(RULER_INDICATOR_COLOR);
  });
});

describe('标尺刻度：自动档位', () => {
  it('只落在 1 / 2 / 5 × 10^n 上，屏幕上每档约 50px 起步，绝不挤成一片', () => {
    // 间距 = step × scale，永远 ≥ 目标间距，且不超过两倍
    expect(resolveTickStep(1)).toBe(50);
    expect(resolveTickStep(0.5)).toBe(100);
    expect(resolveTickStep(10)).toBe(5);
    expect(resolveTickStep(4)).toBe(20);
    expect(resolveTickStep(0.2)).toBe(500);
    for (const scale of [0.05, 0.1, 0.3, 1, 2.5, 7, 50]) {
      const px = resolveTickStep(scale) * scale;
      expect(px).toBeGreaterThanOrEqual(50);
      expect(px).toBeLessThan(100);
    }
  });

  it("step 传 'auto' 时按当前缩放取档，传数字则原样使用", () => {
    const opts = { size: 24, width: 400, height: 300 };
    const state = { scale: 1, offsetX: 0, offsetY: 0 };
    const auto = computeRulerMarks(state, { ...opts, step: 'auto' });
    const fixed = computeRulerMarks(state, { ...opts, step: 50 });
    expect(auto).toEqual(fixed);

    expect(computeRulerMarks(state, { ...opts, step: 100 }).horizontal.map(m => m.pos)).toEqual([
      100, 200, 300, 400,
    ]);
  });
});

describe('标尺配置：外框与刻度线', () => {
  it('外框和刻度线默认同色 —— 一个默认值，两个旋钮', () => {
    const cfg = resolveRulerConfig({});
    expect(cfg.borderColor).toBe(RULER_LINE_COLOR);
    expect(cfg.tickColor).toBe(RULER_LINE_COLOR);
  });

  it('两者各改各的，改一个不牵动另一个', () => {
    const borderOnly = resolveRulerConfig({ borderColor: '#ff0000' });
    expect(borderOnly.borderColor).toBe('#ff0000');
    expect(borderOnly.tickColor).toBe(RULER_LINE_COLOR);

    const tickOnly = resolveRulerConfig({ tickColor: '#00ff00' });
    expect(tickOnly.borderColor).toBe(RULER_LINE_COLOR);
    expect(tickOnly.tickColor).toBe('#00ff00');

    const both = resolveRulerConfig({ borderColor: '#ff0000', tickColor: '#00ff00' });
    expect(both.borderColor).toBe('#ff0000');
    expect(both.tickColor).toBe('#00ff00');
  });
});

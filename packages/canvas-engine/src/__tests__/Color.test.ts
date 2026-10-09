import { describe, it, expect } from 'vitest';
import { isLightColor, labelStyle } from '../utils/Color';

describe('isLightColor', () => {
  it('按 sRGB 相对亮度分深浅', () => {
    expect(isLightColor('#ffffff')).toBe(true);
    expect(isLightColor('#000000')).toBe(false);
    expect(isLightColor('#eab308')).toBe(true); // 黄 → 亮
    expect(isLightColor('#3b82f6')).toBe(false); // 蓝 → 暗
    expect(isLightColor('#ef4444')).toBe(false); // 红 → 暗
  });

  it('支持短写法、rgb()/rgba()，无法解析按不亮处理', () => {
    expect(isLightColor('#fff')).toBe(true);
    expect(isLightColor('rgb(255, 255, 255)')).toBe(true);
    expect(isLightColor('rgba(0, 0, 0, 0.5)')).toBe(false);
    expect(isLightColor('not-a-color')).toBe(false);
    expect(isLightColor('')).toBe(false);
  });
});

describe('labelStyle（名称标签配色）', () => {
  it('背景优先取描边色，其次填充色', () => {
    expect(labelStyle('#3b82f6', '#eab308').bg).toBe('#3b82f6');
    expect(labelStyle('none', '#eab308').bg).toBe('#eab308');
    expect(labelStyle('transparent', '#eab308').bg).toBe('#eab308');
    expect(labelStyle('', '#eab308').bg).toBe('#eab308');
    expect(labelStyle(undefined, '#eab308').bg).toBe('#eab308');
  });

  it('都没有背景时 bg 为 null，交给绘制方描边保证可读', () => {
    expect(labelStyle('none', 'transparent')).toEqual({ bg: null, fg: '#ffffff' });
    expect(labelStyle(undefined, undefined)).toEqual({ bg: null, fg: '#ffffff' });
  });

  it('背景偏亮用深色字，偏暗用浅色字', () => {
    expect(labelStyle('#eab308', undefined).fg).toBe('#111111');
    expect(labelStyle('#3b82f6', undefined).fg).toBe('#ffffff');
  });
});

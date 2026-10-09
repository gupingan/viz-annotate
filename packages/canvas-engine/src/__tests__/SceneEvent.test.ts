import { describe, it, expect } from 'vitest';
import type { SceneEvent, HoverChangeDetail } from '../interaction/SceneEvent';

describe('SceneEvent 类型', () => {
  describe('数据变化事件', () => {
    it('shapeAdd 事件结构', () => {
      const e: SceneEvent = { type: 'shapeAdd', detail: { shapeIds: ['1', '2'] } };
      expect(e.type).toBe('shapeAdd');
      expect(e.detail.shapeIds).toHaveLength(2);
    });

    it('shapeRemove 事件结构', () => {
      const e: SceneEvent = { type: 'shapeRemove', detail: { shapeIds: ['5'] } };
      expect(e.type).toBe('shapeRemove');
      expect(e.detail.shapeIds).toEqual(['5']);
    });

    it('shapeChange 事件支持 4 种 changeType', () => {
      const types = ['move', 'resize', 'rotate', 'vertexEdit'] as const;
      for (const ct of types) {
        const e: SceneEvent = { type: 'shapeChange', detail: { shapeIds: ['1'], changeType: ct } };
        expect(e.detail.changeType).toBe(ct);
      }
    });

    it('group 事件结构', () => {
      const e: SceneEvent = { type: 'group', detail: { groupId: '10', childIds: ['1', '2', '3'] } };
      expect(e.type).toBe('group');
      expect(e.detail.childIds).toHaveLength(3);
    });

    it('ungroup 事件结构', () => {
      const e: SceneEvent = { type: 'ungroup', detail: { groupId: '10', childIds: ['1', '2'] } };
      expect(e.type).toBe('ungroup');
    });

    it('zIndexChange 事件结构', () => {
      const e: SceneEvent = { type: 'zIndexChange', detail: { shapeIds: ['3'] } };
      expect(e.type).toBe('zIndexChange');
      expect(e.detail.shapeIds).toEqual(['3']);
    });

    it('zIndexChange 批量事件结构', () => {
      const e: SceneEvent = { type: 'zIndexChange', detail: { shapeIds: ['1', '3', '5'] } };
      expect(e.detail.shapeIds).toHaveLength(3);
    });

    it('vertexAdd 事件结构', () => {
      const e: SceneEvent = { type: 'vertexAdd', detail: { shapeId: '2', index: 3 } };
      expect(e.detail.index).toBe(3);
    });

    it('vertexRemove 事件结构', () => {
      const e: SceneEvent = { type: 'vertexRemove', detail: { shapeId: '2', index: 1 } };
      expect(e.detail.index).toBe(1);
    });

    it('undo 事件结构', () => {
      const e: SceneEvent = { type: 'undo', detail: { commandName: 'move' } };
      expect(e.type).toBe('undo');
    });

    it('redo 事件结构', () => {
      const e: SceneEvent = { type: 'redo', detail: { commandName: 'resize' } };
      expect(e.type).toBe('redo');
    });
  });

  describe('交互状态事件', () => {
    it('hoverChange 事件结构（形状 hover）', () => {
      const e: SceneEvent = {
        type: 'hoverChange',
        detail: { shapeId: '5', handleDirection: null, rotateHandle: false, vertexIndex: -1 },
      };
      expect(e.type).toBe('hoverChange');
      if (e.type === 'hoverChange') {
        expect(e.detail.shapeId).toBe('5');
        expect(e.detail.handleDirection).toBeNull();
        expect(e.detail.rotateHandle).toBe(false);
        expect(e.detail.vertexIndex).toBe(-1);
      }
    });

    it('hoverChange 事件结构（handle hover）', () => {
      const detail: HoverChangeDetail = {
        shapeId: '3',
        handleDirection: 'se',
        rotateHandle: false,
        vertexIndex: -1,
      };
      const e: SceneEvent = { type: 'hoverChange', detail };
      if (e.type === 'hoverChange') {
        expect(e.detail.handleDirection).toBe('se');
      }
    });

    it('hoverChange 事件结构（顶点 hover）', () => {
      const detail: HoverChangeDetail = {
        shapeId: '7',
        handleDirection: null,
        rotateHandle: false,
        vertexIndex: 2,
      };
      const e: SceneEvent = { type: 'hoverChange', detail };
      if (e.type === 'hoverChange') {
        expect(e.detail.vertexIndex).toBe(2);
      }
    });

    it('hoverChange 事件结构（旋转 handle）', () => {
      const detail: HoverChangeDetail = {
        shapeId: '1',
        handleDirection: null,
        rotateHandle: true,
        vertexIndex: -1,
      };
      const e: SceneEvent = { type: 'hoverChange', detail };
      if (e.type === 'hoverChange') {
        expect(e.detail.rotateHandle).toBe(true);
      }
    });

    it('hoverChange 事件结构（无 hover）', () => {
      const detail: HoverChangeDetail = {
        shapeId: null,
        handleDirection: null,
        rotateHandle: false,
        vertexIndex: -1,
      };
      const e: SceneEvent = { type: 'hoverChange', detail };
      if (e.type === 'hoverChange') {
        expect(e.detail.shapeId).toBeNull();
      }
    });
  });

  describe('事件类型鉴别', () => {
    it('通过 type 字段区分数据事件和交互事件', () => {
      const dataEvents: SceneEvent[] = [
        { type: 'shapeAdd', detail: { shapeIds: [] } },
        { type: 'shapeRemove', detail: { shapeIds: [] } },
        { type: 'undo', detail: { commandName: 'move' } },
      ];
      const interactionEvents: SceneEvent[] = [
        {
          type: 'hoverChange',
          detail: { shapeId: null, handleDirection: null, rotateHandle: false, vertexIndex: -1 },
        },
      ];

      for (const e of dataEvents) {
        expect(e.type).not.toBe('hoverChange');
      }
      for (const e of interactionEvents) {
        expect(e.type).toBe('hoverChange');
      }
    });
  });
});

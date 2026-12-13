import { describe, expect, it } from 'vitest';
import { WandTool, hitPoints, type WandHit, type WandState } from '../wandTool';

function hit(score: number, bbox: [number, number, number, number]): WandHit {
  return {
    score,
    bbox,
    polygon: [
      [bbox[0], bbox[1]],
      [bbox[2], bbox[1]],
      [bbox[2], bbox[3]],
      [bbox[0], bbox[3]],
    ],
  };
}

/** 记录画过的路径点，用来断言预览画的是矩形还是多边形 */
function recordingContext() {
  const points: [number, number][] = [];
  return {
    points,
    ctx: {
      beginPath: () => {},
      closePath: () => {},
      moveTo: (x: number, y: number) => points.push([x, y]),
      lineTo: (x: number, y: number) => points.push([x, y]),
      fill: () => {},
      stroke: () => {},
      setLineDash: () => {},
      arc: () => {},
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
    } as unknown as CanvasRenderingContext2D,
  };
}

function makeTool(hits: WandHit[], commitShape: 'rectangle' | 'polygon' = 'polygon') {
  const states: WandState[] = [];
  const committed: WandHit[] = [];
  const tool = new WandTool({
    segment: async () => hits,
    commit: h => committed.push(h),
    onStateChange: s => states.push(s),
    commitShape: () => commitShape,
  });
  return { tool, states, committed };
}

/** 点一下并等分割跑完 */
async function click(tool: WandTool) {
  tool.onMouseDown({
    event: { evt: { shiftKey: false }, worldPos: { x: 10, y: 10 } },
    requestRender: () => {},
  } as never);
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('魔法棒候选', () => {
  const candidates = [
    hit(0.45, [0, 0, 10, 10]),
    hit(0.81, [0, 0, 100, 100]),
    hit(0.57, [0, 0, 20, 20]),
  ];

  it('默认预览分数最高的那个，不是模型给的第一个', async () => {
    const { tool, states } = makeTool(candidates);
    await click(tool);
    expect(states.at(-1)!.selected).toBe(1);
    expect(states.at(-1)!.preview!.bbox).toEqual([0, 0, 100, 100]);
  });

  it('cycle 在候选之间轮转并回绕', async () => {
    const { tool, states } = makeTool(candidates);
    await click(tool);
    tool.cycle(1);
    expect(states.at(-1)!.selected).toBe(2);
    tool.cycle(1);
    expect(states.at(-1)!.selected).toBe(0);
    tool.cycle(-1);
    expect(states.at(-1)!.selected).toBe(2);
  });

  it('只有一个候选时不动', async () => {
    const { tool, states } = makeTool([hit(0.9, [0, 0, 5, 5])]);
    await click(tool);
    tool.cycle(1);
    expect(states.at(-1)!.selected).toBe(0);
  });

  it('落标注拿的是当前预览的那一个', async () => {
    const { tool, committed } = makeTool(candidates);
    await click(tool);
    tool.cycle(1);
    tool.commit();
    expect(committed).toHaveLength(1);
    expect(committed[0]!.bbox).toEqual([0, 0, 20, 20]);
  });
});

describe('魔法棒按键', () => {
  const candidates = [
    hit(0.45, [0, 0, 10, 10]),
    hit(0.81, [0, 0, 100, 100]),
    hit(0.57, [0, 0, 20, 20]),
  ];

  const press = (tool: WandTool, combo: 'arrowleft' | 'arrowright' | 'enter') =>
    tool.keyBindings[combo]!({} as KeyboardEvent);

  it('左右方向键在候选之间轮转并回绕', async () => {
    const { tool, states } = makeTool(candidates);
    await click(tool);
    expect(states.at(-1)!.selected).toBe(1);

    press(tool, 'arrowleft');
    expect(states.at(-1)!.selected).toBe(0);
    press(tool, 'arrowright');
    expect(states.at(-1)!.selected).toBe(1);
    press(tool, 'arrowright');
    expect(states.at(-1)!.selected).toBe(2);
    press(tool, 'arrowright');
    expect(states.at(-1)!.selected).toBe(0);
  });

  it('Enter 落的是当前预览那个候选', async () => {
    const { tool, committed } = makeTool(candidates);
    await click(tool);
    press(tool, 'enter');
    expect(committed).toHaveLength(1);
    expect(committed[0]!.bbox).toEqual([0, 0, 100, 100]);
  });

  // 快捷键面板按 ShortcutConfig 的字段列条目，这几个键不在那张表里，所以面板改不了它们
  it('按键表就是这五个，多一个少一个都要在这里改', () => {
    const { tool } = makeTool([hit(0.9, [0, 0, 5, 5])]);
    expect(Object.keys(tool.keyBindings).sort()).toEqual([
      'arrowleft',
      'arrowright',
      'enter',
      'shift+tab',
      'tab',
    ]);
  });
});

describe('魔法棒预览形状', () => {
  // 多边形故意做成菱形，好与外接矩形的四个角区分开
  const diamond: WandHit = {
    score: 0.9,
    bbox: [10, 20, 30, 40],
    polygon: [
      [20, 20],
      [30, 30],
      [20, 40],
      [10, 30],
    ],
  };

  it('落多边形就画多边形', async () => {
    const { tool } = makeTool([diamond], 'polygon');
    await click(tool);
    const { ctx, points } = recordingContext();
    tool.drawPreview(ctx);
    expect(points).toEqual([
      [20, 20],
      [30, 30],
      [20, 40],
      [10, 30],
    ]);
  });

  it('落矩形就画矩形的四个角', async () => {
    const { tool } = makeTool([diamond], 'rectangle');
    await click(tool);
    const { ctx, points } = recordingContext();
    tool.drawPreview(ctx);
    expect(points).toEqual([
      [10, 20],
      [30, 20],
      [30, 40],
      [10, 40],
    ]);
  });
});

describe('候选折成标注用的点', () => {
  const square: WandHit = {
    score: 1,
    bbox: [10, 20, 30, 40],
    polygon: [
      [10, 20],
      [30, 20],
      [30, 40],
      [10, 40],
    ],
  };

  it('detect 与 pose 取外接框的两个对角', () => {
    const want = [
      { x: 10, y: 20 },
      { x: 30, y: 40 },
    ];
    expect(hitPoints(square, 'rectangle')).toEqual(want);
    expect(hitPoints(square, 'pose')).toEqual(want);
  });

  it('segment 取轮廓顶点', () => {
    expect(hitPoints(square, 'polygon')).toEqual([
      { x: 10, y: 20 },
      { x: 30, y: 20 },
      { x: 30, y: 40 },
      { x: 10, y: 40 },
    ]);
  });

  it('obb 出矩形的四个角，轮廓顶点不照抄', () => {
    const triangle: WandHit = {
      score: 1,
      bbox: [10, 20, 30, 40],
      polygon: [
        [10, 20],
        [30, 20],
        [10, 40],
      ],
    };
    // 输入是三个顶点，出去是矩形的四个角
    expect(hitPoints(triangle, 'obb')).toHaveLength(4);
  });

  it('轴对齐的轮廓，最小外接旋转矩形就是它自己', () => {
    const pts = hitPoints(square, 'obb');
    expect(pts.map(p => [Math.round(p.x), Math.round(p.y)]).sort()).toEqual([
      [10, 20],
      [10, 40],
      [30, 20],
      [30, 40],
    ]);
  });
});

import { ref, type Ref } from 'vue';

/** resize 锚点的位置标识（矩形九宫格方位 / 线段端点 / 多边形顶点） */
export type HandlePosition =
  'tl' | 'tc' | 'tr' | 'ml' | 'mr' | 'bl' | 'bc' | 'br' | 'start' | 'end' | 'rotate' | `p${number}`;

/** 可用的光标类型 */
export type CursorType =
  | 'crosshair' // 十字准星（默认绘图）
  | 'pointer' // macOS 箭头指针（hover 元素）
  | 'pointinghand' // 点击手形（hover 关键点/可交互元素）
  | 'resize' // 双向箭头（按方向选择不同 SVG）
  | 'rotate' // 旋转弧形箭头
  | 'move' // 四向箭头
  | 'grab' // 张开手掌
  | 'grabbing'; // 握拳

/** 光标图片资源（外部加载后传入） */
export interface CursorImages {
  cursor: HTMLImageElement; // macOS 箭头指针 (28×28)
  pointinghand: HTMLImageElement; // 点击手形 (32×32)
  crosshair: HTMLImageElement; // 十字准星 (20×20)
  move: HTMLImageElement; // 四向箭头 (18×18)
  openhand: HTMLImageElement; // 张开手掌 (32×32)
  closedhand: HTMLImageElement; // 握拳 (32×32)
  rotate: HTMLImageElement; // 旋转弧形箭头 (32×32)
  // 8 个方向的 resize 光标
  resizeN: HTMLImageElement; // ↑
  resizeS: HTMLImageElement; // ↓
  resizeE: HTMLImageElement; // →
  resizeW: HTMLImageElement; // ←
  resizeNE: HTMLImageElement; // ↗
  resizeNW: HTMLImageElement; // ↖
  resizeSE: HTMLImageElement; // ↘
  resizeSW: HTMLImageElement; // ↙
}

/** 单个光标的渲染参数 */
interface CursorEntry {
  img: HTMLImageElement;
  w: number;
  h: number;
  hx: number;
  hy: number;
}

function entry(img: HTMLImageElement, w: number, h: number, hx: number, hy: number): CursorEntry {
  return { img, w, h, hx, hy };
}

/** resize handle → 对应的 CursorEntry（直接使用方向 SVG，无需旋转） */
function getResizeEntry(handle: HandlePosition, images: CursorImages): CursorEntry {
  const s = 32;
  const h = s / 2 + 1;
  const map: Record<string, CursorEntry> = {
    tl: entry(images.resizeNW, s, s, h, h),
    tc: entry(images.resizeN, s, s, h, h),
    tr: entry(images.resizeNE, s, s, h, h),
    ml: entry(images.resizeW, s, s, h, h),
    mr: entry(images.resizeE, s, s, h, h),
    bl: entry(images.resizeSW, s, s, h, h),
    bc: entry(images.resizeS, s, s, h, h),
    br: entry(images.resizeSE, s, s, h, h),
    start: entry(images.resizeNW, s, s, h, h),
    end: entry(images.resizeSE, s, s, h, h),
  };
  return map[handle] ?? entry(images.resizeSE, s, s, h, h);
}

// ===================== useCursor composable =====================

export function useCursor(
  cursorCanvasRef: Ref<HTMLCanvasElement | null>,
  images: CursorImages,
  hoverHandle: Ref<HandlePosition | null>,
  overKeypoint: Ref<boolean>,
  isDragging: Ref<boolean>,
  dragType: Ref<'move' | 'resize' | 'pan' | 'box-select' | string>,
) {
  // ---- 固定光标注册表（不含 resize，resize 按 handle 动态选择） ----
  const cursors: Record<string, CursorEntry> = {
    crosshair: entry(images.crosshair, 32, 32, 17, 17),
    pointer: entry(images.cursor, 32, 32, 1, 1),
    pointinghand: entry(images.pointinghand, 32, 32, 13, 12),
    rotate: entry(images.rotate, 32, 32, 17, 17),
    move: entry(images.move, 32, 32, 17, 17),
    grab: entry(images.openhand, 32, 32, 10, 4),
    grabbing: entry(images.closedhand, 32, 32, 17, 17),
  };

  /** 根据当前交互状态获取光标 Entry（OBB 旋转拖拽中也保持 rotate 光标） */
  function getActiveEntry(): CursorEntry {
    if (isDragging.value) {
      if (dragType.value === 'pan') return cursors.grabbing!;
      if (dragType.value === 'move') return cursors.move!;
      if (dragType.value === 'resize') {
        const h = hoverHandle.value;
        if (h === 'rotate') return cursors.rotate!;
        if (h?.startsWith('p')) return cursors.move!;
        return getResizeEntry(h ?? 'br', images);
      }
    }
    const handle = hoverHandle.value;
    if (handle) {
      if (handle === 'rotate') return cursors.rotate!;
      if (handle.startsWith('p')) return cursors.move!;
      return getResizeEntry(handle, images);
    }
    if (overKeypoint.value) return cursors.pointinghand!;
    return cursors.crosshair!;
  }

  function drawCursor(screenX: number, screenY: number, rotateAngleDeg?: number) {
    const canvas = cursorCanvasRef.value;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const cur = getActiveEntry();
    if (!cur.img) return;

    const angle = rotateAngleDeg ? (rotateAngleDeg * Math.PI) / 180 : 0;
    ctx.setTransform(dpr, 0, 0, dpr, screenX * dpr, screenY * dpr);
    if (angle !== 0) ctx.rotate(angle);
    ctx.drawImage(cur.img, -cur.hx, -cur.hy, cur.w, cur.h);
  }

  return { drawCursor };
}

/** 可用的绘图工具类型 */
export type DrawTool =
  | 'rectangle' // 矩形标注
  | 'polygon' // 多边形标注
  | 'point' // 点标注
  | 'line' // 线段标注
  | 'fixed_rect' // 固定尺寸矩形
  | 'obb' // 旋转矩形（四边形）
  | 'circle' // 圆形
  | 'ellipse' // 椭圆
  | 'fixed_obb' // 固定尺寸旋转矩形
  | 'line_obb' // 线段旋转矩形
  | 'pose' // 姿态标注（bbox + 关键点）
  | 'wand'; // 魔法棒：点提示出轮廓，人看过再落标注

/** resize 锚点的位置标识（矩形九宫格方位 / 线段端点 / 多边形顶点） */
export type HandlePosition =
  | 'tl' // top-left
  | 'tc' // top-center
  | 'tr' // top-right
  | 'ml' // middle-left
  | 'mr' // middle-right
  | 'bl' // bottom-left
  | 'bc' // bottom-center
  | 'br' // bottom-right
  | 'start' // line-start-point
  | 'end' // line-end-point
  | 'rotate' // obb rotation handle
  | `p${number}`; // polygon-point

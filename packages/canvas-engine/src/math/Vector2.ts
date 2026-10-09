import type { Vector2d } from '../types';

/**
 * 二维向量，**不可变**——所有运算返回新实例。
 *
 * 设计决策：
 * - 不可变避免了别名 bug（两个引用共享同一个向量时意外修改）。
 * - 运算方法（add/sub/scale/rotate…）返回新 Vector2。
 * - toArray() / toObject() 用于与外部 API（Canvas ctx, Annotation points[]）互转。
 */
export class Vector2 {
  // ---------------------------------------------------------------------------
  // 构造
  // ---------------------------------------------------------------------------

  constructor(
    public readonly x: number = 0,
    public readonly y: number = 0,
  ) {}

  /** 从 {x, y} 对象构造 */
  static from(obj: Vector2d): Vector2 {
    return new Vector2(obj.x, obj.y);
  }

  /** 从角度（弧度）和长度构造单位向量 */
  static fromAngle(angle: number, length: number = 1): Vector2 {
    return new Vector2(Math.cos(angle) * length, Math.sin(angle) * length);
  }

  /** 零向量 */
  static readonly ZERO = new Vector2(0, 0);

  /** X 轴单位向量 */
  static readonly UNIT_X = new Vector2(1, 0);

  /** Y 轴单位向量 */
  static readonly UNIT_Y = new Vector2(0, 1);

  // ---------------------------------------------------------------------------
  // 基本运算（返回新实例）
  // ---------------------------------------------------------------------------

  /** 向量加法 */
  add(v: Vector2): Vector2 {
    return new Vector2(this.x + v.x, this.y + v.y);
  }

  /** 向量减法 */
  sub(v: Vector2): Vector2 {
    return new Vector2(this.x - v.x, this.y - v.y);
  }

  /** 标量乘法 */
  scale(s: number): Vector2 {
    return new Vector2(this.x * s, this.y * s);
  }

  /** 分量乘法（Hadamard product） */
  mul(v: Vector2): Vector2 {
    return new Vector2(this.x * v.x, this.y * v.y);
  }

  /** 取反 */
  negate(): Vector2 {
    return new Vector2(-this.x, -this.y);
  }

  // ---------------------------------------------------------------------------
  // 几何运算
  // ---------------------------------------------------------------------------

  /** 向量长度（欧氏距离） */
  length(): number {
    return Math.sqrt(this.x * this.x + this.y * this.y);
  }

  /** 向量长度的平方（避免 sqrt，用于比较场景） */
  lengthSq(): number {
    return this.x * this.x + this.y * this.y;
  }

  /** 归一化为单位向量；零向量返回 ZERO */
  normalize(): Vector2 {
    const len = this.length();
    if (len === 0) return Vector2.ZERO;
    return new Vector2(this.x / len, this.y / len);
  }

  /** 点积（>0 表示锐角，=0 表示垂直，<0 表示钝角） */
  dot(v: Vector2): number {
    return this.x * v.x + this.y * v.y;
  }

  /** 2D 叉积（返回标量，>0 表示 v 在 this 的逆时针方向） */
  cross(v: Vector2): number {
    return this.x * v.y - this.y * v.x;
  }

  /** 到另一点的欧氏距离 */
  distanceTo(v: Vector2): number {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** 到另一点的距离的平方 */
  distanceToSq(v: Vector2): number {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    return dx * dx + dy * dy;
  }

  /** 与 x 轴正方向的夹角（弧度，范围 [-π, π]） */
  angle(): number {
    return Math.atan2(this.y, this.x);
  }

  /** 从 this 到 v 的夹角（弧度） */
  angleTo(v: Vector2): number {
    return Math.atan2(v.y - this.y, v.x - this.x);
  }

  /** 绕原点旋转（弧度，逆时针为正） */
  rotate(angle: number): Vector2 {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return new Vector2(this.x * cos - this.y * sin, this.x * sin + this.y * cos);
  }

  /** 绕指定中心点旋转 */
  rotateAround(center: Vector2, angle: number): Vector2 {
    return this.sub(center).rotate(angle).add(center);
  }

  /** 线性插值到目标向量 */
  lerp(target: Vector2, t: number): Vector2 {
    return new Vector2(this.x + (target.x - this.x) * t, this.y + (target.y - this.y) * t);
  }

  /** 投影到另一向量上 */
  projectOnto(v: Vector2): Vector2 {
    const d = v.lengthSq();
    if (d === 0) return Vector2.ZERO;
    const scalar = this.dot(v) / d;
    return v.scale(scalar);
  }

  /** 垂直向量（逆时针旋转 90°） */
  perpendicular(): Vector2 {
    return new Vector2(-this.y, this.x);
  }

  /** 反射（关于法线 n 的镜像） */
  reflect(n: Vector2): Vector2 {
    return this.sub(n.scale(2 * this.dot(n)));
  }

  // ---------------------------------------------------------------------------
  // 工具
  // ---------------------------------------------------------------------------

  /** 精确相等比较 */
  equals(v: Vector2, epsilon: number = 0): boolean {
    if (epsilon === 0) return this.x === v.x && this.y === v.y;
    return Math.abs(this.x - v.x) <= epsilon && Math.abs(this.y - v.y) <= epsilon;
  }

  /** 克隆 */
  clone(): Vector2 {
    return new Vector2(this.x, this.y);
  }

  /** 转为数组 */
  toArray(): [number, number] {
    return [this.x, this.y];
  }

  /** 转为 {x, y} 对象 */
  toObject(): Vector2d {
    return { x: this.x, y: this.y };
  }

  toString(): string {
    return `Vector2(${this.x}, ${this.y})`;
  }

  // ---------------------------------------------------------------------------
  // 静态工具
  // ---------------------------------------------------------------------------

  /** 两个向量逐分量取最小值 */
  static min(a: Vector2, b: Vector2): Vector2 {
    return new Vector2(Math.min(a.x, b.x), Math.min(a.y, b.y));
  }

  /** 两个向量逐分量取最大值 */
  static max(a: Vector2, b: Vector2): Vector2 {
    return new Vector2(Math.max(a.x, b.x), Math.max(a.y, b.y));
  }

  /** N 个向量的中心（质心）。接受 Vector2d 兼容对象。 */
  static centroid(points: Vector2d[]): Vector2 {
    if (points.length === 0) return Vector2.ZERO;
    let sx = 0,
      sy = 0;
    for (const p of points) {
      sx += p.x;
      sy += p.y;
    }
    const n = points.length;
    return new Vector2(sx / n, sy / n);
  }
}

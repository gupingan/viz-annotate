import type { IRect } from '../types';
import { Vector2 } from './Vector2';

/**
 * 3×3 仿射变换矩阵。
 *
 * 内部使用 6 个元素（仿射矩阵第三行恒为 [0, 0, 1]，无需存储）：
 *
 *   | a  c  tx |     | m[0]  m[2]  m[4] |
 *   | b  d  ty |  =  | m[1]  m[3]  m[5] |
 *   | 0  0  1  |     |   0     0     1  |
 *
 * 与 CanvasRenderingContext2D.setTransform() 参数顺序一致：(a, b, c, d, e, f)。
 *
 * 所有运算返回新实例（不可变）。
 */
export class Matrix3 {
  // 内部存储：[a, b, c, d, tx, ty]
  constructor(private readonly m: Float64Array = new Float64Array([1, 0, 0, 1, 0, 0])) {}

  // ---------------------------------------------------------------------------
  // 静态工厂
  // ---------------------------------------------------------------------------

  /** 单位矩阵 */
  static identity(): Matrix3 {
    return new Matrix3();
  }

  /** 平移矩阵 */
  static fromTranslation(tx: number, ty: number): Matrix3 {
    // | 1  0  tx |
    // | 0  1  ty |
    // | 0  0  1  |
    return new Matrix3(new Float64Array([1, 0, 0, 1, tx, ty]));
  }

  /** 旋转矩阵（弧度，逆时针为正） */
  static fromRotation(angle: number): Matrix3 {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // | cos  -sin  0 |
    // | sin   cos  0 |
    // |  0     0   1 |
    return new Matrix3(new Float64Array([cos, sin, -sin, cos, 0, 0]));
  }

  /** 缩放矩阵 */
  static fromScale(sx: number, sy: number): Matrix3 {
    // | sx  0   0 |
    // | 0   sy  0 |
    // | 0   0   1 |
    return new Matrix3(new Float64Array([sx, 0, 0, sy, 0, 0]));
  }

  /** 倾斜矩阵 */
  static fromSkew(kx: number, ky: number): Matrix3 {
    // | 1     tan(ky)  0 |
    // | tan(kx)  1     0 |
    // | 0        0     1 |
    return new Matrix3(new Float64Array([1, Math.tan(kx), Math.tan(ky), 1, 0, 0]));
  }

  // ---------------------------------------------------------------------------
  // 链式变换（不可变 —— 返回新实例）
  // ---------------------------------------------------------------------------

  /** 前乘平移：this * T(tx, ty) */
  translate(tx: number, ty: number): Matrix3 {
    return this.multiply(Matrix3.fromTranslation(tx, ty));
  }

  /** 前乘旋转：this * R(angle) */
  rotate(angle: number): Matrix3 {
    return this.multiply(Matrix3.fromRotation(angle));
  }

  /** 前乘缩放：this * S(sx, sy) */
  scale(sx: number, sy: number): Matrix3 {
    return this.multiply(Matrix3.fromScale(sx, sy));
  }

  /** 矩阵乘法：this * other */
  multiply(other: Matrix3): Matrix3 {
    const a = this.m;
    const b = other.m;
    return new Matrix3(
      new Float64Array([
        a[0]! * b[0]! + a[2]! * b[1]!,
        a[1]! * b[0]! + a[3]! * b[1]!,
        a[0]! * b[2]! + a[2]! * b[3]!,
        a[1]! * b[2]! + a[3]! * b[3]!,
        a[0]! * b[4]! + a[2]! * b[5]! + a[4]!,
        a[1]! * b[4]! + a[3]! * b[5]! + a[5]!,
      ]),
    );
  }

  /** 逆矩阵（仿射矩阵总有逆，除非退化为行列式=0） */
  invert(): Matrix3 {
    const a = this.m;
    const det = a[0]! * a[3]! - a[2]! * a[1]!;
    if (Math.abs(det) < 1e-10) {
      throw new Error('Matrix3: singular matrix (det ≈ 0), cannot invert');
    }
    const invDet = 1 / det;
    return new Matrix3(
      new Float64Array([
        a[3]! * invDet,
        -a[1]! * invDet,
        -a[2]! * invDet,
        a[0]! * invDet,
        (a[2]! * a[5]! - a[3]! * a[4]!) * invDet,
        (a[1]! * a[4]! - a[0]! * a[5]!) * invDet,
      ]),
    );
  }

  // ---------------------------------------------------------------------------
  // 点变换
  // ---------------------------------------------------------------------------

  /** 变换一个点 */
  transformPoint(x: number, y: number): Vector2 {
    return new Vector2(
      this.m[0]! * x + this.m[2]! * y + this.m[4]!,
      this.m[1]! * x + this.m[3]! * y + this.m[5]!,
    );
  }

  /** 变换一个 Vector2 */
  transform(v: Vector2): Vector2 {
    return this.transformPoint(v.x, v.y);
  }

  /** 变换一个矩形的四个角点，返回新的 AABB */
  transformRect(rect: IRect): IRect {
    const corners = [
      this.transformPoint(rect.x, rect.y),
      this.transformPoint(rect.x + rect.width, rect.y),
      this.transformPoint(rect.x + rect.width, rect.y + rect.height),
      this.transformPoint(rect.x, rect.y + rect.height),
    ];
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const c of corners) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  // ---------------------------------------------------------------------------
  // 属性提取
  // ---------------------------------------------------------------------------

  /** 提取平移分量 */
  getTranslation(): Vector2 {
    return new Vector2(this.m[4]!, this.m[5]!);
  }

  /** 提取缩放分量（基于列向量长度） */
  getScale(): { x: number; y: number } {
    return {
      x: Math.sqrt(this.m[0]! * this.m[0]! + this.m[1]! * this.m[1]!),
      y: Math.sqrt(this.m[2]! * this.m[2]! + this.m[3]! * this.m[3]!),
    };
  }

  /** 提取旋转角（弧度） */
  getRotation(): number {
    return Math.atan2(this.m[1]!, this.m[0]!);
  }

  /** 完整分解为 平移 + 旋转 + 缩放（不含倾斜） */
  decompose(): { translation: Vector2; rotation: number; scale: { x: number; y: number } } {
    return {
      translation: this.getTranslation(),
      rotation: this.getRotation(),
      scale: this.getScale(),
    };
  }

  // ---------------------------------------------------------------------------
  // 工具
  // ---------------------------------------------------------------------------

  /** 行列式 */
  determinant(): number {
    return this.m[0]! * this.m[3]! - this.m[2]! * this.m[1]!;
  }

  equals(other: Matrix3, epsilon: number = 0): boolean {
    for (let i = 0; i < 6; i++) {
      if (epsilon === 0) {
        if (this.m[i]! !== other.m[i]!) return false;
      } else {
        if (Math.abs(this.m[i]! - other.m[i]!) > epsilon) return false;
      }
    }
    return true;
  }

  clone(): Matrix3 {
    return new Matrix3(new Float64Array(this.m));
  }

  /**
   * 转为 CanvasRenderingContext2D.setTransform() 的参数顺序。
   * setTransform(a, b, c, d, e, f) 对应本类的 m[0..5]。
   */
  toCanvasTransform(): [number, number, number, number, number, number] {
    return [this.m[0]!, this.m[1]!, this.m[2]!, this.m[3]!, this.m[4]!, this.m[5]!];
  }

  /** 应用到 Canvas context（调用 setTransform） */
  applyToContext(ctx: CanvasRenderingContext2D, pixelRatio: number = 1): void {
    ctx.setTransform(
      this.m[0]! * pixelRatio,
      this.m[1]! * pixelRatio,
      this.m[2]! * pixelRatio,
      this.m[3]! * pixelRatio,
      this.m[4]! * pixelRatio,
      this.m[5]! * pixelRatio,
    );
  }

  toString(): string {
    return `Matrix3(${this.m[0]?.toFixed(3)}, ${this.m[1]?.toFixed(3)}, ${this.m[2]?.toFixed(3)}, ${this.m[3]?.toFixed(3)}, ${this.m[4]?.toFixed(3)}, ${this.m[5]?.toFixed(3)})`;
  }
}

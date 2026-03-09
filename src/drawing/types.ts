/**
 * 绘图交互引擎 —— 类型定义
 *
 * 核心设计原则：
 * 所有图形数据使用"逻辑数据坐标"（日期索引+价格）持久化，
 * 绝不存储像素坐标。渲染时实时通过 convertToPixel 转换。
 */

/** 逻辑数据坐标 */
export interface DataPoint {
  /** X 轴分类索引（对应 K 线的日期索引） */
  categoryIndex: number
  /** Y 轴数值（价格） */
  value: number
}

/** 绘图工具类型（参考富途绘图工具栏） */
export type DrawingToolType =
  | 'trendLine'              // 趋势线
  | 'horizontalLine'         // 水平线（单击即可）
  | 'rectangle'              // 矩形
  | 'ellipse'                // 椭圆
  | 'fibonacciRetracement'   // 斐波那契回撤
  | 'threeDrives'            // 三推（Three Drives）

/** 所有双点图形共享的基础字段 */
interface TwoPointBase {
  id: string
  start: DataPoint
  end: DataPoint
}

export interface TrendLineData extends TwoPointBase {
  type: 'trendLine'
}

export interface HorizontalLineData {
  id: string
  type: 'horizontalLine'
  /** 水平线只需一个价格值 */
  start: DataPoint
  end: DataPoint // end.value === start.value, categoryIndex 不同用于标记左右范围
}

export interface RectangleData extends TwoPointBase {
  type: 'rectangle'
}

export interface EllipseData extends TwoPointBase {
  type: 'ellipse'
}

export interface FibonacciData extends TwoPointBase {
  type: 'fibonacciRetracement'
}

/**
 * 三推形态（Three Drives Pattern）
 *
 * 由 5 个关键点组成：
 *   drive1 → pullback1 → drive2 → pullback2 → drive3
 *
 * 看涨三推：三个递降低点 + 两个递降回撤高点
 * 看跌三推：三个递升高点 + 两个递升回撤低点
 *
 * 理想比例：
 *   pullback1 = drive1→drive2 的 0.618 回撤
 *   pullback2 = drive2→drive3 的 0.618 回撤
 *   drive2 = drive1 的 1.272 或 1.618 扩展
 *   drive3 = drive2 的 1.272 或 1.618 扩展
 */
export interface ThreeDrivesData {
  id: string
  type: 'threeDrives'
  /** 第一个驱动点（起始点） */
  drive1: DataPoint
  /** 第一个回撤点 */
  pullback1: DataPoint
  /** 第二个驱动点 */
  drive2: DataPoint
  /** 第二个回撤点 */
  pullback2: DataPoint
  /** 第三个驱动点（终点） */
  drive3: DataPoint
}

/** 双点图形联合类型 */
export type TwoPointElement =
  | TrendLineData
  | HorizontalLineData
  | RectangleData
  | EllipseData
  | FibonacciData

/** 所有绘图元素的联合类型 */
export type DrawingElement = TwoPointElement | ThreeDrivesData

/**
 * 交互状态机
 *
 * IDLE: 空闲态，原生交互正常
 * DRAWING: 已点击第一个点，等待点击第二个点确认
 * DRAGGING: 拖拽已有图形的控制点或整体
 */
export type InteractionState = 'IDLE' | 'DRAWING' | 'DRAGGING'

/** 拖拽目标信息 */
export interface DragTarget {
  elementId: string
  /** 控制点标识：双点图形用 start/end，三推用 drive1~pullback2/drive3，body = 整体平移 */
  handle: 'start' | 'end' | 'drive1' | 'pullback1' | 'drive2' | 'pullback2' | 'drive3' | 'body'
  /** 拖拽开始时的鼠标逻辑坐标 */
  dragStartData: DataPoint
  /** 拖拽开始时元素的原始快照 */
  originalElement: DrawingElement
}

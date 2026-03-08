/**
 * 绘图交互引擎 —— 类型定义
 *
 * 核心设计原则：
 * 所有图形数据使用"逻辑数据坐标"（日期+价格）持久化，
 * 绝不存储像素坐标。渲染时实时通过 convertToPixel 转换。
 */

/** 逻辑数据坐标：[分类轴索引(日期), 数值轴值(价格)] */
export interface DataPoint {
  /** X 轴分类索引（对应 K 线的日期索引） */
  categoryIndex: number
  /** Y 轴数值（价格） */
  value: number
}

/** 绘图工具类型 */
export type DrawingToolType = 'trendLine' | 'fibonacciRetracement'

/** 单条趋势线的数据模型 */
export interface TrendLineData {
  id: string
  type: 'trendLine'
  /** 起点（逻辑数据坐标） */
  start: DataPoint
  /** 终点（逻辑数据坐标） */
  end: DataPoint
}

/** 黄金分割（斐波那契回撤）的数据模型 */
export interface FibonacciData {
  id: string
  type: 'fibonacciRetracement'
  /** 高点（逻辑数据坐标） */
  start: DataPoint
  /** 低点（逻辑数据坐标） */
  end: DataPoint
}

/** 所有绘图元素的联合类型 */
export type DrawingElement = TrendLineData | FibonacciData

/**
 * 交互状态机的状态枚举
 *
 * IDLE: 空闲态，ECharts 原生交互（dataZoom, tooltip）正常工作
 * DRAWING: 绘图态，用户正在创建新图形，需拦截原生交互
 * DRAGGING: 拖拽态，用户正在拖动已有图形的控制点或整体
 */
export type InteractionState = 'IDLE' | 'DRAWING' | 'DRAGGING'

/** 拖拽目标信息 */
export interface DragTarget {
  /** 被拖拽的绘图元素 ID */
  elementId: string
  /** 拖拽的是哪个控制点，'start' | 'end' | 'body'（整体移动） */
  handle: 'start' | 'end' | 'body'
  /** 拖拽开始时的鼠标逻辑坐标（用于整体移动时计算偏移） */
  dragStartData: DataPoint
  /** 拖拽开始时元素的原始数据（用于整体移动时计算偏移） */
  originalElement: DrawingElement
}

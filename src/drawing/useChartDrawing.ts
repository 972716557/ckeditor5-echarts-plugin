/**
 * useChartDrawing —— K线图自定义绘图交互引擎
 *
 * 核心架构：
 * 1. 状态机管理交互模式（IDLE / DRAWING / DRAGGING）
 * 2. ZRender 事件接管，解决与 ECharts 原生交互的冲突
 * 3. 逻辑数据坐标持久化，像素坐标仅在渲染时实时计算
 * 4. 监听 dataZoom / resize 事件，确保图形锚定不漂移
 */

import { useRef, useCallback, useEffect, useState } from 'react'
import type * as echarts from 'echarts'
import { v4 as uuidv4 } from 'uuid'
import type {
  DataPoint,
  DrawingElement,
  TrendLineData,
  FibonacciData,
  InteractionState,
  DrawingToolType,
  DragTarget,
} from './types'

/**
 * Graphic 元素配置的工作类型
 * ECharts 的 GraphicComponentOption 类型体系较为复杂，
 * 这里使用 Record 来简化内部构建，最终通过 setOption 传入时兼容。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GraphicElement = Record<string, any>

/** 控制点的命中检测半径（像素） */
const CONTROL_POINT_RADIUS = 8
/** 线段的命中检测容差（像素） */
const LINE_HIT_TOLERANCE = 6
/** 斐波那契回撤的标准比例 */
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

// ========================
// 坐标转换工具函数
// ========================

/**
 * 将逻辑数据坐标转换为屏幕像素坐标
 *
 * 原理：利用 ECharts 的 convertToPixel API，传入 seriesIndex: 0
 * （对应第一个 K 线系列），将 [categoryIndex, price] 映射为 [px_x, px_y]。
 *
 * 注意：categoryIndex 必须是数字索引（0, 1, 2...），不能是日期字符串，
 * 因为 category 轴内部使用索引进行像素映射。
 */
function dataToPixel(
  chart: echarts.ECharts,
  point: DataPoint
): [number, number] | null {
  try {
    const pixel = chart.convertToPixel(
      { seriesIndex: 0 },
      [point.categoryIndex, point.value]
    )
    if (!pixel || !isFinite(pixel[0]) || !isFinite(pixel[1])) return null
    return pixel as [number, number]
  } catch {
    return null
  }
}

/**
 * 将屏幕像素坐标反算为逻辑数据坐标
 *
 * 原理：利用 ECharts 的 convertFromPixel API，将鼠标当前像素位置
 * 反算为 [categoryIndex, price]。
 *
 * categoryIndex 会被四舍五入到最近的整数，确保锚定到具体的 K 线柱子上。
 */
function pixelToData(
  chart: echarts.ECharts,
  px: number,
  py: number
): DataPoint | null {
  try {
    const data = chart.convertFromPixel(
      { seriesIndex: 0 },
      [px, py]
    ) as [number, number]
    if (!data || !isFinite(data[0]) || !isFinite(data[1])) return null
    return {
      // 四舍五入到最近的 K 线柱子
      categoryIndex: Math.round(data[0]),
      value: data[1],
    }
  } catch {
    return null
  }
}

// ========================
// 命中检测工具函数
// ========================

/** 判断像素点是否命中某个控制点 */
function hitTestControlPoint(
  mx: number,
  my: number,
  cx: number,
  cy: number
): boolean {
  const dx = mx - cx
  const dy = my - cy
  return dx * dx + dy * dy <= CONTROL_POINT_RADIUS * CONTROL_POINT_RADIUS
}

/** 判断像素点是否命中线段（点到线段的距离） */
function hitTestLine(
  mx: number,
  my: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): boolean {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return hitTestControlPoint(mx, my, x1, y1)
  // 投影参数 t，裁剪到 [0, 1] 范围
  let t = ((mx - x1) * dx + (my - y1) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  const projX = x1 + t * dx
  const projY = y1 + t * dy
  const distSq = (mx - projX) ** 2 + (my - projY) ** 2
  return distSq <= LINE_HIT_TOLERANCE * LINE_HIT_TOLERANCE
}

// ========================
// Graphic 元素构建
// ========================

/**
 * 为单条趋势线生成 ECharts graphic 元素
 *
 * 包含：
 * - 连接线（line）
 * - 起点控制圆（circle）
 * - 终点控制圆（circle）
 *
 * 所有位置都通过 convertToPixel 实时计算，确保 dataZoom 后不漂移。
 */
function buildTrendLineGraphic(
  chart: echarts.ECharts,
  element: TrendLineData
): GraphicElement[] {
  const startPx = dataToPixel(chart, element.start)
  const endPx = dataToPixel(chart, element.end)
  if (!startPx || !endPx) return []

  const groupId = `drawing-${element.id}`
  return [
    {
      type: 'group',
      id: groupId,
      children: [
        // 连接线
        {
          type: 'line',
          shape: {
            x1: startPx[0],
            y1: startPx[1],
            x2: endPx[0],
            y2: endPx[1],
          },
          style: {
            stroke: '#FFD700',
            lineWidth: 2,
          },
          silent: true, // 事件由 ZRender 全局处理，不由 graphic 元素自身处理
        },
        // 起点控制圆
        {
          type: 'circle',
          shape: { cx: startPx[0], cy: startPx[1], r: CONTROL_POINT_RADIUS },
          style: { fill: '#FFD700', stroke: '#fff', lineWidth: 1 },
          silent: true,
        },
        // 终点控制圆
        {
          type: 'circle',
          shape: { cx: endPx[0], cy: endPx[1], r: CONTROL_POINT_RADIUS },
          style: { fill: '#FFD700', stroke: '#fff', lineWidth: 1 },
          silent: true,
        },
      ],
    },
  ]
}

/**
 * 为斐波那契回撤生成 ECharts graphic 元素
 *
 * 包含：
 * - 在 start 和 end 之间按 FIB_LEVELS 比例绘制水平线
 * - 每条线旁标注比例文字
 * - 起止两端的控制圆
 */
function buildFibonacciGraphic(
  chart: echarts.ECharts,
  element: FibonacciData
): GraphicElement[] {
  const startPx = dataToPixel(chart, element.start)
  const endPx = dataToPixel(chart, element.end)
  if (!startPx || !endPx) return []

  // 获取绘图区域的左右边界（用于水平线延伸）
  let gridLeft = 60
  let gridRight = 800
  try {
    // 通过两个极端点获取绘图区域像素范围
    const option = chart.getOption() as { xAxis?: Array<{ data?: string[] }> }
    const xData = option?.xAxis?.[0]?.data
    if (xData && xData.length > 0) {
      const leftPx = chart.convertToPixel({ seriesIndex: 0 }, [0, 0])
      const rightPx = chart.convertToPixel(
        { seriesIndex: 0 },
        [xData.length - 1, 0]
      )
      if (leftPx && rightPx) {
        gridLeft = leftPx[0] as number
        gridRight = rightPx[0] as number
      }
    }
  } catch {
    // fallback to defaults
  }

  const priceHigh = element.start.value
  const priceLow = element.end.value
  const priceRange = priceHigh - priceLow

  const children: GraphicElement[] = []

  // 绘制每个斐波那契水平线
  for (const level of FIB_LEVELS) {
    const price = priceLow + priceRange * (1 - level)
    const yPx = dataToPixel(chart, {
      categoryIndex: element.start.categoryIndex,
      value: price,
    })
    if (!yPx) continue

    const y = yPx[1]
    const color =
      level === 0 || level === 1
        ? '#FFD700'
        : level === 0.5
          ? '#FF6B6B'
          : '#4ECDC4'

    // 水平线
    children.push({
      type: 'line',
      shape: { x1: gridLeft, y1: y, x2: gridRight, y2: y },
      style: {
        stroke: color,
        lineWidth: 1,
        lineDash: level === 0 || level === 1 ? undefined : [4, 4],
        opacity: 0.7,
      },
      silent: true,
    })

    // 比例标注文字
    children.push({
      type: 'text',
      x: gridRight + 4,
      y: y - 6,
      style: {
        text: `${(level * 100).toFixed(1)}% (${price.toFixed(2)})`,
        fill: color,
        fontSize: 10,
      },
      silent: true,
    })
  }

  // 起止控制圆
  children.push(
    {
      type: 'circle',
      shape: { cx: startPx[0], cy: startPx[1], r: CONTROL_POINT_RADIUS },
      style: { fill: '#FFD700', stroke: '#fff', lineWidth: 1 },
      silent: true,
    },
    {
      type: 'circle',
      shape: { cx: endPx[0], cy: endPx[1], r: CONTROL_POINT_RADIUS },
      style: { fill: '#FFD700', stroke: '#fff', lineWidth: 1 },
      silent: true,
    }
  )

  return [{ type: 'group', id: `drawing-${element.id}`, children }]
}

// ========================
// 核心渲染调度
// ========================

/**
 * updateGraphic —— 统一渲染调度函数
 *
 * 遍历所有绘图元素，将逻辑数据坐标通过 convertToPixel 实时转为像素坐标，
 * 构建 graphic 配置并通过 setOption 更新到图表上。
 *
 * 此函数在以下时机被调用：
 * 1. 绘图元素增删改时
 * 2. dataZoom 事件触发时（用户缩放/平移 K 线图）
 * 3. resize 事件触发时（窗口大小变化）
 * 4. 拖拽过程中的每一帧 mousemove
 */
function updateGraphic(
  chart: echarts.ECharts,
  elements: DrawingElement[],
  /** 正在绘制中的临时线段（鼠标尚未松开） */
  tempElement?: DrawingElement | null
): void {
  const allElements = tempElement ? [...elements, tempElement] : elements
  const graphicChildren: GraphicElement[] = []

  for (const el of allElements) {
    if (el.type === 'trendLine') {
      graphicChildren.push(...buildTrendLineGraphic(chart, el))
    } else if (el.type === 'fibonacciRetracement') {
      graphicChildren.push(...buildFibonacciGraphic(chart, el))
    }
  }

  /**
   * 使用 setOption 的 replaceMerge 策略更新 graphic：
   * - 清除所有旧的 graphic 元素
   * - 用新计算的像素坐标重新构建
   *
   * 这确保了每次 dataZoom 后，所有图形都基于最新的坐标系重新定位。
   */
  chart.setOption(
    { graphic: graphicChildren },
    { replaceMerge: ['graphic'] }
  )
}

// ========================
// 主 Hook
// ========================

export interface UseChartDrawingReturn {
  /** 当前交互状态 */
  interactionState: InteractionState
  /** 已绘制的元素列表 */
  elements: DrawingElement[]
  /** 当前选中的绘图工具（null 表示未激活绘图模式） */
  activeTool: DrawingToolType | null
  /** 激活绘图工具 */
  setActiveTool: (tool: DrawingToolType | null) => void
  /** 清除所有绘图元素 */
  clearAll: () => void
  /** 删除指定绘图元素 */
  removeElement: (id: string) => void
  /** 将 Hook 绑定到 ECharts 实例（在实例可用时调用） */
  bindChart: (chart: echarts.ECharts) => void
  /** 解绑（在实例销毁前调用） */
  unbindChart: () => void
}

export function useChartDrawing(): UseChartDrawingReturn {
  // ===== 状态 =====
  const [interactionState, setInteractionState] =
    useState<InteractionState>('IDLE')
  const [elements, setElements] = useState<DrawingElement[]>([])
  const [activeTool, setActiveTool] = useState<DrawingToolType | null>(null)

  // ===== Refs（避免闭包陷阱） =====
  const chartRef = useRef<echarts.ECharts | null>(null)
  const elementsRef = useRef<DrawingElement[]>([])
  const activeToolRef = useRef<DrawingToolType | null>(null)
  const stateRef = useRef<InteractionState>('IDLE')
  const tempElementRef = useRef<DrawingElement | null>(null)
  const dragTargetRef = useRef<DragTarget | null>(null)
  /** 绘图起点（DRAWING 状态下的第一个点击位置） */
  const drawStartRef = useRef<DataPoint | null>(null)

  // 同步 ref
  useEffect(() => {
    elementsRef.current = elements
  }, [elements])
  useEffect(() => {
    activeToolRef.current = activeTool
  }, [activeTool])
  useEffect(() => {
    stateRef.current = interactionState
  }, [interactionState])

  // ========================
  // 原生交互拦截
  // ========================

  /**
   * 切换 ECharts 原生交互的启用/禁用状态
   *
   * 当用户进入 DRAWING 或 DRAGGING 状态时，必须禁用：
   * - dataZoom 的 inside 类型（阻止拖拽平移冲突）
   * - tooltip（阻止十字准线干扰画笔）
   *
   * 当回到 IDLE 状态时，恢复原生交互。
   */
  const setNativeInteraction = useCallback((enabled: boolean) => {
    const chart = chartRef.current
    if (!chart) return

    chart.setOption({
      tooltip: { show: enabled },
      dataZoom: [
        // inside 类型：控制拖拽平移
        { type: 'inside', disabled: !enabled },
        // slider 类型：保持可用（它在图表底部，不冲突）
        { type: 'slider' },
      ],
    })
  }, [])

  // ========================
  // 命中检测（在像素空间中执行）
  // ========================

  /**
   * 对所有已绘制元素执行命中检测
   *
   * @returns 命中的拖拽目标信息，或 null
   */
  const hitTest = useCallback(
    (mx: number, my: number): DragTarget | null => {
      const chart = chartRef.current
      if (!chart) return null

      for (const el of elementsRef.current) {
        const startPx = dataToPixel(chart, el.start)
        const endPx = dataToPixel(chart, el.end)
        if (!startPx || !endPx) continue

        // 先检测控制点（优先级高于线段）
        if (hitTestControlPoint(mx, my, startPx[0], startPx[1])) {
          return {
            elementId: el.id,
            handle: 'start',
            dragStartData: pixelToData(chart, mx, my)!,
            originalElement: structuredClone(el),
          }
        }
        if (hitTestControlPoint(mx, my, endPx[0], endPx[1])) {
          return {
            elementId: el.id,
            handle: 'end',
            dragStartData: pixelToData(chart, mx, my)!,
            originalElement: structuredClone(el),
          }
        }

        // 检测线段（仅趋势线有连接线命中）
        if (
          el.type === 'trendLine' &&
          hitTestLine(mx, my, startPx[0], startPx[1], endPx[0], endPx[1])
        ) {
          return {
            elementId: el.id,
            handle: 'body',
            dragStartData: pixelToData(chart, mx, my)!,
            originalElement: structuredClone(el),
          }
        }
      }

      return null
    },
    []
  )

  // ========================
  // ZRender 事件处理器
  // ========================

  /**
   * mousedown 事件处理
   *
   * 逻辑分支：
   * 1. IDLE + 有激活工具 → 进入 DRAWING，记录起点
   * 2. IDLE + 无激活工具 → 执行命中检测，命中则进入 DRAGGING
   * 3. DRAWING / DRAGGING → 不处理（由 mousemove/mouseup 接管）
   */
  const onMouseDown = useCallback(
    (e: { offsetX: number; offsetY: number }) => {
      const chart = chartRef.current
      if (!chart) return

      const mx = e.offsetX
      const my = e.offsetY

      if (stateRef.current === 'IDLE') {
        if (activeToolRef.current) {
          // ===== 进入绘图模式 =====
          const dataPoint = pixelToData(chart, mx, my)
          if (!dataPoint) return

          drawStartRef.current = dataPoint
          setInteractionState('DRAWING')
          // 禁用原生交互，防止拖拽冲突
          setNativeInteraction(false)
        } else {
          // ===== 尝试命中已有元素，进入拖拽模式 =====
          const target = hitTest(mx, my)
          if (target) {
            dragTargetRef.current = target
            setInteractionState('DRAGGING')
            setNativeInteraction(false)
          }
        }
      }
    },
    [hitTest, setNativeInteraction]
  )

  /**
   * mousemove 事件处理
   *
   * DRAWING 状态：
   *   实时更新临时元素的终点，调用 updateGraphic 渲染预览线段。
   *
   * DRAGGING 状态：
   *   根据拖拽目标类型（start/end/body），实时更新元素数据坐标，
   *   调用 updateGraphic 渲染拖拽结果。
   */
  const onMouseMove = useCallback((e: { offsetX: number; offsetY: number }) => {
    const chart = chartRef.current
    if (!chart) return

    const mx = e.offsetX
    const my = e.offsetY
    const currentData = pixelToData(chart, mx, my)
    if (!currentData) return

    if (stateRef.current === 'DRAWING' && drawStartRef.current) {
      // ===== 绘图预览 =====
      const tool = activeToolRef.current
      if (!tool) return

      const tempEl: DrawingElement =
        tool === 'trendLine'
          ? {
              id: '__temp__',
              type: 'trendLine',
              start: drawStartRef.current,
              end: currentData,
            }
          : {
              id: '__temp__',
              type: 'fibonacciRetracement',
              start: drawStartRef.current,
              end: currentData,
            }

      tempElementRef.current = tempEl
      updateGraphic(chart, elementsRef.current, tempEl)
    } else if (stateRef.current === 'DRAGGING' && dragTargetRef.current) {
      // ===== 拖拽更新 =====
      const { elementId, handle, dragStartData, originalElement } =
        dragTargetRef.current

      setElements((prev) =>
        prev.map((el) => {
          if (el.id !== elementId) return el

          if (handle === 'start') {
            // 拖拽起点控制圆
            return { ...el, start: currentData }
          } else if (handle === 'end') {
            // 拖拽终点控制圆
            return { ...el, end: currentData }
          } else {
            // 整体移动：计算逻辑坐标偏移量
            const dCat =
              currentData.categoryIndex - dragStartData.categoryIndex
            const dVal = currentData.value - dragStartData.value
            return {
              ...el,
              start: {
                categoryIndex: originalElement.start.categoryIndex + dCat,
                value: originalElement.start.value + dVal,
              },
              end: {
                categoryIndex: originalElement.end.categoryIndex + dCat,
                value: originalElement.end.value + dVal,
              },
            }
          }
        })
      )

      // 立即重绘（state 更新是异步的，这里直接基于最新数据渲染）
      const updated = elementsRef.current.map((el) => {
        if (el.id !== elementId) return el
        if (handle === 'start') return { ...el, start: currentData }
        if (handle === 'end') return { ...el, end: currentData }
        const dCat = currentData.categoryIndex - dragStartData.categoryIndex
        const dVal = currentData.value - dragStartData.value
        return {
          ...el,
          start: {
            categoryIndex: originalElement.start.categoryIndex + dCat,
            value: originalElement.start.value + dVal,
          },
          end: {
            categoryIndex: originalElement.end.categoryIndex + dCat,
            value: originalElement.end.value + dVal,
          },
        }
      })
      updateGraphic(chart, updated)
    }
  }, [])

  /**
   * mouseup 事件处理
   *
   * DRAWING 状态：确认终点，创建正式绘图元素，回到 IDLE。
   * DRAGGING 状态：结束拖拽，回到 IDLE。
   */
  const onMouseUp = useCallback(
    (e: { offsetX: number; offsetY: number }) => {
      const chart = chartRef.current
      if (!chart) return

      if (stateRef.current === 'DRAWING' && drawStartRef.current) {
        const endData = pixelToData(chart, e.offsetX, e.offsetY)
        if (endData) {
          const tool = activeToolRef.current
          const id = uuidv4()

          const newElement: DrawingElement =
            tool === 'fibonacciRetracement'
              ? {
                  id,
                  type: 'fibonacciRetracement',
                  start: drawStartRef.current,
                  end: endData,
                }
              : {
                  id,
                  type: 'trendLine',
                  start: drawStartRef.current,
                  end: endData,
                }

          setElements((prev) => {
            const next = [...prev, newElement]
            // 渲染正式元素（清除临时元素）
            updateGraphic(chart, next)
            return next
          })
        }

        // 清除临时状态
        tempElementRef.current = null
        drawStartRef.current = null
      }

      if (stateRef.current === 'DRAGGING') {
        dragTargetRef.current = null
      }

      // 回到 IDLE，恢复原生交互
      setInteractionState('IDLE')
      setNativeInteraction(true)
    },
    [setNativeInteraction]
  )

  // ========================
  // 绑定 / 解绑 ECharts 实例
  // ========================

  /**
   * bindChart —— 将 Hook 绑定到 ECharts 实例
   *
   * 执行以下操作：
   * 1. 获取底层 ZRender 实例，绑定 mousedown/mousemove/mouseup
   * 2. 监听 ECharts 的 dataZoom 事件，在缩放/平移时重绘所有图形
   * 3. 监听 resize 事件
   */
  const bindChart = useCallback(
    (chart: echarts.ECharts) => {
      chartRef.current = chart

      // ===== 获取 ZRender 实例，接管底层鼠标事件 =====
      const zr = chart.getZr()

      zr.on('mousedown', onMouseDown)
      zr.on('mousemove', onMouseMove)
      zr.on('mouseup', onMouseUp)

      /**
       * 监听 dataZoom 事件
       *
       * 当用户拖拽 DataZoom 滑块或使用鼠标滚轮缩放时，
       * K 线图的坐标映射会发生变化。此时必须重新调用 updateGraphic，
       * 将所有绘图元素的逻辑坐标重新映射为新的像素坐标，
       * 确保线段"死死咬住"对应的 K 线柱子。
       */
      chart.on('dataZoom', () => {
        updateGraphic(chart, elementsRef.current)
      })

      /**
       * 监听 resize 事件（由 ResizeObserver 触发 chart.resize() 后抛出）
       *
       * 窗口或容器大小变化时，坐标映射同样改变，需重绘。
       */
      // ECharts 没有直接的 resize 事件，但 resize() 后 graphic 会被重置，
      // 我们通过 ResizeObserver 在 resize 后手动触发重绘
      const onResize = () => {
        requestAnimationFrame(() => {
          updateGraphic(chart, elementsRef.current)
        })
      }

      // 使用 ECharts 内部的 resize 事件（部分版本支持）
      // 同时也劫持 chart.resize 来确保兼容性
      const originalResize = chart.resize.bind(chart)
      chart.resize = (...args: Parameters<typeof chart.resize>) => {
        originalResize(...args)
        onResize()
      }
    },
    [onMouseDown, onMouseMove, onMouseUp]
  )

  /**
   * unbindChart —— 解绑所有事件监听
   */
  const unbindChart = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return

    const zr = chart.getZr()
    zr.off('mousedown', onMouseDown)
    zr.off('mousemove', onMouseMove)
    zr.off('mouseup', onMouseUp)
    chart.off('dataZoom')

    chartRef.current = null
  }, [onMouseDown, onMouseMove, onMouseUp])

  // ========================
  // 元素操作
  // ========================

  const clearAll = useCallback(() => {
    setElements([])
    const chart = chartRef.current
    if (chart) {
      updateGraphic(chart, [])
    }
  }, [])

  const removeElement = useCallback((id: string) => {
    setElements((prev) => {
      const next = prev.filter((el) => el.id !== id)
      const chart = chartRef.current
      if (chart) {
        updateGraphic(chart, next)
      }
      return next
    })
  }, [])

  // 当 elements 变化时（外部修改），同步渲染
  useEffect(() => {
    const chart = chartRef.current
    if (chart && elements.length >= 0) {
      updateGraphic(chart, elements)
    }
  }, [elements])

  return {
    interactionState,
    elements,
    activeTool,
    setActiveTool,
    clearAll,
    removeElement,
    bindChart,
    unbindChart,
  }
}

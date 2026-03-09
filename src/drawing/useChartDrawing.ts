/**
 * useChartDrawing —— K线图自定义绘图交互引擎
 *
 * 交互模型（参考富途）：
 *   1. 用户在工具栏选择工具（趋势线、矩形等）
 *   2. 在图表上 **点击** 第一个点 → 进入 DRAWING 状态
 *   3. 移动鼠标 → 实时预览图形
 *   4. **点击** 第二个点 → 确认图形，工具自动取消激活回到 IDLE
 *   5. 水平线特殊：单击一次即完成
 *
 * 拖拽编辑：
 *   无工具激活时，鼠标按住已有图形的控制点/线体可拖拽调整
 *
 * 坐标系：
 *   State 中只存逻辑坐标 (categoryIndex, price)
 *   渲染时通过 convertToPixel 实时转像素
 */

import { useRef, useCallback, useEffect, useState } from 'react'
import type * as echarts from 'echarts'
import { v4 as uuidv4 } from 'uuid'
import type {
  DataPoint,
  DrawingElement,
  TwoPointElement,
  InteractionState,
  DrawingToolType,
  DragTarget,
  ThreeDrivesData,
} from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GE = Record<string, any>

const CTRL_R = 6          // 控制点半径
const HIT_TOL = 6         // 线段命中容差
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

// ================================================================
// 坐标转换
// ================================================================

/** 逻辑坐标 → 像素 */
function toPixel(c: echarts.ECharts, p: DataPoint): [number, number] | null {
  try {
    const px = c.convertToPixel({ seriesIndex: 0 }, [p.categoryIndex, p.value])
    return px && isFinite(px[0]) && isFinite(px[1]) ? (px as [number, number]) : null
  } catch { return null }
}

/** 像素 → 逻辑坐标 */
function toData(c: echarts.ECharts, x: number, y: number): DataPoint | null {
  try {
    const d = c.convertFromPixel({ seriesIndex: 0 }, [x, y]) as [number, number]
    return d && isFinite(d[0]) && isFinite(d[1])
      ? { categoryIndex: Math.round(d[0]), value: d[1] }
      : null
  } catch { return null }
}

// ================================================================
// 命中检测
// ================================================================

function hitCircle(mx: number, my: number, cx: number, cy: number): boolean {
  return (mx - cx) ** 2 + (my - cy) ** 2 <= (CTRL_R + 2) ** 2
}

function hitLine(mx: number, my: number, x1: number, y1: number, x2: number, y2: number): boolean {
  const dx = x2 - x1, dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return hitCircle(mx, my, x1, y1)
  let t = ((mx - x1) * dx + (my - y1) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  return (mx - (x1 + t * dx)) ** 2 + (my - (y1 + t * dy)) ** 2 <= HIT_TOL ** 2
}

/** 判断点是否在矩形边框附近 */
function hitRectEdge(mx: number, my: number, x1: number, y1: number, x2: number, y2: number): boolean {
  const left = Math.min(x1, x2), right = Math.max(x1, x2)
  const top = Math.min(y1, y2), bottom = Math.max(y1, y2)
  // 在矩形内部
  if (mx < left - HIT_TOL || mx > right + HIT_TOL || my < top - HIT_TOL || my > bottom + HIT_TOL) return false
  // 靠近四条边
  const nearLeft = Math.abs(mx - left) <= HIT_TOL
  const nearRight = Math.abs(mx - right) <= HIT_TOL
  const nearTop = Math.abs(my - top) <= HIT_TOL
  const nearBottom = Math.abs(my - bottom) <= HIT_TOL
  const inXRange = mx >= left - HIT_TOL && mx <= right + HIT_TOL
  const inYRange = my >= top - HIT_TOL && my <= bottom + HIT_TOL
  return (nearLeft && inYRange) || (nearRight && inYRange) || (nearTop && inXRange) || (nearBottom && inXRange)
}

// ================================================================
// Graphic 构建器
// ================================================================

function ctrlCircle(cx: number, cy: number, color: string): GE {
  return {
    type: 'circle',
    shape: { cx, cy, r: CTRL_R },
    style: { fill: color, stroke: '#fff', lineWidth: 1.5 },
    silent: true,
  }
}

/** 趋势线 */
function buildTrendLine(c: echarts.ECharts, el: TwoPointElement): GE[] {
  const s = toPixel(c, el.start), e = toPixel(c, el.end)
  if (!s || !e) return []
  return [{
    type: 'group', id: `d-${el.id}`,
    children: [
      { type: 'line', shape: { x1: s[0], y1: s[1], x2: e[0], y2: e[1] }, style: { stroke: '#FFD700', lineWidth: 2 }, silent: true },
      ctrlCircle(s[0], s[1], '#FFD700'),
      ctrlCircle(e[0], e[1], '#FFD700'),
    ],
  }]
}

/** 水平线 */
function buildHorizontalLine(c: echarts.ECharts, el: TwoPointElement): GE[] {
  const s = toPixel(c, el.start), e = toPixel(c, el.end)
  if (!s || !e) return []
  // 获取绘图区域的左右边界
  let left = s[0], right = e[0]
  try {
    const opt = c.getOption() as { xAxis?: Array<{ data?: string[] }> }
    const xData = opt?.xAxis?.[0]?.data
    if (xData && xData.length > 0) {
      const lp = c.convertToPixel({ seriesIndex: 0 }, [0, 0])
      const rp = c.convertToPixel({ seriesIndex: 0 }, [xData.length - 1, 0])
      if (lp && rp) { left = lp[0]; right = rp[0] }
    }
  } catch { /* fallback */ }

  const y = s[1]
  return [{
    type: 'group', id: `d-${el.id}`,
    children: [
      { type: 'line', shape: { x1: left, y1: y, x2: right, y2: y }, style: { stroke: '#FF6B6B', lineWidth: 1.5, lineDash: [6, 4] }, silent: true },
      // 价格标注
      { type: 'text', x: right + 4, y: y - 6, style: { text: el.start.value.toFixed(2), fill: '#FF6B6B', fontSize: 11 }, silent: true },
      ctrlCircle(s[0], y, '#FF6B6B'),
    ],
  }]
}

/** 矩形 */
function buildRectangle(c: echarts.ECharts, el: TwoPointElement): GE[] {
  const s = toPixel(c, el.start), e = toPixel(c, el.end)
  if (!s || !e) return []
  const x = Math.min(s[0], e[0]), y = Math.min(s[1], e[1])
  const w = Math.abs(e[0] - s[0]), h = Math.abs(e[1] - s[1])
  return [{
    type: 'group', id: `d-${el.id}`,
    children: [
      { type: 'rect', shape: { x, y, width: w, height: h }, style: { fill: 'rgba(74, 158, 255, 0.1)', stroke: '#4A9EFF', lineWidth: 1.5 }, silent: true },
      ctrlCircle(s[0], s[1], '#4A9EFF'),
      ctrlCircle(e[0], e[1], '#4A9EFF'),
      ctrlCircle(s[0], e[1], '#4A9EFF'),
      ctrlCircle(e[0], s[1], '#4A9EFF'),
    ],
  }]
}

/** 椭圆 */
function buildEllipse(c: echarts.ECharts, el: TwoPointElement): GE[] {
  const s = toPixel(c, el.start), e = toPixel(c, el.end)
  if (!s || !e) return []
  const cx = (s[0] + e[0]) / 2, cy = (s[1] + e[1]) / 2
  const rx = Math.abs(e[0] - s[0]) / 2, ry = Math.abs(e[1] - s[1]) / 2
  return [{
    type: 'group', id: `d-${el.id}`,
    children: [
      {
        type: 'ring', // 用 circle + 描边模拟椭圆（ECharts graphic 不支持原生 ellipse）
        // 实际使用 polyline 近似椭圆
      },
      // 用多段折线近似椭圆
      ...buildEllipsePath(cx, cy, rx, ry),
      ctrlCircle(s[0], s[1], '#E6A23C'),
      ctrlCircle(e[0], e[1], '#E6A23C'),
    ],
  }]
}

/** 用 polyline 近似绘制椭圆 */
function buildEllipsePath(cx: number, cy: number, rx: number, ry: number): GE[] {
  const points: number[][] = []
  const segments = 64
  for (let i = 0; i <= segments; i++) {
    const angle = (2 * Math.PI * i) / segments
    points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)])
  }
  return [{
    type: 'polyline',
    shape: { points },
    style: { fill: 'rgba(230, 162, 60, 0.08)', stroke: '#E6A23C', lineWidth: 1.5 },
    silent: true,
  }]
}

/** 斐波那契回撤 */
function buildFibonacci(c: echarts.ECharts, el: TwoPointElement): GE[] {
  const s = toPixel(c, el.start), e = toPixel(c, el.end)
  if (!s || !e) return []

  let gridLeft = 60, gridRight = 800
  try {
    const opt = c.getOption() as { xAxis?: Array<{ data?: string[] }> }
    const xData = opt?.xAxis?.[0]?.data
    if (xData && xData.length > 0) {
      const lp = c.convertToPixel({ seriesIndex: 0 }, [0, 0])
      const rp = c.convertToPixel({ seriesIndex: 0 }, [xData.length - 1, 0])
      if (lp && rp) { gridLeft = lp[0]; gridRight = rp[0] }
    }
  } catch { /* */ }

  const high = el.start.value, low = el.end.value, range = high - low
  const children: GE[] = []

  for (const level of FIB_LEVELS) {
    const price = low + range * (1 - level)
    const yPx = toPixel(c, { categoryIndex: el.start.categoryIndex, value: price })
    if (!yPx) continue
    const y = yPx[1]
    const color = level === 0 || level === 1 ? '#FFD700' : level === 0.5 ? '#FF6B6B' : '#4ECDC4'
    children.push(
      { type: 'line', shape: { x1: gridLeft, y1: y, x2: gridRight, y2: y }, style: { stroke: color, lineWidth: 1, lineDash: level === 0 || level === 1 ? undefined : [4, 4], opacity: 0.7 }, silent: true },
      { type: 'text', x: gridRight + 4, y: y - 6, style: { text: `${(level * 100).toFixed(1)}% (${price.toFixed(2)})`, fill: color, fontSize: 10 }, silent: true },
    )
  }
  children.push(ctrlCircle(s[0], s[1], '#FFD700'), ctrlCircle(e[0], e[1], '#FFD700'))
  return [{ type: 'group', id: `d-${el.id}`, children }]
}

/** 三推形态 */
function buildThreeDrives(c: echarts.ECharts, td: ThreeDrivesData): GE[] {
  const p1 = toPixel(c, td.drive1)
  const p2 = toPixel(c, td.pullback1)
  const p3 = toPixel(c, td.drive2)
  const p4 = toPixel(c, td.pullback2)
  const p5 = toPixel(c, td.drive3)
  const pts = [p1, p2, p3, p4, p5]
  // 至少需要前两个点才能画
  if (!p1 || !p2) return []

  const available = pts.filter(Boolean) as [number, number][]
  const children: GE[] = []
  const color = '#CE93D8'

  // 连线：依次连接已有的点
  for (let i = 0; i < available.length - 1; i++) {
    children.push({
      type: 'line',
      shape: { x1: available[i][0], y1: available[i][1], x2: available[i + 1][0], y2: available[i + 1][1] },
      style: { stroke: color, lineWidth: 2 },
      silent: true,
    })
  }

  // 控制点
  for (const pt of available) {
    children.push(ctrlCircle(pt[0], pt[1], color))
  }

  // 比例标注（需要至少 3 个点）
  const dataPts = [td.drive1, td.pullback1, td.drive2, td.pullback2, td.drive3]
  const pixPts = [p1, p2, p3, p4, p5]

  // drive1→pullback1→drive2 回撤比
  if (p1 && p2 && p3) {
    const retrace1 = Math.abs(dataPts[1].value - dataPts[0].value) / Math.abs(dataPts[2].value - dataPts[0].value)
    const midX = (pixPts[1]![0] + pixPts[0]![0]) / 2
    const midY = (pixPts[1]![1] + pixPts[0]![1]) / 2
    children.push({
      type: 'text', x: midX + 8, y: midY - 10,
      style: { text: `${(retrace1 * 100).toFixed(1)}%`, fill: '#CE93D8', fontSize: 10, fontWeight: 'bold' },
      silent: true,
    })
  }

  // drive2→pullback2→drive3 回撤比
  if (p3 && p4 && p5) {
    const retrace2 = Math.abs(dataPts[3].value - dataPts[2].value) / Math.abs(dataPts[4].value - dataPts[2].value)
    const midX = (pixPts[3]![0] + pixPts[2]![0]) / 2
    const midY = (pixPts[3]![1] + pixPts[2]![1]) / 2
    children.push({
      type: 'text', x: midX + 8, y: midY - 10,
      style: { text: `${(retrace2 * 100).toFixed(1)}%`, fill: '#CE93D8', fontSize: 10, fontWeight: 'bold' },
      silent: true,
    })
  }

  // drive1→drive2 扩展比
  if (p1 && p2 && p3) {
    const ratio = Math.abs(dataPts[2].value - dataPts[0].value) / Math.abs(dataPts[1].value - dataPts[0].value || 1)
    children.push({
      type: 'text', x: pixPts[2]![0] + 8, y: pixPts[2]![1],
      style: { text: `D2 (${ratio.toFixed(3)}x)`, fill: '#AB47BC', fontSize: 10 },
      silent: true,
    })
  }

  // drive2→drive3 扩展比（类比 drive1→drive2）
  if (p3 && p5 && p4) {
    const ratio = Math.abs(dataPts[4].value - dataPts[2].value) / Math.abs(dataPts[3].value - dataPts[2].value || 1)
    children.push({
      type: 'text', x: pixPts[4]![0] + 8, y: pixPts[4]![1],
      style: { text: `D3 (${ratio.toFixed(3)}x)`, fill: '#AB47BC', fontSize: 10 },
      silent: true,
    })
  }

  // "三推" 标签
  if (available.length >= 2) {
    children.push({
      type: 'text', x: available[0][0], y: available[0][1] - 16,
      style: { text: '三推 (Three Drives)', fill: '#CE93D8', fontSize: 11, fontWeight: 'bold' },
      silent: true,
    })
  }

  return [{ type: 'group', id: `d-${td.id}`, children }]
}

// ================================================================
// 统一渲染调度
// ================================================================

const twoPointBuilders: Record<string, (c: echarts.ECharts, el: TwoPointElement) => GE[]> = {
  trendLine: buildTrendLine,
  horizontalLine: buildHorizontalLine,
  rectangle: buildRectangle,
  ellipse: buildEllipse,
  fibonacciRetracement: buildFibonacci,
}

/**
 * 跟踪上一次渲染的 graphic 元素 ID 集合
 * 用于判断是否需要 replaceMerge（仅在元素被移除时使用）
 */
let lastGraphicIds = new Set<string>()

/**
 * updateGraphic —— 将所有绘图元素的逻辑坐标实时转为像素坐标并渲染
 *
 * 调用时机：元素增删改 / dataZoom / resize / 鼠标移动预览
 *
 * 关键优化：
 * 1. 无绘图元素且上次也没有时，跳过 setOption 调用
 * 2. 仅当有元素被移除时使用 replaceMerge（清除旧的 graphic group）
 *    否则使用普通 merge —— 避免 replaceMerge 导致先清除再重建的一帧闪烁
 */
function updateGraphic(
  chart: echarts.ECharts,
  elements: DrawingElement[],
  temp?: DrawingElement | null,
): void {
  const all = temp ? [...elements, temp] : elements
  const graphic: GE[] = []
  for (const el of all) {
    if (el.type === 'threeDrives') {
      graphic.push(...buildThreeDrives(chart, el))
    } else {
      const builder = twoPointBuilders[el.type]
      if (builder) graphic.push(...builder(chart, el))
    }
  }

  // 收集当前所有 graphic group 的 id
  const currentIds = new Set<string>()
  for (const g of graphic) {
    if (g.id) currentIds.add(g.id)
  }

  // 无元素且上次也无元素 → 不调用 setOption，避免干扰渲染
  if (currentIds.size === 0 && lastGraphicIds.size === 0) return

  // 判断是否有元素被移除（旧 id 不在新集合中）
  let hasRemoval = false
  for (const oldId of lastGraphicIds) {
    if (!currentIds.has(oldId)) {
      hasRemoval = true
      break
    }
  }

  lastGraphicIds = currentIds

  if (hasRemoval) {
    // 有元素被移除 → 使用 replaceMerge 清除旧 graphic
    chart.setOption({ graphic }, { replaceMerge: ['graphic'] })
  } else {
    // 仅更新/新增 → 使用普通 merge，避免闪烁
    chart.setOption({ graphic })
  }
}

/** 构造三推临时预览元素（已收集的点 + 当前鼠标位置） */
function buildThreeDrivesTemp(collectedPoints: DataPoint[], current: DataPoint): ThreeDrivesData {
  const pts = [...collectedPoints, current]
  // 填充不够 5 个点的位置用 current
  while (pts.length < 5) pts.push(current)
  return {
    id: '__temp__',
    type: 'threeDrives',
    drive1: pts[0],
    pullback1: pts[1],
    drive2: pts[2],
    pullback2: pts[3],
    drive3: pts[4],
  }
}

// ================================================================
// 主 Hook
// ================================================================

export interface UseChartDrawingReturn {
  interactionState: InteractionState
  elements: DrawingElement[]
  activeTool: DrawingToolType | null
  setActiveTool: (tool: DrawingToolType | null) => void
  clearAll: () => void
  removeElement: (id: string) => void
  bindChart: (chart: echarts.ECharts) => void
  unbindChart: () => void
}

export function useChartDrawing(): UseChartDrawingReturn {
  const [interactionState, setInteractionState] = useState<InteractionState>('IDLE')
  const [elements, setElements] = useState<DrawingElement[]>([])
  const [activeTool, setActiveToolState] = useState<DrawingToolType | null>(null)

  const chartRef = useRef<echarts.ECharts | null>(null)
  const elementsRef = useRef<DrawingElement[]>([])
  const activeToolRef = useRef<DrawingToolType | null>(null)
  const stateRef = useRef<InteractionState>('IDLE')
  const drawStartRef = useRef<DataPoint | null>(null)
  /** 多点绘图已收集的点（三推需要 5 个点） */
  const drawPointsRef = useRef<DataPoint[]>([])
  const dragTargetRef = useRef<DragTarget | null>(null)
  /** 当前临时预览元素（绘图过程中），确保 dataZoom / resize 等重绘时不丢失 */
  const tempElementRef = useRef<DrawingElement | null>(null)

  // 同步 ref（避免事件回调中的闭包陷阱）
  useEffect(() => { elementsRef.current = elements }, [elements])
  useEffect(() => { stateRef.current = interactionState }, [interactionState])

  /** 设置工具并重置绘图状态 */
  const setActiveTool = useCallback((tool: DrawingToolType | null) => {
    activeToolRef.current = tool
    setActiveToolState(tool)
    // 切换工具时取消正在进行的绘制
    drawStartRef.current = null
    drawPointsRef.current = []
    tempElementRef.current = null
    if (stateRef.current === 'DRAWING') {
      setInteractionState('IDLE')
      const c = chartRef.current
      if (c) { setNativeInteraction(c, true); updateGraphic(c, elementsRef.current) }
    }
  }, [])

  // ================================================================
  // 原生交互拦截
  // ================================================================

  /**
   * 进入 DRAWING / DRAGGING 时禁用 dataZoom inside + tooltip
   * 回到 IDLE 时恢复
   *
   * 注意：只修改 inside 型 dataZoom 的 disabled 属性，
   * 不传入完整数组，避免覆盖 slider 的颜色/位置等配置导致图表变黑白。
   */
  function setNativeInteraction(chart: echarts.ECharts, enabled: boolean) {
    // 从当前配置中读取 dataZoom，只修改 inside 类型的 disabled
    const currentDZ = (chart.getOption() as { dataZoom?: Array<{ type?: string }> }).dataZoom || []
    const patchedDZ = currentDZ.map(dz =>
      dz.type === 'inside' ? { ...dz, disabled: !enabled } : dz
    )
    chart.setOption({
      tooltip: { show: enabled },
      dataZoom: patchedDZ,
    })
  }

  // ================================================================
  // 命中检测
  // ================================================================

  const hitTest = useCallback((mx: number, my: number): DragTarget | null => {
    const chart = chartRef.current
    if (!chart) return null

    for (const el of elementsRef.current) {
      // === 三推：5 个控制点 + 连线命中 ===
      if (el.type === 'threeDrives') {
        const td = el as ThreeDrivesData
        const handles: Array<{ key: DragTarget['handle']; pt: DataPoint }> = [
          { key: 'drive1', pt: td.drive1 },
          { key: 'pullback1', pt: td.pullback1 },
          { key: 'drive2', pt: td.drive2 },
          { key: 'pullback2', pt: td.pullback2 },
          { key: 'drive3', pt: td.drive3 },
        ]
        const pxPts = handles.map(h => ({ ...h, px: toPixel(chart, h.pt) }))
        // 控制点命中
        for (const { key, px } of pxPts) {
          if (px && hitCircle(mx, my, px[0], px[1])) {
            return { elementId: el.id, handle: key, dragStartData: toData(chart, mx, my)!, originalElement: structuredClone(el) }
          }
        }
        // 连线命中
        const validPx = pxPts.filter(p => p.px).map(p => p.px!)
        for (let i = 0; i < validPx.length - 1; i++) {
          if (hitLine(mx, my, validPx[i][0], validPx[i][1], validPx[i + 1][0], validPx[i + 1][1])) {
            return { elementId: el.id, handle: 'body', dragStartData: toData(chart, mx, my)!, originalElement: structuredClone(el) }
          }
        }
        continue
      }

      // === 双点图形 ===
      const tpEl = el as TwoPointElement
      const sp = toPixel(chart, tpEl.start), ep = toPixel(chart, tpEl.end)
      if (!sp || !ep) continue

      // 控制点优先
      if (hitCircle(mx, my, sp[0], sp[1])) {
        return { elementId: el.id, handle: 'start', dragStartData: toData(chart, mx, my)!, originalElement: structuredClone(el) }
      }
      if (hitCircle(mx, my, ep[0], ep[1])) {
        return { elementId: el.id, handle: 'end', dragStartData: toData(chart, mx, my)!, originalElement: structuredClone(el) }
      }

      // 图形体命中
      let bodyHit = false
      if (el.type === 'trendLine' || el.type === 'horizontalLine') {
        bodyHit = hitLine(mx, my, sp[0], sp[1], ep[0], ep[1])
      } else if (el.type === 'rectangle') {
        bodyHit = hitRectEdge(mx, my, sp[0], sp[1], ep[0], ep[1])
      } else if (el.type === 'ellipse') {
        bodyHit = hitRectEdge(mx, my, sp[0], sp[1], ep[0], ep[1])
      } else if (el.type === 'fibonacciRetracement') {
        bodyHit = hitLine(mx, my, sp[0], sp[1], ep[0], ep[1])
      }

      if (bodyHit) {
        return { elementId: el.id, handle: 'body', dragStartData: toData(chart, mx, my)!, originalElement: structuredClone(el) }
      }
    }
    return null
  }, [])

  // ================================================================
  // ZRender 事件处理（点击-点击交互模型）
  // ================================================================

  /**
   * click 事件 —— 核心绘图交互
   *
   * 富途式交互：
   *   IDLE + 有工具 + click → 记录起点，进入 DRAWING
   *   DRAWING + click → 记录终点，创建元素，回到 IDLE
   *   水平线特殊：单击即完成
   */
  /** 完成绘制：创建元素、重置状态 */
  const finishDrawing = useCallback((chart: echarts.ECharts, newEl: DrawingElement) => {
    tempElementRef.current = null
    setElements(prev => {
      const next = [...prev, newEl]
      updateGraphic(chart, next)
      return next
    })
    drawStartRef.current = null
    drawPointsRef.current = []
    setInteractionState('IDLE')
    setNativeInteraction(chart, true)
    activeToolRef.current = null
    setActiveToolState(null)
  }, [])

  const onClick = useCallback((e: { offsetX: number; offsetY: number }) => {
    const chart = chartRef.current
    if (!chart) return
    const tool = activeToolRef.current
    const point = toData(chart, e.offsetX, e.offsetY)
    if (!point) return

    if (stateRef.current === 'IDLE' && tool) {
      // ===== 水平线：单击即完成 =====
      if (tool === 'horizontalLine') {
        const id = uuidv4()
        const opt = chart.getOption() as { xAxis?: Array<{ data?: string[] }> }
        const xLen = opt?.xAxis?.[0]?.data?.length ?? 100
        const newEl: DrawingElement = {
          id, type: 'horizontalLine',
          start: { categoryIndex: 0, value: point.value },
          end: { categoryIndex: xLen - 1, value: point.value },
        }
        finishDrawing(chart, newEl)
        return
      }

      // ===== 三推：第一个点 =====
      if (tool === 'threeDrives') {
        drawPointsRef.current = [point]
        setInteractionState('DRAWING')
        setNativeInteraction(chart, false)
        const tempEl = buildThreeDrivesTemp([point], point)
        tempElementRef.current = tempEl
        updateGraphic(chart, elementsRef.current, tempEl)
        return
      }

      // ===== 双点工具：第一次点击记录起点 =====
      drawStartRef.current = point
      setInteractionState('DRAWING')
      setNativeInteraction(chart, false)
    } else if (stateRef.current === 'DRAWING') {
      // ===== 三推：收集后续点 =====
      if (tool === 'threeDrives') {
        const pts = drawPointsRef.current
        pts.push(point)
        if (pts.length >= 5) {
          // 5 个点收齐，创建三推元素
          finishDrawing(chart, {
            id: uuidv4(),
            type: 'threeDrives',
            drive1: pts[0],
            pullback1: pts[1],
            drive2: pts[2],
            pullback2: pts[3],
            drive3: pts[4],
          })
        } else {
          const tempEl = buildThreeDrivesTemp(pts, point)
          tempElementRef.current = tempEl
          updateGraphic(chart, elementsRef.current, tempEl)
        }
        return
      }

      // ===== 双点工具：第二次点击确认终点 =====
      if (drawStartRef.current) {
        const start = drawStartRef.current
        const newEl: DrawingElement = { id: uuidv4(), type: tool!, start, end: point } as DrawingElement
        finishDrawing(chart, newEl)
      }
    }
  }, [finishDrawing])

  /**
   * mousemove —— 绘图预览 + 拖拽更新
   */
  const onMouseMove = useCallback((e: { offsetX: number; offsetY: number }) => {
    const chart = chartRef.current
    if (!chart) return
    const current = toData(chart, e.offsetX, e.offsetY)
    if (!current) return

    // ===== DRAWING 预览 =====
    if (stateRef.current === 'DRAWING' && activeToolRef.current) {
      // 三推多点预览
      if (activeToolRef.current === 'threeDrives' && drawPointsRef.current.length > 0) {
        const temp = buildThreeDrivesTemp(drawPointsRef.current, current)
        tempElementRef.current = temp
        updateGraphic(chart, elementsRef.current, temp)
        return
      }
      // 双点工具预览
      if (drawStartRef.current) {
        const temp: DrawingElement = {
          id: '__temp__',
          type: activeToolRef.current,
          start: drawStartRef.current,
          end: current,
        } as DrawingElement
        tempElementRef.current = temp
        updateGraphic(chart, elementsRef.current, temp)
        return
      }
    }

    // ===== DRAGGING 更新 =====
    if (stateRef.current === 'DRAGGING' && dragTargetRef.current) {
      const { elementId, handle, dragStartData, originalElement } = dragTargetRef.current

      const updated = elementsRef.current.map(el => {
        if (el.id !== elementId) return el

        // === 三推拖拽 ===
        if (el.type === 'threeDrives') {
          const td = el as ThreeDrivesData
          const orig = originalElement as ThreeDrivesData
          // 单个控制点拖拽
          const driveHandles = ['drive1', 'pullback1', 'drive2', 'pullback2', 'drive3'] as const
          if ((driveHandles as readonly string[]).includes(handle)) {
            return { ...td, [handle]: current }
          }
          // body: 整体平移
          const dCat = current.categoryIndex - dragStartData.categoryIndex
          const dVal = current.value - dragStartData.value
          const shift = (o: DataPoint): DataPoint => ({
            categoryIndex: o.categoryIndex + dCat, value: o.value + dVal,
          })
          return {
            ...td,
            drive1: shift(orig.drive1),
            pullback1: shift(orig.pullback1),
            drive2: shift(orig.drive2),
            pullback2: shift(orig.pullback2),
            drive3: shift(orig.drive3),
          }
        }

        // === 双点图形拖拽 ===
        const tpEl = el as TwoPointElement
        const tpOrig = originalElement as TwoPointElement
        if (handle === 'start') return { ...tpEl, start: current }
        if (handle === 'end') return { ...tpEl, end: current }
        // body: 整体平移
        const dCat = current.categoryIndex - dragStartData.categoryIndex
        const dVal = current.value - dragStartData.value
        return {
          ...tpEl,
          start: { categoryIndex: tpOrig.start.categoryIndex + dCat, value: tpOrig.start.value + dVal },
          end: { categoryIndex: tpOrig.end.categoryIndex + dCat, value: tpOrig.end.value + dVal },
        }
      })
      // 直接重绘（不走 setState 以避免延迟）
      updateGraphic(chart, updated)
      elementsRef.current = updated
    }
  }, [])

  /**
   * mousedown —— 拖拽开始（仅在无工具激活时）
   */
  const onMouseDown = useCallback((e: { offsetX: number; offsetY: number }) => {
    const chart = chartRef.current
    if (!chart || activeToolRef.current || stateRef.current !== 'IDLE') return

    const target = hitTest(e.offsetX, e.offsetY)
    if (target) {
      dragTargetRef.current = target
      setInteractionState('DRAGGING')
      setNativeInteraction(chart, false)
    }
  }, [hitTest])

  /**
   * mouseup —— 拖拽结束
   */
  const onMouseUp = useCallback(() => {
    const chart = chartRef.current
    if (!chart || stateRef.current !== 'DRAGGING') return

    // 将 ref 中的最新数据同步到 state
    setElements([...elementsRef.current])
    dragTargetRef.current = null
    setInteractionState('IDLE')
    setNativeInteraction(chart, true)
  }, [])

  // ================================================================
  // ESC 键取消绘制
  // ================================================================

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const chart = chartRef.current
        if (stateRef.current === 'DRAWING' && chart) {
          drawStartRef.current = null
          drawPointsRef.current = []
          tempElementRef.current = null
          setInteractionState('IDLE')
          setNativeInteraction(chart, true)
          updateGraphic(chart, elementsRef.current) // 清除预览
        }
        activeToolRef.current = null
        setActiveToolState(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // ================================================================
  // 绑定 / 解绑
  // ================================================================

  const bindChart = useCallback((chart: echarts.ECharts) => {
    chartRef.current = chart
    const zr = chart.getZr()
    zr.on('click', onClick)
    zr.on('mousemove', onMouseMove)
    zr.on('mousedown', onMouseDown)
    zr.on('mouseup', onMouseUp)

    // dataZoom 事件：缩放/平移后重新计算像素坐标（保留临时预览）
    chart.on('dataZoom', () => updateGraphic(chart, elementsRef.current, tempElementRef.current))

    // 劫持 resize 以在容器尺寸变化后重绘（保留临时预览）
    const origResize = chart.resize.bind(chart)
    chart.resize = (...args: Parameters<typeof chart.resize>) => {
      origResize(...args)
      requestAnimationFrame(() => updateGraphic(chart, elementsRef.current, tempElementRef.current))
    }
  }, [onClick, onMouseMove, onMouseDown, onMouseUp])

  const unbindChart = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    const zr = chart.getZr()
    zr.off('click', onClick)
    zr.off('mousemove', onMouseMove)
    zr.off('mousedown', onMouseDown)
    zr.off('mouseup', onMouseUp)
    chart.off('dataZoom')
    chartRef.current = null
  }, [onClick, onMouseMove, onMouseDown, onMouseUp])

  // ================================================================
  // 元素操作
  // ================================================================

  const clearAll = useCallback(() => {
    setElements([])
    const c = chartRef.current
    if (c) updateGraphic(c, [])
  }, [])

  const removeElement = useCallback((id: string) => {
    setElements(prev => {
      const next = prev.filter(el => el.id !== id)
      const c = chartRef.current
      if (c) updateGraphic(c, next)
      return next
    })
  }, [])

  // elements 变化时同步渲染（保留临时预览）
  useEffect(() => {
    const c = chartRef.current
    if (c) updateGraphic(c, elements, tempElementRef.current)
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

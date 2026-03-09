/**
 * FinanceChartWidget — React 组件：ECharts 股票图表的渲染容器
 *
 * 这是整个架构中最关键的组件，实现了"DOM 寄生"模式：
 *
 * 核心问题：
 *   CKEditor 的 Undo/Redo 会销毁并重建 View 层 DOM。
 *   如果我们让 React 管理 ECharts 的 Canvas DOM，
 *   那么每次 Undo/Redo 都会导致 Canvas 被销毁，
 *   丢失 DataZoom、Tooltip 等交互状态，并产生重 init 的性能开销。
 *
 * 解决方案——DOM 寄生：
 *   1. ECharts 的 Canvas 容器由全局缓存池管理，不受 React 虚拟 DOM 控制
 *   2. React 组件只提供一个"壳"容器（mountRef）
 *   3. 在 useLayoutEffect 中，通过原生 appendChild 将缓存池中的 Canvas DOM
 *      "寄生"到 React 组件的壳中
 *   4. Undo/Redo 时，组件先卸载再重新挂载，但 Canvas DOM 从缓存池取出，
 *      是同一个 DOM 节点，所有交互状态完好保留
 *
 * 避开 React 虚拟 DOM 冲突：
 *   React 的 reconciler 会对比虚拟 DOM 和真实 DOM。如果我们在 React 管理的
 *   区域内用原生 API 插入 DOM，React 可能会在后续渲染中删除它。
 *   解决方法：使用空的 <div ref={mountRef} /> 作为挂载点，内部不放任何 React 子元素，
 *   这样 React 的 diffing 不会触碰 mountRef 内部的 DOM 树。
 */

import { useRef, useLayoutEffect, useEffect, memo } from 'react'
import type { EChartsCoreOption } from 'echarts'
import {
  getFromPool,
  createInPool,
  markUnmounted,
  resizeInstance,
} from '../pool/chartInstancePool'
import { useChartDrawing } from '../drawing/useChartDrawing'
import DrawingToolbar from '../drawing/DrawingToolbar'

interface FinanceChartWidgetProps {
  /** 图表的唯一标识，由 CKEditor Model 层提供 */
  uuid: string
  /** ECharts 配置项 */
  options: EChartsCoreOption
  /** 股票代码（用于显示） */
  symbol?: string
}

/**
 * React.memo 包裹，避免父组件重渲染时导致图表不必要的重挂载
 */
const FinanceChartWidget = memo<FinanceChartWidgetProps>(({ uuid, options }) => {
  /**
   * mountRef：React 组件的"壳"容器
   *
   * 这个 div 由 React 管理其存在与否，
   * 但其内部的子节点（ECharts Canvas DOM）完全由缓存池管理。
   * React 不会干扰 mountRef.current.children。
   */
  const mountRef = useRef<HTMLDivElement>(null)

  /**
   * ResizeObserver：监听容器尺寸变化，触发 ECharts resize
   */
  const resizeObserverRef = useRef<ResizeObserver | null>(null)

  /**
   * 绘图交互引擎 Hook
   * 提供状态机、事件拦截、坐标转换等核心能力
   */
  const {
    interactionState,
    activeTool,
    setActiveTool,
    clearAll,
    bindChart,
    unbindChart,
  } = useChartDrawing()

  /**
   * useLayoutEffect —— DOM 寄生的核心逻辑
   *
   * 为什么用 useLayoutEffect 而不是 useEffect？
   * 因为我们需要在浏览器绘制之前完成 DOM 操作，
   * 避免出现"先渲染空壳 → 再插入图表"的视觉闪烁。
   *
   * 执行流程：
   * 1. 检查缓存池中是否存在该 uuid 的条目
   * 2. 命中 → 复用已有的 Canvas DOM（Undo/Redo 场景）
   * 3. 未命中 → 创建新实例并入池
   * 4. 通过 appendChild 将 Canvas DOM 寄生到 mountRef 中
   * 5. 将 ECharts 实例绑定到绘图引擎
   */
  useLayoutEffect(() => {
    const mountEl = mountRef.current
    if (!mountEl) return

    // ===== 步骤 1：尝试从缓存池获取 =====
    let entry = getFromPool(uuid)

    if (entry) {
      // ===== 命中缓存（Undo/Redo 场景）=====
      //
      // 关键：绝对禁止调用 echarts.init()！
      // 直接将缓存的 DOM 节点通过 appendChild 平移到新的挂载点。
      //
      // appendChild 的浏览器行为：
      // 如果目标节点已有父节点，会先从旧父节点移除，再插入新父节点。
      // 这是一个 O(1) 的 DOM 操作，Canvas 状态完整保留。
      //
      // 为什么这不会和 React 冲突？
      // 因为 mountRef 内部没有任何 React 子元素（是空 div），
      // React 的 diffing 算法不会触碰它内部的原生 DOM 子节点。
      mountEl.appendChild(entry.dom)

      // 尺寸可能变化了（比如编辑器宽度调整），触发 resize
      requestAnimationFrame(() => {
        resizeInstance(uuid)
      })
    } else {
      // ===== 未命中缓存（首次创建）=====
      entry = createInPool(uuid, options)

      // 将新创建的 DOM 寄生到 mountRef 中
      mountEl.appendChild(entry.dom)

      // 初次挂载后可能需要 resize 以适应容器
      requestAnimationFrame(() => {
        resizeInstance(uuid)
      })
    }

    // ===== 绑定绘图引擎到 ECharts 实例 =====
    // 这一步会：
    // - 获取 ZRender 实例并接管 mousedown/mousemove/mouseup 事件
    // - 监听 dataZoom 事件，确保缩放/平移时重绘所有图形
    // - 劫持 chart.resize() 以在窗口变化时重绘图形
    bindChart(entry.instance)

    // ===== 清理函数 =====
    // 当组件卸载时（包括 Undo 导致的视图销毁），标记为未挂载
    // 绝不在这里调用 instance.dispose()！
    // 因为 Undo 栈中可能还引用着这个 uuid，后续 Redo 时需要复用
    return () => {
      unbindChart()
      markUnmounted(uuid)
    }
  }, [uuid, options, bindChart, unbindChart])

  /**
   * ResizeObserver：处理容器尺寸变化
   * 当编辑器窗口大小改变时，ECharts 需要 resize 以重新计算布局
   */
  useEffect(() => {
    const mountEl = mountRef.current
    if (!mountEl) return

    resizeObserverRef.current = new ResizeObserver(() => {
      resizeInstance(uuid)
    })
    resizeObserverRef.current.observe(mountEl)

    return () => {
      resizeObserverRef.current?.disconnect()
      resizeObserverRef.current = null
    }
  }, [uuid])

  /**
   * MutationObserver：监听 CKEditor widget 包装层的 DOM 变化
   *
   * 问题：CKEditor 选中/拖拽 widget 时会重排 DOM（增删 class、移动子节点），
   * 导致 ECharts Canvas 渲染上下文丢失，图表变空白。
   * ResizeObserver 不会触发，因为容器尺寸并未改变。
   *
   * 解决：监听最近的 .ck-widget 祖先的 class/子节点变化，
   * 变化后用双 rAF 等布局稳定再强制 resize。
   */
  useEffect(() => {
    const mountEl = mountRef.current
    if (!mountEl) return

    const widgetWrapper = mountEl.closest('.ck-widget')
    if (!widgetWrapper) return

    const observer = new MutationObserver(() => {
      // 双 requestAnimationFrame：
      // 第一帧让浏览器完成布局计算，第二帧确认 DOM 稳定后再 resize
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resizeInstance(uuid)
        })
      })
    })

    observer.observe(widgetWrapper, {
      attributes: true,
      attributeFilter: ['class'],
      childList: true,
    })

    return () => observer.disconnect()
  }, [uuid])

  return (
    <div style={{ position: 'relative' }}>
      {/* 绘图工具栏 */}
      <DrawingToolbar
        activeTool={activeTool}
        interactionState={interactionState}
        onSelectTool={setActiveTool}
        onClearAll={clearAll}
      />
      {/* ECharts 挂载容器 */}
      <div
        ref={mountRef}
        className="finance-chart-mount"
        style={{
          width: '100%',
          minHeight: '400px',
          // 确保容器有明确的尺寸，否则 ECharts 无法正确渲染
          position: 'relative',
        }}
      />
    </div>
  )
})

FinanceChartWidget.displayName = 'FinanceChartWidget'

export default FinanceChartWidget

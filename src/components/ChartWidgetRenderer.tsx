/**
 * ChartWidgetRenderer — React 桥接层
 *
 * 负责监听 CKEditor 视图中的 financeChart RawElement 的创建与销毁，
 * 并为每个 RawElement 挂载对应的 FinanceChartWidget React 组件。
 *
 * 工作原理：
 * 1. 使用 MutationObserver 监听编辑区域内 .finance-chart-widget 元素的增删
 * 2. 当发现新的 widget 容器时，通过 createRoot 将 FinanceChartWidget 渲染到其中
 * 3. 当 widget 容器被移除时（Undo/删除），卸载对应的 React root
 *
 * 为什么需要这个桥接层？
 * CKEditor 的 RawElement 不受 CKEditor 的 View 引擎管理内部 DOM，
 * 这给了我们自由使用 React 渲染的空间。但 CKEditor 不知道 React 的存在，
 * 所以需要这个桥接层来协调两者的生命周期。
 */

import { useEffect, useRef, useCallback } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { EChartsCoreOption } from 'echarts'
import FinanceChartWidget from './FinanceChartWidget'
import { generateStockData, createStockChartOptions } from '../utils/stockDataGenerator'

interface ChartWidgetRendererProps {
  /** CKEditor 编辑区域的 DOM 元素 */
  editorElement: HTMLElement | null
}

/** 已挂载的 React Root 映射：uuid → { root, element } */
const mountedRoots = new Map<string, { root: Root; element: HTMLElement }>()

/**
 * 默认图表配置缓存：uuid → EChartsCoreOption
 * 用于在 RawElement 未携带 chartOptions 时提供默认配置
 */
const optionsCache = new Map<string, EChartsCoreOption>()

/**
 * 获取或生成图表配置
 */
function getOrCreateOptions(uuid: string, symbol: string, dataAttr?: string | null): EChartsCoreOption {
  // 优先使用 DOM 上携带的序列化配置
  if (dataAttr) {
    try {
      const parsed = JSON.parse(dataAttr) as EChartsCoreOption
      optionsCache.set(uuid, parsed)
      return parsed
    } catch {
      // JSON 解析失败，fallback 到缓存或生成
    }
  }

  // 尝试从缓存获取
  const cached = optionsCache.get(uuid)
  if (cached) return cached

  // 生成新配置
  const { data } = generateStockData(120, 50 + Math.random() * 200, symbol)
  const options = createStockChartOptions(data, symbol)
  optionsCache.set(uuid, options)
  return options
}

export default function ChartWidgetRenderer({ editorElement }: ChartWidgetRendererProps) {
  const observerRef = useRef<MutationObserver | null>(null)

  /**
   * 扫描 DOM 并挂载/卸载 React 组件
   *
   * 对比当前 DOM 中存在的 widget 容器与已挂载的 React Root，
   * 新增的容器需要挂载，已消失的容器需要卸载。
   */
  const syncWidgets = useCallback((container: HTMLElement) => {
    // 找到所有当前存在的 widget 容器
    const widgetElements = container.querySelectorAll<HTMLElement>('.finance-chart-widget')
    const currentUuids = new Set<string>()

    widgetElements.forEach((el) => {
      const uuid = el.getAttribute('data-chart-uuid')
      if (!uuid) return

      currentUuids.add(uuid)

      // 检查是否已挂载到同一个 DOM 元素
      const existing = mountedRoots.get(uuid)
      if (existing) {
        if (existing.element === el) {
          // 同一个 DOM 元素，跳过
          return
        }
        // DOM 元素变了（CKEditor 拖拽/重排导致 View 重建）
        // 必须卸载旧 root，在新元素上重新挂载
        existing.root.unmount()
        mountedRoots.delete(uuid)
      }

      // 创建 React Root 并渲染
      const symbol = el.getAttribute('data-chart-symbol') || 'STOCK'
      const options = getOrCreateOptions(uuid, symbol, el.dataset.chartOptions)

      const root = createRoot(el)
      root.render(
        <FinanceChartWidget uuid={uuid} options={options} symbol={symbol} />
      )
      mountedRoots.set(uuid, { root, element: el })
    })

    // 卸载已消失的容器
    for (const [uuid, { root }] of mountedRoots) {
      if (!currentUuids.has(uuid)) {
        root.unmount()
        mountedRoots.delete(uuid)
      }
    }
  }, [])

  useEffect(() => {
    if (!editorElement) return

    // 初始扫描
    syncWidgets(editorElement)

    // 使用 MutationObserver 监听 DOM 增删
    observerRef.current = new MutationObserver(() => {
      syncWidgets(editorElement)
    })

    observerRef.current.observe(editorElement, {
      childList: true,
      subtree: true,
    })

    return () => {
      observerRef.current?.disconnect()

      // 组件卸载时清理所有 React Root
      for (const [uuid, { root }] of mountedRoots) {
        root.unmount()
        mountedRoots.delete(uuid)
      }
    }
  }, [editorElement, syncWidgets])

  // 此组件不渲染任何可见 UI，它只是一个桥接逻辑层
  return null
}

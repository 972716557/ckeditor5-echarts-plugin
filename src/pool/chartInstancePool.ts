/**
 * 全局 ECharts 实例池化管理器
 *
 * 核心设计思想：
 * CKEditor 的 Undo/Redo 操作会销毁并重建 View 层 DOM 节点。
 * 如果每次重建都重新 echarts.init()，会导致：
 * 1. 图表交互状态（DataZoom 位置、Tooltip 等）丢失
 * 2. 大量冗余的 Canvas 初始化开销导致卡顿
 * 3. 旧的 ECharts 实例无法被 GC 回收，内存泄漏
 *
 * 本池化管理器的解决方案：
 * - 以 uuid 为 key，缓存 { dom, instance } 对
 * - 组件挂载时先查缓存，命中则直接复用 DOM（appendChild 平移）
 * - 组件卸载时不立即 dispose，而是进入延迟 GC 队列
 * - 定期巡检：对比 Model 中存活的 uuid 与池中的 uuid，回收孤儿实例
 */

import * as echarts from 'echarts'

/** 缓存池中每个条目的结构 */
export interface PoolEntry {
  /** ECharts 挂载的真实 DOM 容器（承载 Canvas） */
  dom: HTMLElement
  /** ECharts 实例引用 */
  instance: echarts.ECharts
  /** 最后一次被"使用"（挂载到视图中）的时间戳 */
  lastActiveTime: number
  /** 当前是否挂载在某个 React 组件中 */
  mounted: boolean
}

/** 延迟 GC 的等待时间（毫秒）：5 分钟的撤销容忍期 */
const GC_DELAY_MS = 5 * 60 * 1000

/** GC 巡检间隔（毫秒） */
const GC_INTERVAL_MS = 60 * 1000

/**
 * 全局缓存池
 * Key: financeChart 节点的 uuid
 * Value: { dom, instance, lastActiveTime, mounted }
 */
const pool = new Map<string, PoolEntry>()

/** GC 定时器句柄 */
let gcTimerHandle: ReturnType<typeof setInterval> | null = null

/**
 * 当前 Model 树中存活的 uuid 集合
 * 由外部在 Model 变更时调用 syncAliveUuids 更新
 */
let aliveUuids = new Set<string>()

// ===== 池化 API =====

/**
 * 从缓存池中获取指定 uuid 的条目
 *
 * @returns 命中时返回 PoolEntry，未命中返回 undefined
 */
export function getFromPool(uuid: string): PoolEntry | undefined {
  const entry = pool.get(uuid)
  if (entry) {
    // 更新活跃时间
    entry.lastActiveTime = Date.now()
    entry.mounted = true
  }
  return entry
}

/**
 * 创建新的 ECharts 实例并存入缓存池
 *
 * @param uuid - 图表的唯一标识
 * @param options - ECharts 配置项
 * @param width - 容器宽度（可选，默认 '100%'）
 * @param height - 容器高度（可选，默认 400px）
 * @returns 新创建的 PoolEntry
 */
export function createInPool(
  uuid: string,
  options: echarts.EChartsCoreOption,
  width = '100%',
  height = '400px'
): PoolEntry {
  // 创建一个脱离文档流的真实 DOM 容器
  // 这个容器由缓存池全权管理，不受 React 虚拟 DOM 控制
  const dom = document.createElement('div')
  dom.style.width = width
  dom.style.height = height

  // 必须先将 DOM 临时挂载到 body 才能正确初始化 Canvas 尺寸
  // 使用 visibility:hidden 避免闪烁
  dom.style.visibility = 'hidden'
  dom.style.position = 'absolute'
  dom.style.left = '-9999px'
  document.body.appendChild(dom)

  // 初始化 ECharts 实例
  const instance = echarts.init(dom)
  instance.setOption(options)

  // 从临时位置移除（后续由 React 组件通过 appendChild 接管）
  document.body.removeChild(dom)
  dom.style.visibility = ''
  dom.style.position = ''
  dom.style.left = ''

  const entry: PoolEntry = {
    dom,
    instance,
    lastActiveTime: Date.now(),
    mounted: true,
  }

  pool.set(uuid, entry)

  // 确保 GC 巡检已启动
  startGCTimer()

  return entry
}

/**
 * 标记某个实例已从 React 组件卸载
 * 不会立即销毁，而是标记为未挂载，等待 GC 巡检
 *
 * @param uuid - 图表的唯一标识
 */
export function markUnmounted(uuid: string): void {
  const entry = pool.get(uuid)
  if (entry) {
    entry.mounted = false
    entry.lastActiveTime = Date.now()

    // 将 DOM 从当前父节点移除，但保留在内存中
    // 防止 React 在清理时破坏我们的 Canvas
    if (entry.dom.parentNode) {
      entry.dom.parentNode.removeChild(entry.dom)
    }
  }
}

/**
 * 更新缓存池中指定实例的配置
 *
 * @param uuid - 图表的唯一标识
 * @param options - 新的 ECharts 配置
 */
export function updateOptions(uuid: string, options: echarts.EChartsCoreOption): void {
  const entry = pool.get(uuid)
  if (entry) {
    entry.instance.setOption(options, { notMerge: false })
  }
}

/**
 * 触发指定实例的 resize
 * 当容器尺寸变化时调用
 *
 * CKEditor 的 widget 拖拽/选中操作会导致 DOM 重排，
 * 使 ECharts Canvas 渲染上下文丢失。
 * 单纯 resize() 可能不够，需要额外调用 setOption 触发完整重绘。
 */
export function resizeInstance(uuid: string): void {
  const entry = pool.get(uuid)
  if (entry && entry.mounted) {
    entry.instance.resize()
    // 强制触发一次完整重绘（不改变任何配置，但让 ECharts 重新渲染所有系列）
    // 这能修复 Canvas 上下文丢失后图表变空白的问题
    const currentOption = entry.instance.getOption()
    if (currentOption) {
      entry.instance.setOption(currentOption)
    }
  }
}

// ===== GC 巡检机制 =====

/**
 * 同步当前 Model 树中存活的 uuid 列表
 * 应当在 CKEditor Model 发生变更（插入/删除图表节点）时调用
 *
 * @param uuids - 当前 Model 树中所有 financeChart 节点的 uuid 集合
 */
export function syncAliveUuids(uuids: Set<string>): void {
  aliveUuids = uuids
}

/**
 * GC 巡检核心逻辑
 *
 * 遍历缓存池中的所有条目，判断是否应被回收：
 * 1. uuid 不在 Model 存活列表中（已被彻底删除，不在 Undo 栈中）
 * 2. 且未挂载到任何 React 组件中
 * 3. 且距离上次活跃已超过 GC_DELAY_MS（5分钟撤销容忍期）
 *
 * 满足以上全部条件时，执行 instance.dispose() 释放 Canvas 资源
 */
function gcSweep(): void {
  const now = Date.now()

  for (const [uuid, entry] of pool) {
    // 如果 Model 中仍存活，跳过
    if (aliveUuids.has(uuid)) continue

    // 如果当前仍挂载在 DOM 中，跳过
    if (entry.mounted) continue

    // 如果还在撤销容忍期内，跳过
    if (now - entry.lastActiveTime < GC_DELAY_MS) continue

    // 满足回收条件：彻底销毁
    entry.instance.dispose()

    // 确保 DOM 也被清理
    if (entry.dom.parentNode) {
      entry.dom.parentNode.removeChild(entry.dom)
    }

    pool.delete(uuid)
  }

  // 如果池为空，停止定时器以避免无谓的开销
  if (pool.size === 0 && gcTimerHandle !== null) {
    clearInterval(gcTimerHandle)
    gcTimerHandle = null
  }
}

/** 启动 GC 定时巡检 */
function startGCTimer(): void {
  if (gcTimerHandle !== null) return
  gcTimerHandle = setInterval(gcSweep, GC_INTERVAL_MS)
}

/**
 * 手动触发一次 GC 巡检（用于测试或紧急清理场景）
 */
export function forceGC(): void {
  gcSweep()
}

/**
 * 获取当前缓存池大小（用于调试/监控）
 */
export function getPoolSize(): number {
  return pool.size
}

/**
 * 彻底清空缓存池（仅用于测试或页面卸载时）
 */
export function destroyAll(): void {
  for (const [, entry] of pool) {
    entry.instance.dispose()
    if (entry.dom.parentNode) {
      entry.dom.parentNode.removeChild(entry.dom)
    }
  }
  pool.clear()
  if (gcTimerHandle !== null) {
    clearInterval(gcTimerHandle)
    gcTimerHandle = null
  }
}

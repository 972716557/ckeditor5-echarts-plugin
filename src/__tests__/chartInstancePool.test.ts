/**
 * chartInstancePool 单元测试
 *
 * 测试缓存池的核心功能：
 * 1. 创建实例并入池
 * 2. 从池中获取已缓存的实例
 * 3. 标记卸载
 * 4. GC 巡检逻辑
 * 5. 池大小管理
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock echarts 模块，避免在 jsdom 中实际初始化 Canvas
vi.mock('echarts', () => {
  const mockInstance = {
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
    isDisposed: vi.fn(() => false),
  }

  return {
    init: vi.fn(() => mockInstance),
    default: {
      init: vi.fn(() => mockInstance),
    },
  }
})

// 在 mock 之后导入模块
import {
  getFromPool,
  createInPool,
  markUnmounted,
  syncAliveUuids,
  forceGC,
  getPoolSize,
  destroyAll,
} from '../pool/chartInstancePool'

describe('chartInstancePool', () => {
  beforeEach(() => {
    // 每个测试前清空缓存池
    destroyAll()
  })

  it('createInPool 应创建新实例并存入缓存池', () => {
    const entry = createInPool('test-uuid-1', { title: { text: 'Test' } })

    expect(entry).toBeDefined()
    expect(entry.dom).toBeInstanceOf(HTMLElement)
    expect(entry.instance).toBeDefined()
    expect(entry.mounted).toBe(true)
    expect(getPoolSize()).toBe(1)
  })

  it('getFromPool 应返回已缓存的实例', () => {
    createInPool('test-uuid-2', {})

    const entry = getFromPool('test-uuid-2')
    expect(entry).toBeDefined()
    expect(entry!.mounted).toBe(true)
  })

  it('getFromPool 对不存在的 uuid 应返回 undefined', () => {
    const entry = getFromPool('non-existent-uuid')
    expect(entry).toBeUndefined()
  })

  it('markUnmounted 应将实例标记为未挂载', () => {
    createInPool('test-uuid-3', {})
    markUnmounted('test-uuid-3')

    // 池中仍保留该实例（延迟 GC）
    expect(getPoolSize()).toBe(1)

    // 再次获取时会重新标记为 mounted
    const entry = getFromPool('test-uuid-3')
    expect(entry).toBeDefined()
    expect(entry!.mounted).toBe(true)
  })

  it('forceGC 应回收不在存活列表中且已超时的实例', () => {
    const entry = createInPool('test-uuid-4', {})
    markUnmounted('test-uuid-4')

    // 告知缓存池：Model 中没有任何存活的 uuid
    syncAliveUuids(new Set())

    // 设置 lastActiveTime 为很久以前（超过 GC_DELAY）
    entry.lastActiveTime = Date.now() - 10 * 60 * 1000

    // 执行 GC
    forceGC()

    // 实例应被回收
    expect(getPoolSize()).toBe(0)
    expect(getFromPool('test-uuid-4')).toBeUndefined()
  })

  it('forceGC 不应回收仍在存活列表中的实例', () => {
    const entry = createInPool('test-uuid-5', {})
    markUnmounted('test-uuid-5')

    // 告知缓存池：uuid-5 仍存活于 Model 中
    syncAliveUuids(new Set(['test-uuid-5']))

    // 即使超时也不应回收
    entry.lastActiveTime = Date.now() - 10 * 60 * 1000
    forceGC()

    expect(getPoolSize()).toBe(1)
  })

  it('forceGC 不应回收未超过延迟时间的实例（撤销容忍期）', () => {
    createInPool('test-uuid-6', {})
    markUnmounted('test-uuid-6')

    syncAliveUuids(new Set())

    // lastActiveTime 是刚刚，未超过 GC_DELAY
    forceGC()

    // 仍在容忍期内，不应回收
    expect(getPoolSize()).toBe(1)
  })

  it('destroyAll 应清空整个缓存池', () => {
    createInPool('uuid-a', {})
    createInPool('uuid-b', {})
    createInPool('uuid-c', {})

    expect(getPoolSize()).toBe(3)

    destroyAll()

    expect(getPoolSize()).toBe(0)
  })

  it('多次 createInPool 相同 uuid 应覆盖旧实例', () => {
    createInPool('same-uuid', { title: { text: 'V1' } })
    createInPool('same-uuid', { title: { text: 'V2' } })

    expect(getPoolSize()).toBe(1)
  })

  it('模拟 Undo/Redo 场景：卸载 → 重新获取应成功复用', () => {
    // 1. 创建实例
    const entry1 = createInPool('undo-redo-uuid', {})

    // 2. 模拟删除（Undo）—— 组件卸载
    markUnmounted('undo-redo-uuid')

    // 3. 模拟 Redo —— 重新获取
    const entry2 = getFromPool('undo-redo-uuid')

    // 应该是同一个实例（DOM 和 ECharts 实例都相同）
    expect(entry2).toBeDefined()
    expect(entry2!.dom).toBe(entry1.dom)
    expect(entry2!.instance).toBe(entry1.instance)
    expect(entry2!.mounted).toBe(true)
  })
})

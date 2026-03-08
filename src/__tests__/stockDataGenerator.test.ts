import { describe, it, expect } from 'vitest'
import { generateStockData, createStockChartOptions } from '../utils/stockDataGenerator'

describe('stockDataGenerator', () => {
  it('generateStockData 应生成指定天数的数据（跳过周末）', () => {
    const { data, symbol } = generateStockData(30, 100, 'TEST')
    expect(symbol).toBe('TEST')
    // 30 天中约有 8-9 天是周末，所以实际数据点约 21-22 个
    expect(data.length).toBeGreaterThan(15)
    expect(data.length).toBeLessThanOrEqual(30)
  })

  it('每个数据点应包含完整的 OHLCV 字段', () => {
    const { data } = generateStockData(10)
    for (const point of data) {
      expect(point).toHaveProperty('date')
      expect(point).toHaveProperty('open')
      expect(point).toHaveProperty('close')
      expect(point).toHaveProperty('high')
      expect(point).toHaveProperty('low')
      expect(point).toHaveProperty('volume')
      // high 应 >= open 和 close
      expect(point.high).toBeGreaterThanOrEqual(Math.max(point.open, point.close))
      // low 应 <= open 和 close
      expect(point.low).toBeLessThanOrEqual(Math.min(point.open, point.close))
    }
  })

  it('createStockChartOptions 应返回有效的 ECharts 配置', () => {
    const { data } = generateStockData(30, 100, 'OPT-TEST')
    const options = createStockChartOptions(data, 'OPT-TEST')

    expect(options).toHaveProperty('title')
    expect(options).toHaveProperty('series')
    expect(options).toHaveProperty('dataZoom')
    expect(options).toHaveProperty('xAxis')
    expect(options).toHaveProperty('yAxis')

    // 应有 4 个 series：K线、MA5、MA20、成交量
    expect(Array.isArray(options.series)).toBe(true)
    expect((options.series as unknown[]).length).toBe(4)
  })
})

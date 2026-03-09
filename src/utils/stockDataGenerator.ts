/**
 * 股票走势图模拟数据生成器
 *
 * 生成 K 线图所需的 OHLCV（开盘、最高、最低、收盘、成交量）数据
 * 以及对应的 ECharts 配置项
 */

import type { EChartsCoreOption } from 'echarts'

interface StockDataPoint {
  date: string
  open: number
  close: number
  high: number
  low: number
  volume: number
}

/**
 * 生成模拟的股票 K 线数据
 *
 * @param days - 生成的天数
 * @param startPrice - 起始价格
 * @param symbol - 股票代码（用于标题显示）
 */
export function generateStockData(
  days = 120,
  startPrice = 100,
  symbol = 'MOCK-001'
): { data: StockDataPoint[]; symbol: string } {
  const data: StockDataPoint[] = []
  let price = startPrice

  const startDate = new Date('2024-01-02')

  for (let i = 0; i < days; i++) {
    const date = new Date(startDate)
    date.setDate(date.getDate() + i)

    // 跳过周末
    const dayOfWeek = date.getDay()
    if (dayOfWeek === 0 || dayOfWeek === 6) continue

    // 随机波动
    const change = (Math.random() - 0.48) * price * 0.04
    const open = price
    const close = price + change
    const high = Math.max(open, close) + Math.random() * price * 0.02
    const low = Math.min(open, close) - Math.random() * price * 0.02
    const volume = Math.floor(Math.random() * 10000000 + 1000000)

    data.push({
      date: date.toISOString().slice(0, 10),
      open: +open.toFixed(2),
      close: +close.toFixed(2),
      high: +high.toFixed(2),
      low: +low.toFixed(2),
      volume,
    })

    price = close
  }

  return { data, symbol }
}

/**
 * 将股票数据转换为 ECharts K 线图配置项
 *
 * 包含以下子图：
 * 1. 上方：K 线主图 + MA5/MA20 均线
 * 2. 下方：成交量柱状图
 * 3. DataZoom 缩放控件
 */
export function createStockChartOptions(
  data: StockDataPoint[],
  symbol: string
): EChartsCoreOption {
  const dates = data.map((d) => d.date)
  const ohlc = data.map((d) => [d.open, d.close, d.low, d.high])
  const volumes = data.map((d, i) => {
    // 阳线（收盘 > 开盘）用红色，阴线用绿色
    const color = data[i].close >= data[i].open ? '#ef5350' : '#26a69a'
    return { value: d.volume, itemStyle: { color } }
  })

  // 计算移动平均线
  const ma5 = calcMA(data, 5)
  const ma20 = calcMA(data, 20)

  return {
    title: {
      text: symbol,
      left: 'center',
      textStyle: { color: '#e0e0e0', fontSize: 14 },
    },
    backgroundColor: '#1a1a2e',
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'cross' },
    },
    legend: {
      data: ['K线', 'MA5', 'MA20'],
      top: 30,
      textStyle: { color: '#aaa' },
    },
    grid: [
      { left: 60, right: 20, top: 60, height: '55%' },
      { left: 60, right: 20, top: '75%', height: '15%' },
    ],
    xAxis: [
      {
        type: 'category',
        data: dates,
        gridIndex: 0,
        axisLine: { lineStyle: { color: '#444' } },
        axisLabel: { color: '#999' },
      },
      {
        type: 'category',
        data: dates,
        gridIndex: 1,
        axisLine: { lineStyle: { color: '#444' } },
        axisLabel: { show: false },
      },
    ],
    yAxis: [
      {
        scale: true,
        gridIndex: 0,
        splitLine: { lineStyle: { color: '#2a2a3e' } },
        axisLine: { lineStyle: { color: '#444' } },
        axisLabel: { color: '#999' },
      },
      {
        scale: true,
        gridIndex: 1,
        splitNumber: 2,
        splitLine: { show: false },
        axisLine: { lineStyle: { color: '#444' } },
        axisLabel: { color: '#999' },
      },
    ],
    animation: true,
    animationDuration: 300,
    animationDurationUpdate: 0,
    dataZoom: [
      {
        type: 'inside',
        xAxisIndex: [0, 1],
        start: 60,
        end: 100,
      },
      {
        type: 'slider',
        xAxisIndex: [0, 1],
        top: '93%',
        height: 20,
        start: 60,
        end: 100,
      },
    ],
    series: [
      {
        name: 'K线',
        type: 'candlestick',
        data: ohlc,
        xAxisIndex: 0,
        yAxisIndex: 0,
        itemStyle: {
          color: '#ef5350',     // 阳线填充色
          color0: '#26a69a',    // 阴线填充色
          borderColor: '#ef5350',
          borderColor0: '#26a69a',
        },
      },
      {
        name: 'MA5',
        type: 'line',
        data: ma5,
        xAxisIndex: 0,
        yAxisIndex: 0,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1, color: '#e6a23c' },
      },
      {
        name: 'MA20',
        type: 'line',
        data: ma20,
        xAxisIndex: 0,
        yAxisIndex: 0,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 1, color: '#409eff' },
      },
      {
        name: '成交量',
        type: 'bar',
        data: volumes,
        xAxisIndex: 1,
        yAxisIndex: 1,
      },
    ],
  }
}

/** 计算 N 日移动平均线 */
function calcMA(data: StockDataPoint[], n: number): (number | '-')[] {
  const result: (number | '-')[] = []
  for (let i = 0; i < data.length; i++) {
    if (i < n - 1) {
      result.push('-')
      continue
    }
    let sum = 0
    for (let j = 0; j < n; j++) {
      sum += data[i - j].close
    }
    result.push(+(sum / n).toFixed(2))
  }
  return result
}

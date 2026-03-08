/**
 * InsertFinanceChartCommand — 插入股票图表命令
 *
 * 在编辑器中插入一个 financeChart 节点。
 * 每次插入时自动生成 uuid，确保图表在整个生命周期
 * （包括 Undo/Redo 栈）中具有唯一且稳定的标识。
 */

import { Command } from 'ckeditor5'
import { v4 as uuidv4 } from 'uuid'
import { generateStockData, createStockChartOptions } from '../utils/stockDataGenerator'

/** 预设的模拟股票代码 */
const SYMBOLS = [
  'AAPL', 'GOOGL', 'MSFT', 'AMZN', 'TSLA',
  'BABA', 'TCEHY', 'NVDA', 'META', 'NFLX'
]

export class InsertFinanceChartCommand extends Command {
  override execute(): void {
    const editor = this.editor

    // 生成唯一标识——这是整个架构的基石
    // 此 uuid 将跟随 Model 存入 Undo 栈，Redo 时原样恢复
    const uuid = uuidv4()

    // 随机选择一个股票代码
    const symbol = SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)]

    // 生成模拟数据和图表配置
    const { data } = generateStockData(120, 50 + Math.random() * 200, symbol)
    const chartOptions = createStockChartOptions(data, symbol)

    editor.model.change((writer) => {
      const chartElement = writer.createElement('financeChart', {
        uuid,
        symbol,
        chartOptions,
      })

      // 在当前光标位置插入
      editor.model.insertObject(chartElement)
    })
  }

  override refresh(): void {
    const model = this.editor.model
    const selection = model.document.selection
    const allowedIn = model.schema.findAllowedParent(
      selection.getFirstPosition()!,
      'financeChart'
    )

    // 只有在允许插入 Object 的位置时才启用此命令
    this.isEnabled = allowedIn !== null
  }
}

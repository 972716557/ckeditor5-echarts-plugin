/**
 * FinanceChartPlugin — CKEditor 5 图表插件主入口
 *
 * 组合 FinanceChartEditing（Schema + 转换器）和
 * InsertFinanceChartCommand（插入命令）
 */

import { Plugin } from 'ckeditor5'
import { FinanceChartEditing } from './FinanceChartEditing'
import { InsertFinanceChartCommand } from './InsertFinanceChartCommand'

export class FinanceChartPlugin extends Plugin {
  static get pluginName() {
    return 'FinanceChartPlugin' as const
  }

  static get requires() {
    return [FinanceChartEditing] as const
  }

  init(): void {
    // 注册插入命令
    this.editor.commands.add(
      'insertFinanceChart',
      new InsertFinanceChartCommand(this.editor)
    )
  }
}

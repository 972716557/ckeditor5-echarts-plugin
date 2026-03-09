/**
 * FinanceChartEditing — CKEditor 5 编辑层插件
 *
 * 负责：
 * 1. 在 Schema 中注册 financeChart 自定义节点
 * 2. 定义 Downcast（Model → View）和 Upcast（View → Model）转换器
 * 3. 确保每个图表节点携带唯一的 uuid 属性
 *
 * 关键设计：
 * - uuid 在插入时生成，且始终保存在 Model 中
 * - Undo/Redo 操作会使用 Model 中记录的 uuid 来恢复图表
 * - Downcast 时，uuid 被传递给 React Widget 组件
 * - Upcast 时，从 HTML data-属性中恢复 uuid
 */

import { Plugin, Widget, toWidget, type Editor } from 'ckeditor5'
import { syncAliveUuids } from '../pool/chartInstancePool'

export class FinanceChartEditing extends Plugin {
  static get pluginName() {
    return 'FinanceChartEditing' as const
  }

  static get requires() {
    return [Widget] as const
  }

  init(): void {
    const editor = this.editor
    this._defineSchema()
    this._defineConverters()
    this._setupModelWatcher(editor)
  }

  /**
   * 在 CKEditor Schema 中注册 financeChart 节点
   *
   * 该节点是一个 Object 类型（不可内联编辑），
   * 允许出现在 $root 层级（与段落同级）
   */
  private _defineSchema(): void {
    const schema = this.editor.model.schema

    schema.register('financeChart', {
      // Object 类型：整体选中、整体删除，不可光标进入内部编辑
      isObject: true,
      // 允许在根级别插入（与 <p>、<h1> 等同级）
      allowWhere: '$block',
      // 定义该节点携带的属性
      allowAttributes: ['uuid', 'symbol', 'chartOptions'],
    })
  }

  /**
   * 定义 Downcast（Model → View）和 Upcast（View → Model）转换器
   *
   * Downcast 策略：
   *   将 financeChart Model 节点转换为一个 <div> 容器，
   *   该容器的 data-uuid 属性携带图表的唯一标识。
   *   React 组件将通过 createRoot 挂载到此容器中。
   *
   * Upcast 策略：
   *   从粘贴/加载的 HTML 中识别带有 data-chart-uuid 的 <div>，
   *   将其还原为 financeChart Model 节点。
   */
  private _defineConverters(): void {
    const conversion = this.editor.conversion

    // ===== Downcast：Model → 编辑视图 =====
    // 使用手动转换器，因为需要同时创建 Widget 容器 + 内部 RawElement
    conversion.for('editingDowncast').elementToElement({
      model: 'financeChart',
      view: (modelElement, { writer }) => {
        const uuid = modelElement.getAttribute('uuid') as string
        const symbol = (modelElement.getAttribute('symbol') as string) || 'STOCK'

        // 1. 创建内部 RawElement —— React 将挂载到此节点
        // RawElement 的内部 DOM 不受 CKEditor View diffing 管控
        const rawElement = writer.createRawElement(
          'div',
          {
            class: 'finance-chart-widget',
            'data-chart-uuid': uuid,
            'data-chart-symbol': symbol,
          },
          (domElement) => {
            domElement.setAttribute('data-chart-uuid', uuid)
            domElement.setAttribute('data-chart-symbol', symbol)

            const options = modelElement.getAttribute('chartOptions')
            if (options) {
              domElement.dataset.chartOptions = JSON.stringify(options)
            }
          }
        )

        // 2. 创建外层 ContainerElement 并包裹为 Widget
        // toWidget() 会为容器添加选中态、拖拽手柄等 Widget 行为
        const containerElement = writer.createContainerElement('div', {
          class: 'finance-chart-wrapper',
        })
        writer.insert(writer.createPositionAt(containerElement, 0), rawElement)

        return toWidget(containerElement, writer, {
          label: `Stock chart: ${symbol}`,
        })
      },
    })

    // ===== Downcast：Model → 数据视图（用于导出 HTML）=====
    conversion.for('dataDowncast').elementToElement({
      model: 'financeChart',
      view: (modelElement, { writer }) => {
        const uuid = modelElement.getAttribute('uuid') as string
        const symbol = (modelElement.getAttribute('symbol') as string) || 'STOCK'

        return writer.createContainerElement('div', {
          class: 'finance-chart-widget',
          'data-chart-uuid': uuid,
          'data-chart-symbol': symbol,
        })
      },
    })

    // ===== Upcast：HTML → Model =====
    conversion.for('upcast').elementToElement({
      view: {
        name: 'div',
        classes: 'finance-chart-widget',
      },
      model: (viewElement, { writer }) => {
        const uuid = viewElement.getAttribute('data-chart-uuid') || ''
        const symbol = viewElement.getAttribute('data-chart-symbol') || 'STOCK'

        return writer.createElement('financeChart', {
          uuid,
          symbol,
        })
      },
    })
  }

  /**
   * 监听 Model 变更，同步存活的 uuid 列表到缓存池
   *
   * 每当 Model 发生变更（插入/删除/Undo/Redo），
   * 遍历当前 Model 树中所有 financeChart 节点，
   * 收集其 uuid，同步给缓存池的 GC 机制
   */
  private _setupModelWatcher(editor: Editor): void {
    editor.model.document.on('change:data', () => {
      const root = editor.model.document.getRoot()
      if (!root) return

      const uuids = new Set<string>()

      // 使用 Range 遍历整个 Model 树
      const range = editor.model.createRangeIn(root)
      for (const item of range.getItems()) {
        if (item.is('element', 'financeChart')) {
          const uuid = item.getAttribute('uuid') as string
          if (uuid) {
            uuids.add(uuid)
          }
        }
      }

      // 同步给缓存池，用于 GC 判断
      syncAliveUuids(uuids)
    })
  }
}

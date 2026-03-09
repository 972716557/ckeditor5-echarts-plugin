/**
 * App — 主应用组件
 *
 * 集成 CKEditor 5 编辑器与 FinanceChart 插件。
 * 提供插入图表按钮和编辑器实例管理。
 */

import { useState, useCallback, useRef } from 'react'
import { CKEditor } from '@ckeditor/ckeditor5-react'
import {
  ClassicEditor,
  Essentials,
  Paragraph,
  Bold,
  Italic,
  Heading,
  type EditorConfig,
} from 'ckeditor5'
import 'ckeditor5/ckeditor5.css'
import { FinanceChartPlugin } from './plugin/FinanceChartPlugin'
import ChartWidgetRenderer from './components/ChartWidgetRenderer'
import { getPoolSize } from './pool/chartInstancePool'

export default function App() {
  const [editorElement, setEditorElement] = useState<HTMLElement | null>(null)
  const editorRef = useRef<ClassicEditor | null>(null)
  const [poolSize, setPoolSize] = useState(0)
  const [editorError, setEditorError] = useState<string | null>(null)

  /** CKEditor 就绪回调 */
  const handleReady = useCallback((editor: ClassicEditor) => {
    editorRef.current = editor

    // 获取编辑区域 DOM（CKEditor 的 editable 元素）
    const editableEl = editor.ui.view.editable?.element
    if (editableEl) {
      setEditorElement(editableEl)
    }

    // 定期更新池大小显示
    setInterval(() => {
      setPoolSize(getPoolSize())
    }, 1000)
  }, [])

  /** 插入图表按钮点击 */
  const handleInsertChart = useCallback(() => {
    const editor = editorRef.current
    if (editor) {
      editor.execute('insertFinanceChart')
      setPoolSize(getPoolSize())
    }
  }, [])

  /** CKEditor 配置 */
  const editorConfig: EditorConfig = {
    licenseKey: 'GPL',
    plugins: [
      Essentials,
      Paragraph,
      Bold,
      Italic,
      Heading,
      FinanceChartPlugin,
    ],
    toolbar: [
      'heading', '|',
      'bold', 'italic', '|',
      'undo', 'redo',
    ],
    placeholder: '在此输入内容，或点击上方按钮插入股票走势图...',
  }

  return (
    <div className="app-container">
      <header className="app-header">
        <h1>CKEditor 5 + ECharts 股票图表插件</h1>
        <p className="app-subtitle">
          演示：ECharts 实例池化 + DOM 寄生 + 延迟 GC 架构
        </p>
      </header>

      <div className="toolbar-custom">
        <button className="btn-insert-chart" onClick={handleInsertChart}>
          插入股票走势图
        </button>
        <span className="pool-info">
          缓存池大小: {poolSize}
        </span>
        <span className="hint">
          提示: 插入图表后尝试 Ctrl+Z / Ctrl+Y 验证 Undo/Redo 不重建 ECharts 实例
        </span>
      </div>

      <div className="editor-wrapper">
        <CKEditor
          editor={ClassicEditor}
          config={editorConfig}
          data="<p>在此输入内容，或点击上方按钮插入股票走势图...</p>"
          onReady={handleReady}
          onError={(error, { phase }) => {
            console.error(`CKEditor ${phase} error:`, error)
            setEditorError(`编辑器${phase === 'initialization' ? '初始化' : '运行时'}错误: ${error.message}`)
          }}
        />
        {editorError && (
          <div style={{ color: '#f56c6c', padding: '12px', background: '#2a1a1a' }}>
            {editorError}
          </div>
        )}
      </div>

      {/* 桥接层：监听 CKEditor 视图中的图表容器并挂载 React 组件 */}
      <ChartWidgetRenderer editorElement={editorElement} />
    </div>
  )
}

/**
 * DrawingToolbar —— 绘图工具栏组件
 *
 * 提供趋势线、黄金分割等绘图工具的选择按钮，
 * 以及清除、删除等操作按钮。
 */

import type { DrawingToolType, InteractionState } from './types'

interface DrawingToolbarProps {
  activeTool: DrawingToolType | null
  interactionState: InteractionState
  onSelectTool: (tool: DrawingToolType | null) => void
  onClearAll: () => void
}

const toolConfig: { type: DrawingToolType; label: string }[] = [
  { type: 'trendLine', label: '趋势线' },
  { type: 'fibonacciRetracement', label: '黄金分割' },
]

export default function DrawingToolbar({
  activeTool,
  interactionState,
  onSelectTool,
  onClearAll,
}: DrawingToolbarProps) {
  return (
    <div style={styles.container}>
      {toolConfig.map(({ type, label }) => (
        <button
          key={type}
          style={{
            ...styles.button,
            ...(activeTool === type ? styles.activeButton : {}),
          }}
          onClick={() => onSelectTool(activeTool === type ? null : type)}
        >
          {label}
        </button>
      ))}
      <span style={styles.separator} />
      <button style={styles.button} onClick={onClearAll}>
        清除全部
      </button>
      {interactionState !== 'IDLE' && (
        <span style={styles.stateIndicator}>
          {interactionState === 'DRAWING' ? '绘制中...' : '拖拽中...'}
        </span>
      )}
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '4px 8px',
    background: '#16213e',
    borderBottom: '1px solid #2a2a4a',
  },
  button: {
    padding: '4px 10px',
    fontSize: 12,
    background: '#1a1a3e',
    color: '#ccc',
    border: '1px solid #444',
    borderRadius: 3,
    cursor: 'pointer',
  },
  activeButton: {
    background: '#FFD700',
    color: '#000',
    borderColor: '#FFD700',
  },
  separator: {
    width: 1,
    height: 16,
    background: '#444',
    margin: '0 4px',
  },
  stateIndicator: {
    fontSize: 11,
    color: '#FFD700',
    marginLeft: 8,
  },
}

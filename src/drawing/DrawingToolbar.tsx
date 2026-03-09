/**
 * DrawingToolbar —— 绘图工具栏（参考富途风格）
 *
 * 分组：线段工具 | 形状工具 | 分析工具 | 操作
 */

import type { DrawingToolType, InteractionState } from './types'

interface DrawingToolbarProps {
  activeTool: DrawingToolType | null
  interactionState: InteractionState
  onSelectTool: (tool: DrawingToolType | null) => void
  onClearAll: () => void
}

interface ToolItem {
  type: DrawingToolType
  label: string
  icon: string  // 简单用 SVG path 或 unicode 符号
}

const toolGroups: { label: string; tools: ToolItem[] }[] = [
  {
    label: '线段',
    tools: [
      { type: 'trendLine', label: '趋势线', icon: '╲' },
      { type: 'horizontalLine', label: '水平线', icon: '─' },
    ],
  },
  {
    label: '形状',
    tools: [
      { type: 'rectangle', label: '矩形', icon: '▭' },
      { type: 'ellipse', label: '椭圆', icon: '◯' },
    ],
  },
  {
    label: '分析',
    tools: [
      { type: 'fibonacciRetracement', label: '斐波那契', icon: 'F' },
      { type: 'threeDrives', label: '三推', icon: 'Ⅲ' },
    ],
  },
]

export default function DrawingToolbar({
  activeTool,
  interactionState,
  onSelectTool,
  onClearAll,
}: DrawingToolbarProps) {
  return (
    <div style={styles.container}>
      {toolGroups.map((group, gi) => (
        <div key={gi} style={styles.group}>
          {gi > 0 && <span style={styles.separator} />}
          {group.tools.map(({ type, label, icon }) => {
            const isActive = activeTool === type
            return (
              <button
                key={type}
                title={label}
                style={{
                  ...styles.button,
                  ...(isActive ? styles.activeButton : {}),
                }}
                onClick={() => onSelectTool(isActive ? null : type)}
              >
                <span style={styles.icon}>{icon}</span>
                <span>{label}</span>
              </button>
            )
          })}
        </div>
      ))}

      <span style={styles.separator} />
      <button style={styles.button} onClick={onClearAll} title="清除所有绘图">
        清除
      </button>

      {interactionState !== 'IDLE' && (
        <span style={styles.stateTag}>
          {interactionState === 'DRAWING'
            ? (activeTool === 'threeDrives' ? '依次点击 5 个点：D1→P1→D2→P2→D3' : '点击图表确定第二个点')
            : '拖拽中...'}
        </span>
      )}

      <span style={styles.hint}>ESC 取消</span>
    </div>
  )
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 8px',
    background: '#16213e',
    borderBottom: '1px solid #2a2a4a',
    flexWrap: 'wrap',
    userSelect: 'none',
  },
  group: {
    display: 'flex',
    alignItems: 'center',
    gap: 3,
  },
  button: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '3px 8px',
    fontSize: 12,
    background: '#1a1a3e',
    color: '#bbb',
    border: '1px solid #333',
    borderRadius: 3,
    cursor: 'pointer',
    transition: 'all 0.15s',
    whiteSpace: 'nowrap',
  },
  activeButton: {
    background: '#FFD700',
    color: '#000',
    borderColor: '#FFD700',
    fontWeight: 600,
  },
  icon: {
    fontSize: 14,
    lineHeight: 1,
  },
  separator: {
    width: 1,
    height: 18,
    background: '#333',
    margin: '0 4px',
    flexShrink: 0,
  },
  stateTag: {
    fontSize: 11,
    color: '#FFD700',
    background: 'rgba(255, 215, 0, 0.1)',
    padding: '2px 8px',
    borderRadius: 3,
    marginLeft: 4,
  },
  hint: {
    fontSize: 10,
    color: '#555',
    marginLeft: 'auto',
  },
}

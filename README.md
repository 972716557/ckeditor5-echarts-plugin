# CKEditor 5 + ECharts 股票图表插件

一个将 ECharts 金融 K 线图深度集成到 CKEditor 5 富文本编辑器中的 React 应用。用户可以在编辑器内插入交互式股票走势图，并在图表上进行趋势线、黄金分割等专业绘图标注。

## 核心特性

- **富文本内嵌图表**：在 CKEditor 5 编辑器中一键插入 K 线图（含 OHLCV、MA5/MA20 均线、成交量副图）
- **Undo/Redo 无损**：基于 ECharts 实例池化 + DOM 寄生架构，编辑器撤销/重做时 Canvas 状态完整保留，不触发重建
- **自定义绘图引擎**：支持在 K 线图上绘制趋势线和斐波那契回撤（黄金分割），图形锚定在逻辑数据坐标上，DataZoom 缩放/平移时 1px 不差
- **交互状态机**：通过 ZRender 事件接管 + IDLE/DRAWING/DRAGGING 三态切换，解决画笔行为与原生 tooltip、dataZoom 的事件冲突
- **延迟 GC**：实例池带 5 分钟撤销容忍期，自动巡检回收孤儿实例，防止内存泄漏

## 技术栈

- React 19 + TypeScript
- CKEditor 5（自定义 Plugin / Command / Editing 三件套）
- ECharts 6（ZRender 底层事件接管）
- Vite + Vitest

## 快速开始

```bash
npm install
npm run dev
```

打开浏览器访问 `http://localhost:5173`，点击「插入股票走势图」按钮即可体验。

## 项目结构

```
src/
├── components/
│   ├── FinanceChartWidget.tsx   # ECharts 图表容器（DOM 寄生模式）
│   └── ChartWidgetRenderer.tsx  # CKEditor ↔ React 桥接层
├── drawing/
│   ├── types.ts                 # 绘图引擎类型定义
│   ├── useChartDrawing.ts       # 核心 Hook（状态机 + 坐标转换 + 事件拦截）
│   └── DrawingToolbar.tsx       # 绘图工具栏 UI
├── plugin/
│   ├── FinanceChartPlugin.ts    # CKEditor 插件入口
│   ├── FinanceChartEditing.ts   # Model/View 转换层
│   └── InsertFinanceChartCommand.ts  # 插入图表命令
├── pool/
│   └── chartInstancePool.ts     # ECharts 实例池化管理器（含延迟 GC）
├── utils/
│   └── stockDataGenerator.ts    # K 线模拟数据生成器
└── App.tsx                      # 主应用组件
```

## 绘图功能使用

1. 插入图表后，图表上方会出现绘图工具栏
2. 点击「趋势线」或「黄金分割」激活绘图模式
3. 在图表上按住鼠标拖拽绘制
4. 绘制完成后可拖拽控制点调整位置，或拖拽线段整体移动
5. 缩放/平移 K 线图时，绘制的图形会自动跟随数据点位置

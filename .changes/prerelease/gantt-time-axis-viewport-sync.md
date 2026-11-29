---
type: 修复
packages: [gantt]
pr: 568
version: 0.1.0-alpha.33
---

修复 `useTimeAxis` 在时间轴左边界扩展、`follow` 模式下挂载首次 `fit([start, end])` 以及容器尚未具备可滚动宽度时，可能导致的可见时间条卸载重建、首屏缩放比例偏差和虚假 `scrollLeft: 0` 视口事件问题。

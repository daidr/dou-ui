---
type: 修复
packages: [dou-ui]
pr: 574
version: 0.1.0-alpha.34
---

修复 `DouChatList`、`DouVirtualList` 与 `useTouchScroll` 在 iOS 向上加载历史消息时的画面跳变、顶部卡住与滚动条失真：`DouChatList` 新增 `topThreshold`（默认 `320`）顶部预加载阈值并将 `estimateSize` 扩展为支持 `(item, index) => number` 函数签名；`useTouchScroll` 改为仅对支持原生 `scrollend` 的 iOS 触摸/惯性期正向增高通过同步负 `margin-top` 暂存偏移，并在 `scrollend`、到达物理顶部、取消触摸、无位移轻点抬起或显式导航时同一任务内原子吸收，负向变矮与旧版 WebKit 宿主同步安全相对滚动，同时新增 `absorbShift` 方法。

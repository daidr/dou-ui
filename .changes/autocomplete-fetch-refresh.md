---
type: 新增
packages: [dou-ui]
---

`DouAutocomplete` 支持在外部数据源更新后刷新或失效 `fetch` 缓存：`fetch` 函数引用变化时自动清空旧缓存（列表展开时立即重新拉取），并新增 `invalidate()` 与 `refresh()` 实例方法。

---
type: 修复
packages: [dou-ui, theme]
pr: 584
version: 0.1.0-alpha.37
---

修复 InputDate 和 DatePicker 的日期时间范围在窄容器中数字重叠或被截断的问题，Pagination 也会根据可用宽度收起邻页或切换到简洁模式，避免大页码溢出和翻页按钮拆行。百万页场景下，省略号列表也能滚动到末项并选中。

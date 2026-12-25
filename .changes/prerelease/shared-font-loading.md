---
type: 修复
packages: [dou-ui]
pr: 588
version: 0.1.0-alpha.37
---

在不支持原生自动测高的浏览器中，切换仅覆盖部分字符的缓存字体后，ChatInput、多行 Editable、ChatMessage 编辑框和自适应 Textarea 也会更新高度。同一文档内的文字测量、Ellipsis、自适应输入框、Steps 和 NodeGraph 共用一个字体加载监听器，最后一个组件卸载时自动移除。

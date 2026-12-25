---
type: 修复
packages: [dou-ui, theme]
pr: 580
version: 0.1.0-alpha.37
---

ChatInput、多行 Editable、ChatMessage 编辑框及自适应 Textarea 会随宽度和字体变化调整高度；Input 和 Textarea 设置 `maxlength` 后按原生输入容量计数，未设置时可将组合表情计为一个字。

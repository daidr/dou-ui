---
wide: true
---

# 搜索与定位

点击左下角的放大镜，在右上角输入「清单」，导图会展开「行前准备」，定位到「行李清单」。按 `Enter` 查看「采购清单」，按 `Shift + Enter` 返回上一项。

<DocDemo src="mindmap/search" column />

搜索范围包括已收起的分支。标题中包含输入的文字就会匹配，英文字母忽略大小写。输入时，焦点留在搜索框，导图只展开通往目标的分支。清空搜索框后，导图保留当前的展开状态。

## 按 ID 定位

点击「查看返程车次」，示例会调用 `focusNode('train')` 展开「回程安排」，并将键盘焦点移到「返程车次」。按需加载样式时，在入口文件中用 `import 'dou-ui/components/button/style'` 引入示例按钮的样式。

给导图设置 `ref="map"`，通过模板引用调用[实例方法](./#mindmap-exposes)。`focusNode` 返回 `Promise<boolean>`，可以根据返回值判断定位是否成功。`fitView()` 将当前展开的内容缩放到窗口内。

```ts
import { ref } from 'vue'
import type { MindMapExpose } from '@dou-ui/mindmap'

const map = ref<MindMapExpose>()
function showTrain() {
  return map.value?.focusNode('train')
}
```

## 键盘操作

焦点在主题上时，下面的 Ctrl 组合键操作导图。macOS 上用 ⌘ 代替 Ctrl。焦点在搜索框内或导图外时，这些组合键留给浏览器。

| 按键                              | 操作                                           |
| --------------------------------- | ---------------------------------------------- |
| Ctrl + F                          | 打开内置查找面板并聚焦搜索框（启用内置搜索时） |
| Ctrl + 加号 / 减号                | 放大或缩小导图                                 |
| Ctrl + 0                          | 恢复到 100%                                    |
| Enter / Shift + Enter（搜索框内） | 循环查看下一个或上一个结果                     |
| Esc（查找面板内）                 | 收起面板并回到搜索按钮，保留搜索词和浏览位置   |
| Tab                               | 依次聚焦工具栏控件和当前主题                   |
| ↑ / ↓                             | 按树的顺序移到上一个或下一个可见主题           |
| →                                 | 展开分支，或进入第一个子主题                   |
| ←                                 | 收起分支，或回到父主题                         |
| Home / End                        | 移到第一个或最后一个可见主题                   |
| Enter / 空格（主题上）            | 激活当前主题                                   |

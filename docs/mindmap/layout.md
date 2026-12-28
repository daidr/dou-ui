---
wide: true
---

# 布局与折叠

导图默认向两侧展开。将 `layout` 设为 `"right"`，所有分支就会排在根主题右侧。

在下面的「产品知识库」中切换布局，观察「设计系统」分支的位置。点击定位按钮可以直接查看最深一层的「深色模式下的文字对比度」，具体用法见[搜索与定位](./search)。

<DocDemo src="mindmap/layout" />

::: details 按需引入示例控件的样式
示例用 `DouSegmentedControl` 切换布局，用 `DouButton` 定位主题，用 `DouSpace` 排列控件。按需加载样式时，在入口文件中加入以下三行。全量样式 `dou-ui/style.css` 已包含这些控件的样式。

```ts
import 'dou-ui/components/button/style'
import 'dou-ui/components/segmented-control/style'
import 'dou-ui/components/space/style'
```

:::

## 分支顺序

双侧布局按叶子数量将一级分支分成连续的两组，第一组在右，第二组在左。每侧从上到下沿用输入顺序。折叠和展开时，各分支保持在原来的一侧。

## 平移与缩放

导图默认展示全图。若显示全图所需的缩放比例低于 80%，首屏以根主题为中心，按 80% 显示，方便阅读标题。

拖动空白处平移。点击工具栏的加减按钮调整缩放比例，点击「适应窗口」查看全图。

- 鼠标和触控板：按住 Ctrl（macOS 上为 ⌘）滚动，或在触控板上捏合。导图以指针为中心，按滚动幅度缩放。
- 触屏：在画布上双指捏合或张开，导图跟随两指中点移动。在工具栏上单指横滑可以查看其他按钮。

## 控制折叠状态

`v-model:collapsed-keys` 保存已收起的主题 ID。下例把初始值设为 `['drafts']`，先收起「草稿」。点击「草稿」或「已发布」，观察下方的 ID 列表。

<DocDemo src="mindmap/collapse" column />

将折叠列表设为 `[]` 可以展开所有分支。分别绑定 `:collapsed-keys` 和 `@update:collapsed-keys` 时，把事件传出的列表写回绑定值，导图就会按新列表更新。

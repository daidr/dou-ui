---
wide: true
---

# 思维导图

`@dou-ui/mindmap` 把一棵有序树排成只读的思维导图。传入主题和子主题即可，不需要给坐标。组件不会修改原始数据，也不提供编辑和连线工具。

## 安装

```sh
bun add dou-ui @dou-ui/mindmap
```

在 Vue 3.5 及以上的项目里按需引入组件和样式。`@dou-ui/mindmap/style` 会带上基础主题，不需要全量组件样式。

```ts
import '@dou-ui/mindmap/style'
import { DouMindMap } from '@dou-ui/mindmap'
```

已经使用 `dou-ui/style.css` 时，将上面的样式入口换成 `@dou-ui/mindmap/style.css` 即可。

可以在 `<script setup>` 中直接使用 `DouMindMap`，也可以调用 `app.use(DouMindMap)` 全局注册。思维导图不会引入流程编辑器。

## 基础用法

点击带有子主题的标题进行折叠或展开。操作后，标题留在屏幕原来的位置。收起的分支旁边显示加号。用 `v-model:collapsed-keys` 保存折叠状态。

<DocDemo src="mindmap/basic" />

## 布局与定位

默认双侧布局从根主题向两侧延伸。组件按叶子数量把一级分支分成连续的两组，先右后左，每侧从上到下保持输入顺序。收起一个分支不会导致其他分支换边。设置 `layout="right"` 后，所有主题按输入顺序从上到下排列在右侧。

首屏会尽量展示全图。如果需要缩到 80% 以下才能放下，组件会以根主题为中心，按 80% 显示。拖动空白处可以浏览其他分支，点击「适应窗口」可以查看全图。

下例有 30 个主题，最深 6 层。试试收起「设计系统」，再搜索「对比度」。搜索会展开匹配项的祖先并把结果移入视野，保留其他分支的折叠状态。

复制布局示例时，如果没有使用 `dou-ui/style.css`，请在入口文件中额外引入三个基础控件的样式。单独使用导图时无需引入它们。

```ts
import 'dou-ui/components/button/style'
import 'dou-ui/components/segmented-control/style'
import 'dou-ui/components/space/style'
```

<DocDemo src="mindmap/layout" />

- **搜索**：按标题做不区分大小写的子串匹配，包含已收起的主题。输入时定位第一项；Enter 和 Shift + Enter 循环切换结果。清空搜索只移除高亮。
- **浏览**：拖动空白处平移。用工具栏或 Ctrl / ⌘ 加滚轮缩放。「适应窗口」重新显示所有可见主题。长标题会换行，默认高度为 `560px`，可用 CSS 设置容器高度。
- **键盘**：Tab 进入导图，上下键按树的顺序移动，右键展开或进入第一个子主题，左键折叠或回到父主题，Home / End 跳到首尾，Enter 或空格激活主题。

## API

### 主题数据

```ts
interface MindMapNode {
  id: string
  label: string
  children?: readonly MindMapNode[]
}
```

`id` 在整棵树中必须唯一，重新加载同一主题时请保持不变。`label` 是纯文本标题。

### 属性

| 属性           | 类型                       | 默认值                 | 说明                                                                                     |
| -------------- | -------------------------- | ---------------------- | ---------------------------------------------------------------------------------------- |
| data           | `MindMapNode`              | 必填                   | 根主题                                                                                   |
| layout         | `'both' \| 'right'`        | `'both'`               | 双侧或向右的单侧布局                                                                     |
| collapsed-keys | `readonly string[]`        | 内部管理，初始全部展开 | 传入后由调用方控制，可用 `v-model:collapsed-keys`                                        |
| toolbar        | `boolean`                  | `true`                 | 显示搜索与缩放工具栏                                                                     |
| messages       | `Partial<MindMapMessages>` | 跟随 DouUI 语言        | 覆盖 `search`、`previous`、`next`、`zoomIn`、`zoomOut`、`fit`、`expand`、`collapse` 文案 |

### 事件

| 事件                 | 参数          | 说明                                       |
| -------------------- | ------------- | ------------------------------------------ |
| update:collapsedKeys | `string[]`    | 请求更新折叠状态，包括搜索和定位展开的祖先 |
| node-click           | `MindMapNode` | 点击或用 Enter、空格激活主题               |

### 实例方法

通过模板引用调用，实例类型为 `MindMapExpose`。

| 方法                    | 返回值             | 说明                                                             |
| ----------------------- | ------------------ | ---------------------------------------------------------------- |
| `fitView()`             | `void`             | 缩放并居中显示全部可见内容                                       |
| `focusNode(id: string)` | `Promise<boolean>` | 展开祖先，让主题可见并聚焦。找不到或受控状态未展开时返回 `false` |

可在组件上设置 `--dou-mind-map-root` 改变中心主题底色，`--dou-mind-map-1` 至 `--dou-mind-map-6` 依次控制各主分支的颜色，超过六条时循环使用。

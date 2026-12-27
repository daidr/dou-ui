---
wide: true
---

# 思维导图

`@dou-ui/mindmap` 将主题树自动排成只读思维导图。你可以展开分支逐层浏览，也可以搜索标题，直接跳到目标主题。

## 安装

```sh
bun add dou-ui @dou-ui/mindmap
```

在 Vue 3.5 及以上版本的项目中，引入 `DouMindMap` 和配套样式。`@dou-ui/mindmap/style` 包含基础主题和导图样式。

```ts
import '@dou-ui/mindmap/style'
import { DouMindMap } from '@dou-ui/mindmap'
```

项目已引入 `dou-ui/style.css` 时，改用 `@dou-ui/mindmap/style.css` 加载导图样式。

在 `<script setup>` 中导入后即可使用 `<DouMindMap>`。全局注册时调用 `app.use(DouMindMap)`。

## 基础用法

把根主题传给 `data`，用 `children` 按顺序列出子主题。`v-model:collapsed-keys` 记录已收起的主题 ID。

点击「核心观点」收起分支，再点旁边的加号展开。两次操作中，标题都停在原位。

<DocDemo src="mindmap/basic" />

- [布局与折叠](./layout)：切换单侧和双侧布局，控制展开的分支。
- [搜索与定位](./search)：按标题搜索，用 ID 定位主题，使用键盘浏览。
- [工具栏](./toolbar)：按组显示控件，替换工具栏，或从导图外部操作。
- [外观与文案](./theme)：调整配色、尺寸和工具栏提示。

## API

### 主题数据

```ts
interface MindMapNode {
  id: string
  label: string
  children?: readonly MindMapNode[]
}
```

为每个主题分配全树唯一的 `id`，重新加载时沿用原 ID。`label` 是纯文本标题，长标题自动换行。

### MindMap Props

| 属性           | 类型                                 | 默认值                 | 说明                                                                                     |
| -------------- | ------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------- |
| data           | `MindMapNode`                        | 必填                   | 根主题                                                                                   |
| layout         | `'both' \| 'right'`                  | `'both'`               | 双侧或向右的单侧布局                                                                     |
| collapsed-keys | `readonly string[]`                  | 内部管理，初始全部展开 | 传入后由调用方控制，可用 `v-model:collapsed-keys`                                        |
| toolbar        | `boolean` \| `MindMapToolbarOptions` | `true`                 | [悬浮工具栏](./toolbar)的开关，传入对象可分别控制 `search` 和 `zoom`                     |
| messages       | `Partial<MindMapMessages>`           | 跟随 DouUI 语言        | 覆盖 `search`、`previous`、`next`、`zoomIn`、`zoomOut`、`fit`、`expand`、`collapse` 文案 |

### MindMap Events

| 事件                 | 参数          | 说明                                                                 |
| -------------------- | ------------- | -------------------------------------------------------------------- |
| update:collapsedKeys | `string[]`    | 折叠状态变化时传出已收起的主题 ID 列表，包括搜索或定位触发的展开操作 |
| node-click           | `MindMapNode` | 点击或用 Enter、空格激活主题                                         |

### MindMap Slots

`#toolbar` 替换内置工具栏。插槽参数与下方的实例方法和状态相同，见[自定义工具栏](./toolbar#自定义工具栏)。

### MindMap Exposes

通过模板引用调用，实例类型为 `MindMapExpose`。

| 方法                                | 返回值             | 说明                                                                                   |
| ----------------------------------- | ------------------ | -------------------------------------------------------------------------------------- |
| `search(query: string)`             | `void`             | 设置搜索词，传入空字符串清除高亮                                                       |
| `previousResult()` / `nextResult()` | `void`             | 循环定位上一个或下一个搜索结果                                                         |
| `zoomIn()` / `zoomOut()`            | `void`             | 放大或缩小一级                                                                         |
| `fitView()`                         | `void`             | 缩放并居中显示全部可见内容                                                             |
| `focusNode(id: string)`             | `Promise<boolean>` | 展开沿途分支并聚焦目标。成功返回 `true`；ID 无效或受控分支仍处于折叠状态时返回 `false` |

| 只读状态        | 类型     | 说明                                    |
| --------------- | -------- | --------------------------------------- |
| `query`         | `string` | 搜索词                                  |
| `currentResult` | `number` | 当前结果序号，从 1 开始；结果为空时为 0 |
| `resultCount`   | `number` | 匹配的主题数                            |
| `scale`         | `number` | 缩放比例，`1` 表示 100%                 |

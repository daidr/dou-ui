---
wide: true
---

# 工具栏

左下角的工具栏可以缩放导图、适应窗口和搜索主题。点击放大镜，在右上角的查找面板输入关键词。按 `Esc` 或点击关闭按钮收起面板，焦点回到放大镜。再次打开时可以继续查看上次的搜索结果。

点击缩放百分比恢复到 100%，画布中心的位置保持不变。手动缩放范围为 10% 到 300%，达到边界时，对应按钮会禁用。「适应窗口」会根据整张导图的大小计算比例，大图可以缩到 10% 以下。

空间不足时，工具栏保持单行。边缘渐隐表示还有按钮，左右滑动或按住 `Shift` 滚动鼠标滚轮即可查看。用 `Tab` 和 `Shift + Tab` 切换焦点时，工具栏会自动滚动到当前按钮。

## 选择显示的控件

用 `toolbar` 控制工具栏。试试切换到「仅搜索」，再切换到「隐藏」。

<DocDemo src="mindmap/toolbar" />

| `toolbar`           | 显示内容                       |
| ------------------- | ------------------------------ |
| `true`（默认）      | 搜索和缩放                     |
| `{ zoom: false }`   | 仅显示搜索按钮                 |
| `{ search: false }` | 仅缩放和适应窗口               |
| `false`             | 隐藏整个工具栏，包括自定义内容 |

切换控件时会保留搜索词、匹配结果和折叠状态。调用 `search('')` 可以清空搜索。

## 自定义工具栏

用 `#toolbar` 替换内置控件。点击「查找评审」后，再点击「下一项」切换结果。右侧的百分比会跟随缩放变化。

<DocDemo src="mindmap/custom-toolbar" />

插槽接收[实例方法和只读状态](./#mindmap-exposes)。`search` 和 `zoom` 两个分组开关只控制内置控件。自定义按钮的显示条件由插槽内容决定。

## 从导图外部操作

把 `toolbar` 设为 `false`，通过模板引用调用同一组方法，就能把搜索和缩放操作放在页面已有的工具栏中。

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { DouMindMap, type MindMapExpose } from '@dou-ui/mindmap'

const map = ref<MindMapExpose>()
const data = {
  id: 'root',
  label: '项目计划',
  children: [
    { id: 'design', label: '设计评审' },
    { id: 'code', label: '代码评审' },
  ],
}
</script>

<template>
  <button type="button" @click="map?.search('评审')">查找评审</button>
  <button type="button" @click="map?.nextResult()">下一项</button>
  <button type="button" @click="map?.zoomIn()">放大</button>
  <DouMindMap ref="map" :data="data" :toolbar="false" />
</template>
```

::: details 按需引入示例样式
按需使用时，在入口文件中引入导图和示例控件的样式。

```ts
import '@dou-ui/mindmap/style'
import 'dou-ui/components/segmented-control/style'
import 'dou-ui/components/button/style'
```

:::

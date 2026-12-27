# @dou-ui/mindmap

DouUI 的只读思维导图。传入有序树即可自动排版，支持单侧与双侧布局、折叠、平移、缩放和搜索定位。

```sh
bun add dou-ui @dou-ui/mindmap
```

```vue
<script setup lang="ts">
import '@dou-ui/mindmap/style'
import { DouMindMap, type MindMapNode } from '@dou-ui/mindmap'

const data: MindMapNode = {
  id: 'root',
  label: '知识库',
  children: [
    { id: 'notes', label: '访谈笔记' },
    { id: 'plan', label: '产品规划' },
  ],
}
</script>

<template>
  <DouMindMap :data="data" />
</template>
```

`id` 在树内必须唯一。用 `layout="right"` 将主题全部排列在右侧，使用 `v-model:collapsed-keys` 保存折叠状态。

[示例和 API](https://ui.daidr.me/mindmap/)

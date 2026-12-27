<script setup lang="ts">
import { ref } from 'vue'
import { DouMindMap, type MindMapNode } from '@dou-ui/mindmap'

const data: MindMapNode = {
  id: 'root',
  label: '读书笔记',
  children: [
    {
      id: 'ideas',
      label: '核心观点',
      children: [
        { id: 'a', label: '注意力是一种有限资源' },
        { id: 'b', label: '习惯会影响决策' },
      ],
    },
    {
      id: 'actions',
      label: '行动清单',
      children: [
        { id: 'c', label: '每天记录一个问题' },
        { id: 'd', label: '每周回顾' },
      ],
    },
  ],
}
const collapsed = ref<string[]>([])
</script>

<template>
  <DouMindMap v-model:collapsed-keys="collapsed" :data="data" style="width: 100%; height: 300px" />
</template>

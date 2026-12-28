<script setup lang="ts">
import { ref } from 'vue'
import { DouMindMap, type MindMapNode } from '@dou-ui/mindmap'

const collapsed = ref(['drafts'])
const data: MindMapNode = {
  id: 'articles',
  label: '文章',
  children: [
    {
      id: 'drafts',
      label: '草稿',
      children: [
        { id: 'interview', label: '人物访谈' },
        { id: 'guide', label: '写作指南' },
      ],
    },
    {
      id: 'published',
      label: '已发布',
      children: [
        { id: 'weekly', label: '本周精选' },
        { id: 'news', label: '团队动态' },
      ],
    },
  ],
}
</script>

<template>
  <DouMindMap
    v-model:collapsed-keys="collapsed"
    :data="data"
    :toolbar="false"
    style="width: 100%; height: 240px"
  />
  <output>已收起的主题 ID：{{ JSON.stringify(collapsed) }}</output>
</template>

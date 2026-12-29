<script setup lang="ts">
import { DouMindMap, type MindMapNode } from '@dou-ui/mindmap'

const course: MindMapNode = {
  id: 'course',
  label: '摄影入门',
  children: [
    {
      id: 'light',
      label: '光线',
      children: [
        { id: 'natural', label: '自然光' },
        { id: 'studio', label: '影棚布光' },
      ],
    },
    {
      id: 'composition',
      label: '构图',
      children: [
        { id: 'thirds', label: '三分法' },
        { id: 'lines', label: '引导线' },
      ],
    },
  ],
}
</script>

<template>
  <DouMindMap class="course-map" :data="course" :messages="{ search: '搜索章节' }" />
</template>

<style scoped>
.course-map {
  width: 100%;
  height: 300px;
  --dou-mind-map-root: #533478;
  --dou-mind-map-1: #d97c34;
  --dou-mind-map-2: #4184dd;
}
</style>

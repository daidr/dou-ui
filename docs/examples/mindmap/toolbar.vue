<script setup lang="ts">
import { computed, ref } from 'vue'
import { DouSegmentedControl } from 'dou-ui'
import { DouMindMap } from '@dou-ui/mindmap'

const mode = ref('all')
const options = [
  { value: 'all', label: '全部' },
  { value: 'search', label: '仅搜索' },
  { value: 'zoom', label: '仅缩放' },
  { value: 'none', label: '隐藏' },
]
const toolbar = computed(() => {
  if (mode.value === 'search') return { zoom: false }
  if (mode.value === 'zoom') return { search: false }
  return mode.value === 'all'
})
const data = {
  id: 'guide',
  label: '城市漫步',
  children: [
    { id: 'river', label: '滨江步道' },
    { id: 'park', label: '中央公园' },
    { id: 'museum', label: '历史博物馆' },
    { id: 'street', label: '老街市集' },
  ],
}
</script>

<template>
  <div style="width: 100%">
    <DouSegmentedControl v-model="mode" size="sm" :options="options" />
    <DouMindMap :data="data" :toolbar="toolbar" style="height: 290px; margin-top: 8px" />
  </div>
</template>

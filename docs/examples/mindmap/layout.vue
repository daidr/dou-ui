<script setup lang="ts">
import { ref } from 'vue'
import { DouButton, DouSegmentedControl, DouSpace } from 'dou-ui'
import { DouMindMap, type MindMapExpose, type MindMapLayout } from '@dou-ui/mindmap'
import { topics } from './topics'

const layout = ref<MindMapLayout>('both')
const map = ref<MindMapExpose>()
const options = [
  { label: '双侧', value: 'both' },
  { label: '单侧', value: 'right' },
]
</script>

<template>
  <div style="width: 100%">
    <DouSpace wrap>
      <DouSegmentedControl v-model="layout" :options="options" />
      <DouButton @click="map?.focusNode('contrast')">定位「文字对比度」</DouButton>
    </DouSpace>
    <DouMindMap
      ref="map"
      :data="topics"
      :layout="layout"
      :style="{ height: layout === 'both' ? '540px' : '880px' }"
    />
  </div>
</template>

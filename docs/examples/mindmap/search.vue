<script setup lang="ts">
import { ref } from 'vue'
import { DouButton } from 'dou-ui'
import { DouMindMap, type MindMapExpose, type MindMapNode } from '@dou-ui/mindmap'

const map = ref<MindMapExpose>()
const collapsed = ref(['prepare', 'return'])
const data: MindMapNode = {
  id: 'trip',
  label: '周末出游',
  children: [
    {
      id: 'prepare',
      label: '行前准备',
      children: [
        { id: 'packing', label: '行李清单' },
        { id: 'shopping', label: '采购清单' },
      ],
    },
    {
      id: 'return',
      label: '回程安排',
      children: [
        { id: 'train', label: '返程车次' },
        { id: 'station', label: '接站地点' },
      ],
    },
  ],
}

function showTrain() {
  return map.value?.focusNode('train')
}
</script>

<template>
  <DouButton style="align-self: flex-start" @click="showTrain">查看返程车次</DouButton>
  <DouMindMap
    ref="map"
    v-model:collapsed-keys="collapsed"
    :data="data"
    style="width: 100%; height: 300px"
  />
</template>

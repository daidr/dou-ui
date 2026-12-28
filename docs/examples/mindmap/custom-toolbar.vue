<script setup lang="ts">
import { DouButton } from 'dou-ui'
import { DouMindMap } from '@dou-ui/mindmap'

const data = {
  id: 'plan',
  label: '项目计划',
  children: [
    { id: 'design', label: '设计评审' },
    { id: 'code', label: '代码评审' },
    { id: 'test', label: '回归测试' },
    { id: 'release', label: '上线验收' },
  ],
}
</script>

<template>
  <DouMindMap :data="data" style="width: 100%; height: 320px">
    <template #toolbar="tools">
      <div class="actions">
        <DouButton v-if="!tools.query" size="sm" @click="tools.search('评审')">查找评审</DouButton>
        <template v-else>
          <span aria-live="polite">{{ tools.currentResult }} / {{ tools.resultCount }}</span>
          <DouButton size="sm" @click="tools.nextResult">下一项</DouButton>
          <DouButton size="sm" variant="soft" @click="tools.search('')">清除</DouButton>
        </template>
      </div>
      <div class="actions">
        <DouButton size="sm" variant="soft" @click="tools.zoomOut">缩小</DouButton>
        <span>{{ Math.round(tools.scale * 100) }}%</span>
        <DouButton size="sm" variant="soft" @click="tools.zoomIn">放大</DouButton>
      </div>
    </template>
  </DouMindMap>
</template>

<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 4px;
  border: 1px solid var(--dou-color-border);
  border-radius: 10px;
  background: var(--dou-mind-map-bg);
}
</style>

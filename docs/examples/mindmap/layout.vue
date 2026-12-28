<script setup lang="ts">
import { ref } from 'vue'
import { DouButton, DouSegmentedControl, DouSpace } from 'dou-ui'
import { DouMindMap, type MindMapExpose, type MindMapLayout } from '@dou-ui/mindmap'

const topics = {
  id: 'root',
  label: '产品知识库',
  children: [
    {
      id: 'research',
      label: '用户研究',
      children: [
        {
          id: 'interviews',
          label: '访谈笔记',
          children: [
            { id: 'new', label: '新成员第一次加入团队时，如何找到与自己项目有关的文档？' },
            { id: 'repeat', label: '高频用户回访' },
          ],
        },
        { id: 'journey', label: '用户旅程地图' },
        { id: 'data', label: '调研数据与结论' },
      ],
    },
    {
      id: 'design',
      label: '设计系统',
      children: [
        {
          id: 'language',
          label: '视觉语言',
          children: [
            {
              id: 'color',
              label: '色彩',
              children: [
                {
                  id: 'semantic',
                  label: '语义色',
                  children: [
                    { id: 'contrast', label: '深色模式下的文字对比度' },
                    { id: 'states', label: '状态与反馈' },
                  ],
                },
              ],
            },
            { id: 'type', label: '字体与排版' },
          ],
        },
        { id: 'patterns', label: '交互模式' },
      ],
    },
    {
      id: 'planning',
      label: '产品规划',
      children: [
        { id: 'goals', label: '季度目标' },
        { id: 'roadmap', label: '路线图与优先级' },
      ],
    },
    {
      id: 'engineering',
      label: '工程实践',
      children: [
        {
          id: 'quality',
          label: '质量保障',
          children: [
            { id: 'tests', label: '测试用例' },
            { id: 'regression', label: '跨浏览器回归检查清单' },
            { id: 'perf', label: '性能基线' },
          ],
        },
        { id: 'review', label: '代码评审' },
        { id: 'delivery', label: '发布流程' },
      ],
    },
    {
      id: 'team',
      label: '团队协作',
      children: [
        { id: 'onboard', label: '新成员指南' },
        {
          id: 'meetings',
          label: '会议纪要',
          children: [
            { id: 'weekly', label: '每周例会' },
            { id: 'retro', label: '迭代复盘' },
          ],
        },
      ],
    },
  ],
}

const layout = ref<MindMapLayout>('both')
const map = ref<MindMapExpose>()
const options = [
  { label: '双侧', value: 'both' },
  { label: '单侧', value: 'right' },
]
</script>

<template>
  <div style="width: 100%">
    <DouSpace wrap style="margin-bottom: 8px">
      <DouSegmentedControl v-model="layout" size="sm" :options="options" />
      <DouButton size="sm" variant="soft" @click="map?.focusNode('contrast')">
        定位「对比度」
      </DouButton>
    </DouSpace>
    <DouMindMap
      ref="map"
      :data="topics"
      :layout="layout"
      :style="{ height: layout === 'both' ? '540px' : '880px' }"
    />
  </div>
</template>

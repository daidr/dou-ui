<script setup>
import { h, ref } from 'vue'
import { dialog } from 'dou-ui'

const open = ref(false)
const padding = ref('none')
const src = `data:image/svg+xml,${encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320">
    <linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="#7895b1"/><stop offset="1" stop-color="#ffe1ba"/>
    </linearGradient>
    <path fill="url(#sky)" d="M0 0H640V320H0Z"/>
    <circle cx="455" cy="117" r="45" fill="#fff3d5"/>
    <path fill="#758698" d="M0 206 160 96 332 211 491 145 640 201V320H0Z"/>
    <path fill="#435f76" d="M0 172 279 259 540 177 640 215V320H0Z"/>
    <path fill="#243e52" d="M0 223 284 280 640 219V320H0Z"/>
  </svg>`)}`
const image = { src, alt: '落日与群山', style: 'display: block; width: 100%' }

function confirmCover() {
  return dialog.confirm({
    title: '使用这张封面？',
    tone: 'primary',
    bodyPadding: 'none',
    content: () => h('img', image),
  })
}
</script>

<template>
  <DouButton variant="outline" @click="open = true">图片预览</DouButton>
  <DouButton variant="outline" @click="confirmCover">函数式确认</DouButton>
  <DouDialog v-model:open="open" title="图片预览" :body-padding="padding">
    <img v-bind="image" />
    <template #footer="{ close }">
      <DouButton variant="outline" @click="padding = padding === 'none' ? 'default' : 'none'">
        {{ padding === 'none' ? '恢复内边距' : '正文贴边' }}
      </DouButton>
      <DouButton @click="close">完成</DouButton>
    </template>
  </DouDialog>
</template>

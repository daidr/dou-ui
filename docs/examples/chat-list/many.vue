<script setup>
import { ref } from 'vue'

const lines = [
  '这周的发版清单整理好了吗？',
  '整理好了，一共十二项，其中三项还在等测试结果。',
  '上海那边的灰度从明天上午开始，先放百分之五的流量，观察半小时没有问题再继续扩大。如果监控里的错误率和首屏耗时都平稳，下午再逐步放量到百分之二十，并同步把回滚预案发到发布群里。',
]
const make = (from, count) =>
  Array.from({ length: count }, (_, index) => ({
    id: from + index,
    mine: (from + index) % 2 === 0,
    text: lines[Math.abs(from + index) % 3],
  }))

const estimateSize = (item) => (item.text.length > 40 ? 116 : 64)

const messages = ref(make(0, 1000))
const loading = ref(false)

function loadEarlier() {
  if (loading.value) return
  loading.value = true
  setTimeout(() => {
    const first = messages.value[0].id
    messages.value = [...make(first - 50, 50), ...messages.value]
    loading.value = false
  }, 400)
}
</script>

<template>
  <DouChatList
    class="list"
    :items="messages"
    item-key="id"
    :estimate-size="estimateSize"
    @top-reached="loadEarlier"
  >
    <template #item="{ item }">
      <DouChatBubble
        :placement="item.mine ? 'end' : 'start'"
        :variant="item.mine ? 'soft' : 'ghost'"
      >
        {{ item.text }}
      </DouChatBubble>
    </template>
  </DouChatList>
  <DouText variant="tertiary" size="sm"
    >共 {{ messages.length }} 条，向上滚近顶部时会提前加载更早的 50 条。</DouText
  >
</template>

<style scoped>
.list {
  height: 320px;
  border: 1px solid var(--dou-color-border);
  border-radius: var(--dou-radius-container);
}
</style>

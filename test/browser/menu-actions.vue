<script setup>
import { CheckIcon } from '@dou-ui/icons'
import { ref } from 'vue'
import { DouButton, DouMenu } from 'dou-ui'

const items = [{ key: 'review', label: '审阅菜单布局' }]
const show = ref(true)
const done = ref(false)
const actions = ref(0)
const selections = ref(0)
</script>

<template>
  <DouMenu id="dismiss" :items="items" actions-visible="always">
    <template #actions>
      <DouButton v-if="!done" size="xs" @click="done = true">看完了</DouButton>
    </template>
  </DouMenu>
  <DouMenu
    id="described"
    :items="[{ ...items[0], description: '等待合并' }]"
    actions-reserve="line"
    actions-visible="always"
  >
    <template #description="{ item }">
      <span class="stats">{{ item.description }}</span>
    </template>
    <template #actions>
      <a v-show="show" href="#pr">#355</a>
    </template>
  </DouMenu>
  <button id="toggle" @click="show = !show">切换链接</button>
  <DouMenu id="buttons" :items="items" actions-reserve="line" @select="selections++">
    <template #label="{ item }">
      <span class="lines">
        <span>{{ item.label }}</span>
        <span class="progress">3/4</span>
        <span class="stats"
          ><span>审阅 {{ actions }} 次，选择 {{ selections }} 次</span></span
        >
      </span>
    </template>
    <template #actions>
      <DouButton size="xs" aria-label="审阅" @click="actions++"><CheckIcon /></DouButton>
    </template>
  </DouMenu>
</template>

<style scoped>
nav {
  width: 220px;
}
#described,
#buttons {
  --dou-menu-item-height: auto;
}
#buttons {
  --dou-menu-padding-y: 8px;
  --dou-menu-actions-height: 24px;
}
.lines {
  display: grid;
  flex: 1;
  gap: 2px;
  line-height: 20px;
}
.progress,
.lines .stats {
  text-align: end;
}
.stats {
  display: block;
  padding-inline-end: var(--dou-menu-actions-space);
  line-height: 24px;
  font-size: 12px;
}
</style>

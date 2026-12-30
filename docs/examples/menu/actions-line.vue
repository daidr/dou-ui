<script setup>
import { GitPullRequestIcon } from '@dou-ui/icons'

const items = [
  {
    key: 'layout',
    label: '多行菜单的操作区与标题对齐',
    time: '14:08',
    summary: '调整侧边栏内边距并检查窄屏下的布局',
    progress: '3/4',
    reviews: 2,
    added: 1234,
    removed: 1056,
    pr: 506,
  },
  {
    key: 'keys',
    label: '检查菜单键盘导航',
    time: '12:30',
    summary: '补充焦点切换测试',
    progress: '1/3',
    reviews: 1,
    added: 68,
    removed: 15,
  },
]
</script>

<template>
  <DouMenu class="reviews" :items="items" actions-visible="always" actions-reserve="line">
    <template #label="{ item }">
      <span class="lines">
        <span class="line">
          <span class="title">{{ item.label }}</span>
          <time>{{ item.time }}</time>
        </span>
        <span class="line">
          <span class="summary">{{ item.summary }}</span>
          <span>{{ item.progress }}</span>
        </span>
        <span class="line stats">
          <span>审阅 {{ item.reviews }}</span>
          <span style="color: var(--dou-color-success-text)">+{{ item.added }}</span>
          <span style="color: var(--dou-color-danger-text)">−{{ item.removed }}</span>
        </span>
      </span>
    </template>
    <template #actions="{ item }">
      <a
        v-if="item.pr"
        class="pr"
        :href="`https://github.com/daidr/dou-ui/pull/${item.pr}`"
        :aria-label="`查看 PR #${item.pr}`"
      >
        <GitPullRequestIcon aria-hidden="true" />#{{ item.pr }}
      </a>
    </template>
  </DouMenu>
</template>

<style scoped>
.reviews {
  --dou-menu-item-height: auto;
  --dou-menu-padding-y: 8px;
  --dou-menu-actions-height: 24px;
  width: 220px;
  font-variant-numeric: tabular-nums;
}
.lines {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
  font-size: 12px;
  line-height: 20px;
}
.line {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
}
.title,
.summary {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}
.title {
  color: var(--dou-color-text);
  font-size: 14px;
  font-weight: 500;
}
.stats {
  padding-inline-end: var(--dou-menu-actions-space);
  line-height: var(--dou-menu-actions-height);
}
.pr {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--dou-color-text);
  font-size: 12px;
  line-height: var(--dou-menu-actions-height);
  text-decoration: none;
}
.pr:hover {
  text-decoration: underline;
}
</style>

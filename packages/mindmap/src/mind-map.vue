<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useLocale } from 'dou-ui'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FitToScreenIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
} from '@dou-ui/icons'
import { indexTree, type Topic } from './layout'
import { useViewport } from './viewport'
import type { MindMapProps, MindMapEmits, MindMapExpose } from './types'

defineOptions({ name: 'DouMindMap' })
const props = withDefaults(defineProps<MindMapProps>(), { layout: 'both', toolbar: true })
const emit = defineEmits<MindMapEmits>()
const { locale } = useLocale()
const messages = computed(() => ({
  ...(locale.value.name.startsWith('zh')
    ? {
        search: '搜索主题',
        previous: '上一个结果',
        next: '下一个结果',
        zoomIn: '放大',
        zoomOut: '缩小',
        fit: '适应窗口',
        expand: '展开',
        collapse: '折叠',
      }
    : {
        search: 'Search topics',
        previous: 'Previous result',
        next: 'Next result',
        zoomIn: 'Zoom in',
        zoomOut: 'Zoom out',
        fit: 'Fit to view',
        expand: 'Expand',
        collapse: 'Collapse',
      }),
  ...props.messages,
}))

const topics = computed(() => indexTree(props.data, props.layout))
const localKeys = ref<string[]>([])
const collapsed = computed(() => new Set(props.collapsedKeys ?? localKeys.value))
const visible = computed(() => {
  const hidden = new Set<Topic>()
  return topics.value.filter((t) => {
    if (!t.parent || (!hidden.has(t.parent) && !collapsed.value.has(t.parent.node.id))) return true
    hidden.add(t)
    return false
  })
})
const active = ref(props.data.id)
const {
  viewport,
  scene,
  drawing,
  transform,
  scale,
  fitView,
  reveal,
  zoom,
  wheel,
  drag,
  start,
  move,
  pin,
  reset,
} = useViewport(visible, active)
watch(topics, reset)
watch(visible, (items, old) => {
  if (items.some((t) => t.node.id === active.value)) return
  const hadFocus = scene.value?.contains(document.activeElement)
  const ids = new Set(items.map((t) => t.node.id))
  let ancestor = old.find((t) => t.node.id === active.value)?.parent
  while (ancestor && !ids.has(ancestor.node.id)) ancestor = ancestor.parent
  active.value = ancestor?.node.id ?? props.data.id
  if (hadFocus) nextTick(focusActive)
})

function update(keys: Set<string>) {
  localKeys.value = [...keys]
  emit('update:collapsedKeys', localKeys.value)
}
function toggle(item: Topic) {
  if (!item.children.length) return
  const keys = new Set(collapsed.value)
  const id = item.node.id
  if (keys.has(id)) keys.delete(id)
  else keys.add(id)
  active.value = id
  pin()
  update(keys)
}
function focusActive() {
  scene.value?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true })
}
function handleFocus(item: Topic, event: FocusEvent) {
  active.value = item.node.id
  if ((event.target as Element).matches(':focus-visible')) reveal(active.value, false)
}
function activate(item: Topic) {
  active.value = item.node.id
  toggle(item)
  emit('node-click', item.node)
}
function keydown(e: KeyboardEvent, item: Topic, i: number) {
  const items = visible.value
  let target: Topic | undefined
  switch (e.key) {
    case 'ArrowDown':
      target = items[i + 1]
      break
    case 'ArrowUp':
      target = items[i - 1]
      break
    case 'Home':
      target = items[0]
      break
    case 'End':
      target = items.at(-1)
      break
    case 'ArrowRight':
      if (collapsed.value.has(item.node.id)) toggle(item)
      else target = item.children[0]
      break
    case 'ArrowLeft':
      if (item.children.length && !collapsed.value.has(item.node.id)) toggle(item)
      else target = item.parent
      break
    default:
      return
  }
  e.preventDefault()
  if (target) {
    active.value = target.node.id
    reveal(active.value, false)
    nextTick(focusActive)
  }
}

async function locate(item: Topic, focus: boolean) {
  const keys = new Set(collapsed.value)
  for (let parent = item.parent; parent; parent = parent.parent) keys.delete(parent.node.id)
  if (keys.size !== collapsed.value.size) update(keys)
  await nextTick()
  const id = item.node.id
  if (!drawing.value?.boxes.has(id)) return false
  active.value = id
  reveal(id, true)
  if (focus) await nextTick(focusActive)
  return true
}
async function focusNode(id: string) {
  const item = topics.value.find((t) => t.node.id === id)
  return item ? locate(item, true) : false
}
const query = ref('')
const term = computed(() => query.value.trim().toLowerCase())
const matches = computed(() =>
  term.value ? topics.value.filter((t) => t.node.label.toLowerCase().includes(term.value)) : [],
)
const matched = computed(() => new Set(matches.value))
const cursor = ref(0)
function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  step(event.shiftKey ? -1 : 1)
}
function step(delta: number) {
  const n = matches.value.length
  if (!n) return
  cursor.value = (cursor.value + delta + n) % n
  void locate(matches.value[cursor.value]!, false)
}
watch(matches, () => {
  cursor.value = 0
  step(0)
})
function style(item: Topic) {
  const box = drawing.value?.boxes.get(item.node.id)
  return {
    left: `${box?.x ?? 0}px`,
    top: `${box?.y ?? 0}px`,
    '--branch': `var(--dou-mind-map-${(item.branch % 6) + 1})`,
  }
}
defineExpose<MindMapExpose>({ fitView, focusNode })
</script>

<template>
  <div class="dou-mind-map">
    <div v-if="toolbar" class="dou-mind-map__tools">
      <div class="dou-mind-map__search">
        <SearchIcon />
        <input
          v-model="query"
          type="search"
          :aria-label="messages.search"
          :placeholder="messages.search"
          @keydown.enter="onEnter"
        />
        <span aria-live="polite">{{
          term ? `${matches.length ? cursor + 1 : 0}/${matches.length}` : ''
        }}</span>
        <template v-if="term">
          <button
            type="button"
            :disabled="!matches.length"
            :title="messages.previous"
            @click="step(-1)"
          >
            <ChevronUpIcon />
          </button>
          <button type="button" :disabled="!matches.length" :title="messages.next" @click="step(1)">
            <ChevronDownIcon />
          </button>
        </template>
      </div>
      <div class="dou-mind-map__zoom">
        <button type="button" :title="messages.zoomOut" @click="zoom(0.8)"><MinusIcon /></button>
        <span>{{ Math.round(scale * 100) }}%</span>
        <button type="button" :title="messages.zoomIn" @click="zoom(1.25)"><PlusIcon /></button>
        <button type="button" :title="messages.fit" @click="fitView"><FitToScreenIcon /></button>
      </div>
    </div>
    <div
      ref="viewport"
      class="dou-mind-map__viewport"
      :class="{ 'is-dragging': drag }"
      @pointerdown="start"
      @pointermove="move"
      @lostpointercapture="drag = undefined"
      @wheel="wheel"
    >
      <div
        ref="scene"
        role="tree"
        :aria-label="data.label"
        class="dou-mind-map__scene"
        :style="{ transform, visibility: drawing ? 'visible' : 'hidden' }"
      >
        <svg class="dou-mind-map__links" aria-hidden="true">
          <path
            v-for="(link, i) in drawing?.links"
            :key="i"
            :d="link.d"
            :stroke="`var(--dou-mind-map-${(link.branch % 6) + 1})`"
            :stroke-width="link.depth === 1 ? 4.5 : link.depth === 2 ? 2.2 : 1.5"
            :opacity="link.depth === 1 ? 0.9 : 0.65"
          />
        </svg>
        <button
          v-for="(item, i) in visible"
          :key="item.node.id"
          role="treeitem"
          type="button"
          :data-id="item.node.id"
          :tabindex="active === item.node.id ? 0 : -1"
          :aria-level="item.depth + 1"
          :aria-posinset="item.position"
          :aria-setsize="item.parent?.children.length ?? 1"
          :aria-expanded="item.children.length ? !collapsed.has(item.node.id) : undefined"
          :title="
            item.children.length
              ? collapsed.has(item.node.id)
                ? messages.expand
                : messages.collapse
              : undefined
          "
          class="dou-mind-map__topic"
          :class="{
            'is-root': !item.depth,
            'is-branch': item.depth === 1,
            'is-parent': item.children.length,
            'is-left': item.side === -1,
            'is-match': matched.has(item),
            'is-current': matches[cursor] === item,
          }"
          :style="style(item)"
          @click="activate(item)"
          @focus="handleFocus(item, $event)"
          @keydown="keydown($event, item, i)"
        >
          {{ item.node.label }}
          <span v-if="item.children.length" class="dou-mind-map__toggle" aria-hidden="true">{{
            collapsed.has(item.node.id) ? '+' : '−'
          }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

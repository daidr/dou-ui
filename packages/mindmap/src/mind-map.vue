<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import {
  DouConfigProvider,
  DouFindReplace,
  DouTooltip,
  ToolbarScroll,
  isComposing,
  useLocale,
} from 'dou-ui'
import { FocusIcon, MinusIcon, PlusIcon, SearchIcon, ZoomInIcon, ZoomOutIcon } from '@dou-ui/icons'
import { indexTree, type Topic } from './layout'
import { maxZoom, minZoom, useViewport } from './viewport'
import type { MindMapProps, MindMapEmits, MindMapExpose, MindMapSlots } from './types'

defineOptions({ name: 'DouMindMap' })
const props = withDefaults(defineProps<MindMapProps>(), { layout: 'both', toolbar: true })
const emit = defineEmits<MindMapEmits>()
const slots = defineSlots<MindMapSlots>()
const showSearch = computed(
  () => props.toolbar === true || (props.toolbar && props.toolbar.search !== false),
)
const showZoom = computed(
  () => props.toolbar === true || (props.toolbar && props.toolbar.zoom !== false),
)
const { locale } = useLocale()
const messages = computed(() => ({
  ...(locale.value.name === 'zh-TW'
    ? {
        controls: '畫布控制',
        search: '搜尋主題',
        previous: '上一個結果',
        next: '下一個結果',
        zoomIn: '放大',
        zoomOut: '縮小',
        zoomLevel: '縮放 {value}%，點擊恢復 100%',
        zoomReset: '恢復 100%',
        fit: '適應視窗',
        expand: '展開',
        collapse: '摺疊',
      }
    : locale.value.name.startsWith('zh')
      ? {
          controls: '画布控制',
          search: '搜索主题',
          previous: '上一个结果',
          next: '下一个结果',
          zoomIn: '放大',
          zoomOut: '缩小',
          zoomLevel: '缩放 {value}%，点击恢复 100%',
          zoomReset: '恢复 100%',
          fit: '适应窗口',
          expand: '展开',
          collapse: '折叠',
        }
      : {
          controls: 'Canvas controls',
          search: 'Search topics',
          previous: 'Previous result',
          next: 'Next result',
          zoomIn: 'Zoom in',
          zoomOut: 'Zoom out',
          zoomLevel: 'Zoom {value}%, click to reset to 100%',
          zoomReset: 'Reset to 100%',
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
const focusRing = ref<string>()
const pendingSearch = ref<string>()
const {
  tools,
  controls,
  viewport,
  scene,
  drawing,
  transform,
  scale,
  fitView,
  isTitleInView,
  reveal,
  zoomTo,
  panToFocus,
  wheel,
  drag,
  start,
  move,
  end,
  pin,
  reset,
} = useViewport(visible, active)
const percent = computed(() => Math.round(scale.value * 100))
let restore: { id: string; focus: boolean; readable: boolean } | undefined
watch(() => props.data.id, reset)
watch(
  () => props.layout,
  () => {
    reset()
    const focused = treeFocus()
    const id = active.value
    const result = matches.value[cursor.value]?.node.id === id && isTitleInView(id)
    if (focused || result) restore = { id, focus: false, readable: result }
  },
)
watch(visible, (items, old) => {
  if (items.some((t) => t.node.id === active.value)) return
  const hadFocus = treeFocus()
  const ids = new Set(items.map((t) => t.node.id))
  let ancestor = old.find((t) => t.node.id === active.value)?.parent
  while (ancestor && !ids.has(ancestor.node.id)) ancestor = ancestor.parent
  active.value = ancestor?.node.id ?? props.data.id
  restore = { id: active.value, focus: !!hadFocus, readable: false }
})
watch(drawing, () => {
  if (!restore) return
  const { id, focus, readable } = restore
  restore = undefined
  if (active.value !== id) return
  reveal(id, readable)
  if (focus) focusActive()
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
function treeFocus() {
  const root = scene.value?.getRootNode() as Document | ShadowRoot | undefined
  const focused = root?.activeElement
  return focused && scene.value?.contains(focused) ? focused : null
}
function focusActive() {
  const button = scene.value?.querySelector<HTMLElement>('[tabindex="0"]')
  button?.focus({ preventScroll: true })
  return !!button && treeFocus() === button
}
// Switching input methods can change :focus-visible without another focus event.
function syncFocusRing(item: Topic, event: Event) {
  focusRing.value = (event.currentTarget as Element).matches(':focus-visible')
    ? item.node.id
    : undefined
}
function handleFocus(item: Topic, event: FocusEvent) {
  pendingSearch.value = undefined
  active.value = item.node.id
  syncFocusRing(item, event)
  if (focusRing.value !== undefined) reveal(active.value, false)
}
function activate(item: Topic, event: MouseEvent) {
  syncFocusRing(item, event)
  pendingSearch.value = undefined
  active.value = item.node.id
  toggle(item)
  emit('node-click', item.node)
}
function keydown(e: KeyboardEvent, item: Topic, i: number) {
  syncFocusRing(item, e)
  if (isComposing(e)) return
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.length === 1) {
    const key = e.key.toLowerCase()
    if (key === 'f' && showSearch.value && !slots.toolbar) {
      if (searchOpen.value) panel.value?.focus()
      else toggleSearch()
    } else {
      if (key === '+' || key === '=') api.zoomIn()
      else if (key === '-') api.zoomOut()
      else if (key === '0') zoomTo(1)
      else return
      panToFocus(item.node.id)
    }
    e.preventDefault()
    return
  }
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
  pendingSearch.value = undefined
  if (target) {
    active.value = target.node.id
    reveal(active.value, false)
    nextTick(focusActive)
  }
}

function expandPath(item: Topic) {
  const keys = new Set(collapsed.value)
  for (let parent = item.parent; parent; parent = parent.parent) keys.delete(parent.node.id)
  if (keys.size !== collapsed.value.size) update(keys)
}
async function focusNode(id: string) {
  const item = topics.value.find((t) => t.node.id === id)
  if (!item) return false
  pendingSearch.value = undefined
  expandPath(item)
  await nextTick()
  if (!reveal(id, true)) return false
  active.value = id
  await nextTick()
  return active.value === id && focusActive()
}
const query = ref('')
const term = computed(() => query.value.trim().toLowerCase())
const matches = computed(() =>
  term.value ? topics.value.filter((t) => t.node.label.toLowerCase().includes(term.value)) : [],
)
const matched = computed(() => new Set(matches.value))
const cursor = ref(0)
// Keep parent renders independent of equivalent, newly indexed match arrays.
const resultCount = computed(() => matches.value.length)
const currentResult = computed(() => (resultCount.value ? cursor.value + 1 : 0))
let resultId: string | undefined
const searchOpen = ref(false)
const panel = ref<InstanceType<typeof DouFindReplace>>()
const panelId = useId()
const panelLocale = computed(() => ({
  ...locale.value,
  findReplace: {
    ...locale.value.findReplace,
    label: messages.value.search,
    find: messages.value.search,
    previous: messages.value.previous,
    next: messages.value.next,
  },
}))
function toggleSearch() {
  searchOpen.value = !searchOpen.value
  nextTick(() => {
    if (searchOpen.value) panel.value?.focus()
    else
      controls.value
        ?.querySelector<HTMLButtonElement>('[aria-expanded]')
        ?.focus({ preventScroll: true })
  })
}

function step(delta: number) {
  const n = matches.value.length
  if (!n) return
  cursor.value = (cursor.value + delta + n) % n
  const item = matches.value[cursor.value]!
  resultId = item.node.id
  pendingSearch.value = resultId
  expandPath(item)
}
function selectFirst() {
  resultId = undefined
  pendingSearch.value = undefined
  cursor.value = 0
  step(0)
}
// A caller can read the result or advance it in the same turn as search().
watch(term, selectFirst, { flush: 'sync' })
watch(matches, (items) => {
  // Reconcile refreshed data with the most recent command, not the old array.
  const index = items.findIndex((t) => t.node.id === resultId)
  if (index >= 0) cursor.value = index
  else if (items.length || resultId !== undefined) selectFirst()
})
// A controlled expansion or a hidden container may become ready several renders later.
watch(
  [pendingSearch, drawing],
  async ([id]) => {
    if (id === undefined || !reveal(id, true)) return
    pendingSearch.value = undefined
    active.value = id
    if (!treeFocus()) return
    await nextTick()
    if (active.value === id && pendingSearch.value === undefined && treeFocus()) focusActive()
  },
  { flush: 'post' },
)
function style(item: Topic) {
  const box = drawing.value?.boxes.get(item.node.id)
  return {
    left: `${box?.x ?? 0}px`,
    top: `${box?.y ?? 0}px`,
    '--branch': `var(--dou-mind-map-${(item.branch % 6) + 1})`,
  }
}
const api: MindMapExpose = {
  get query() {
    return query.value
  },
  get currentResult() {
    return currentResult.value
  },
  get resultCount() {
    return resultCount.value
  },
  get scale() {
    return scale.value
  },
  search(value) {
    query.value = value
  },
  nextResult: () => step(1),
  previousResult: () => step(-1),
  zoomIn: () => zoomTo(scale.value * 1.25),
  zoomOut: () => zoomTo(scale.value * 0.8),
  fitView,
  focusNode,
}
defineExpose<MindMapExpose>(api)
</script>

<template>
  <div class="dou-mind-map">
    <div v-if="toolbar && slots.toolbar" ref="tools" class="dou-mind-map__tools">
      <slot name="toolbar" v-bind="api" />
    </div>
    <template v-else-if="showSearch || showZoom">
      <div
        v-if="showSearch && searchOpen"
        ref="tools"
        class="dou-mind-map__tools dou-mind-map__find dou-canvas-find"
      >
        <DouConfigProvider :locale="panelLocale">
          <DouFindReplace
            :id="panelId"
            ref="panel"
            v-model:search="query"
            :count="resultCount"
            :current="currentResult - 1"
            readonly
            :find-shortcut="false"
            @previous="api.previousResult"
            @next="api.nextResult"
            @close="toggleSearch"
          />
        </DouConfigProvider>
      </div>
      <div ref="controls" class="dou-mind-map__footer">
        <ToolbarScroll class="dou-mind-map__controls" :label="messages.controls">
          <template v-if="showZoom">
            <DouTooltip :content="messages.zoomOut">
              <button
                type="button"
                class="dou-canvas-control"
                :disabled="scale <= minZoom"
                :aria-label="messages.zoomOut"
                @click="api.zoomOut"
              >
                <ZoomOutIcon />
              </button>
            </DouTooltip>
            <DouTooltip :content="messages.zoomReset">
              <button
                type="button"
                class="dou-canvas-control dou-canvas-control__zoom dou-mind-map__percent"
                :aria-label="messages.zoomLevel.replace('{value}', String(percent))"
                @click="zoomTo(1)"
              >
                <span>{{ percent }}%</span>
              </button>
            </DouTooltip>
            <DouTooltip :content="messages.zoomIn">
              <button
                type="button"
                class="dou-canvas-control"
                :disabled="scale >= maxZoom"
                :aria-label="messages.zoomIn"
                @click="api.zoomIn"
              >
                <ZoomInIcon />
              </button>
            </DouTooltip>
            <DouTooltip :content="messages.fit">
              <button
                type="button"
                class="dou-canvas-control"
                :aria-label="messages.fit"
                @click="fitView"
              >
                <FocusIcon />
              </button>
            </DouTooltip>
          </template>
          <span v-if="showZoom && showSearch" class="dou-canvas-toolbar__divider" />
          <DouTooltip v-if="showSearch" :content="messages.search">
            <button
              type="button"
              class="dou-canvas-control"
              :aria-label="messages.search"
              :aria-expanded="searchOpen"
              :aria-controls="searchOpen ? panelId : undefined"
              @click="toggleSearch"
            >
              <SearchIcon />
            </button>
          </DouTooltip>
        </ToolbarScroll>
      </div>
    </template>
    <div
      ref="viewport"
      class="dou-mind-map__viewport"
      :class="{ 'is-dragging': drag }"
      @pointerdown="start"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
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
            v-for="{ child, d, underline } in drawing?.links"
            :key="child.node.id"
            :d="matched.has(child) || focusRing === child.node.id ? d : d + underline"
            :style="{ '--branch': `var(--dou-mind-map-${(child.branch % 6) + 1})` }"
            :class="{ 'is-main': child.depth === 1 }"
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
          @click="activate(item, $event)"
          @focus="handleFocus(item, $event)"
          @blur="focusRing = undefined"
          @keydown="keydown($event, item, i)"
        >
          {{ item.node.label }}
          <span v-if="item.children.length" class="dou-mind-map__toggle" aria-hidden="true">
            <PlusIcon v-if="collapsed.has(item.node.id)" :size="16" :stroke-width="1.75" />
            <MinusIcon v-else :size="16" :stroke-width="1.75" />
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

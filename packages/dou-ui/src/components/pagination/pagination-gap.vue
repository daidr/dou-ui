<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useNamespace } from '../../utils/namespace'
import { useLocale } from '../config-provider/use-config'
import { DouVirtualList } from '../virtual-list'
import type { VirtualListExpose } from '../virtual-list/virtual-list'

// The pages an ellipsis stands for, as a list to jump to. Long gaps (page
// 3 to page 9998) render only the rows in view.

defineOptions({ name: 'DouPaginationGap' })

const props = defineProps<{
  from: number
  to: number
  /** Start the cursor next to the current page: at the end for a gap before it. */
  before: boolean
  row: number
}>()
const emit = defineEmits<{ pick: [page: number] }>()

const VISIBLE = 8
// Keep both native scroll height and the virtual list's offset table bounded.
const WINDOW = 4096
const MARGIN = VISIBLE * 4

const ns = useNamespace('pagination')
const { t } = useLocale()
const id = `dou-pagination-gap-${useId()}`

const length = computed(() => Math.max(0, props.to - props.from + 1))
const slots = computed(() => Array.from({ length: Math.min(WINDOW, length.value) }, (_, i) => i))
const maxOffset = computed(() => length.value - slots.value.length)
const offset = ref(props.before ? maxOffset.value : 0)
const active = ref(props.before ? length.value - 1 : 0)

const listRef = useTemplateRef<VirtualListExpose>('list')
const boxRef = useTemplateRef<HTMLElement>('box')

const clampOffset = (start: number) => Math.max(0, Math.min(maxOffset.value, start))
let lastTop = 0

function moveTo(index: number) {
  active.value = Math.min(Math.max(0, index), length.value - 1)
  const slot = active.value - offset.value
  if (slot < MARGIN || slot >= WINDOW - MARGIN) {
    offset.value = clampOffset(active.value - WINDOW / 2)
  }
  listRef.value?.scrollToIndex(active.value - offset.value, 'nearest')
  lastTop = listRef.value?.el()?.scrollTop ?? 0
}

function onScroll(event: Event) {
  const el = event.currentTarget as HTMLElement
  const end = el.scrollHeight - el.clientHeight
  const top = Math.max(0, Math.min(end, el.scrollTop))
  if (top === lastTop) return
  const first = Math.floor(top / props.row)
  if (maxOffset.value > 0 && end > 0) {
    if (top === 0 || top === end || Math.abs(top - lastTop) > end / 4) {
      // A scrollbar jump can seek across the entire range, including its ends.
      if (first < MARGIN) offset.value = 0
      else if (first >= WINDOW - MARGIN) offset.value = maxOffset.value
      else offset.value = Math.round((top / end) * maxOffset.value)
    } else if (first < MARGIN || first >= WINDOW - MARGIN) {
      // For ordinary scrolling, slide the window without skipping a single
      // page. Compensate by whole rows so a partially visible row stays put.
      const next = clampOffset(offset.value + first - WINDOW / 2)
      const shift = next - offset.value
      offset.value = next
      if (shift) listRef.value?.scrollTo(top - shift * props.row)
    }
  }
  lastTop = Math.max(0, Math.min(end, el.scrollTop))
  // Keep the listbox's active descendant among the fully visible options.
  const start = offset.value + Math.ceil(lastTop / props.row)
  const last = offset.value + Math.floor((lastTop + el.clientHeight) / props.row) - 1
  active.value = Math.max(start, Math.min(active.value, last))
}

watch(
  () => props.row,
  () => moveTo(active.value),
  { flush: 'post' },
)

function onKeydown(event: KeyboardEvent) {
  const page = Math.max(1, VISIBLE - 1)
  const moves: Record<string, number> = {
    ArrowDown: active.value + 1,
    ArrowUp: active.value - 1,
    PageDown: active.value + page,
    PageUp: active.value - page,
    Home: 0,
    End: length.value - 1,
  }
  if (event.key in moves) {
    event.preventDefault()
    moveTo(moves[event.key]!)
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('pick', props.from + active.value)
  }
}

onMounted(async () => {
  await nextTick()
  moveTo(active.value)
  boxRef.value?.focus({ preventScroll: true })
})

defineExpose({ focus: () => boxRef.value?.focus({ preventScroll: true }) })
</script>

<template>
  <div
    :id="id"
    ref="box"
    role="listbox"
    tabindex="0"
    :class="ns.e('gap-list')"
    :style="{ '--dou-pagination-gap-row': `${row}px` }"
    :aria-label="t('pagination.gap', { from, to })"
    :aria-activedescendant="`${id}-${from + active}`"
    @keydown="onKeydown"
  >
    <DouVirtualList
      ref="list"
      :tabindex="undefined"
      :items="slots"
      :item-size="row"
      :height="Math.min(length, VISIBLE) * row"
      @scroll="onScroll"
    >
      <template #default="{ index }">
        <div
          :id="`${id}-${from + offset + index}`"
          role="option"
          :aria-posinset="offset + index + 1"
          :aria-setsize="length"
          :aria-selected="offset + index === active"
          :class="[ns.e('gap-option'), ns.is('active', offset + index === active)]"
          @mousemove="active = offset + index"
          @click="emit('pick', from + offset + index)"
        >
          {{ t('pagination.page', { page: from + offset + index }) }}
        </div>
      </template>
    </DouVirtualList>
  </div>
</template>

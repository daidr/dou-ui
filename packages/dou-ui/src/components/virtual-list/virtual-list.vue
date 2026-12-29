<script setup lang="ts" generic="T">
import type { HTMLAttributes } from 'vue'
import type { ForwardedAttributes } from '../../utils/install'
import {
  computed,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { useMeasuredSizes } from '../../composables/use-measured-sizes'
import { useTouchScroll } from '../../composables/use-touch-scroll'
import { scrollPositionOf } from '../../utils/scroll'
import { useNamespace } from '../../utils/namespace'
import { createOffsets, virtualItemKey } from './virtual-list'
import type {
  VirtualListAlign,
  VirtualListEmits,
  VirtualListExpose,
  VirtualListKey,
  VirtualListProps,
  VirtualListSlots,
} from './virtual-list'

defineOptions({ name: 'DouVirtualList' })

const props = withDefaults(
  defineProps<
    VirtualListProps<T> &
      /* @vue-ignore */ ForwardedAttributes<
        HTMLAttributes,
        VirtualListProps<T>,
        keyof VirtualListEmits & string
      >
  >(),
  {
    itemSize: undefined,
    estimateSize: 40,
    overscan: 4,
    endThreshold: 40,
  },
)
const emit = defineEmits<{ scroll: [event: Event]; endReached: [] }>()
defineSlots<VirtualListSlots<T>>()

// The list itself takes focus (tabindex 0) so the keyboard can scroll it.
// A parent that manages focus on its own passes `:tabindex="undefined"`.
const ns = useNamespace('virtual-list')
const elRef = useTemplateRef<HTMLElement>('el')

const sizeBy = (size: number | ((item: T, index: number) => number), index: number) =>
  typeof size === 'function' ? size(props.items[index]!, index) : size

const touch = useTouchScroll()
const pendingOffset = computed(() => touch.pendingShift(elRef.value))

function logicalTopOf(el: HTMLElement) {
  return Math.max(0, scrollPositionOf(el).top + touch.pendingShift(el))
}

// Without `itemSize`, heights come from the rendered items.
const measured = computed(() => props.itemSize === undefined)
const measuredSizes = useMeasuredSizes({
  count: () => props.items.length,
  keyOf: (index) => keyOf(props.items[index]!, index),
  estimate: (index) => sizeBy(props.estimateSize, index),
  container: () => elRef.value,
  // ChatList carries the message gap as padding on each item.
  observeBox: 'border-box',
  onMeasure: restoreAfterMeasure,
})
const fixedOffsets = computed(() =>
  createOffsets(props.items.length, (index) => sizeBy(props.itemSize!, index)),
)
const offsets = computed(() => (measured.value ? measuredSizes.offsets.value : fixedOffsets.value))
const sizeOf = (index: number) =>
  measured.value ? undefined : `${sizeBy(props.itemSize!, index)}px`
onUpdated(measuredSizes.prune)

const scrollTop = ref(0)
// The measured viewport, or the `height` prop until it can be measured.
const viewportSize = ref(0)
const viewport = computed(
  () => viewportSize.value || (typeof props.height === 'number' ? props.height : 0),
)

const range = computed(() => {
  const count = props.items.length
  if (!count) return { from: 0, to: 0 }
  const { find, total } = offsets.value
  const first = total ? find(scrollTop.value) : 0
  const last = total ? find(scrollTop.value + Math.max(viewport.value, 1) - 1) : 0
  return {
    from: Math.max(0, first - props.overscan),
    to: Math.min(count, last + 1 + props.overscan),
  }
})

const keyOf = (item: T, index: number) => virtualItemKey(props.itemKey, item, index)

function entryAt(index: number) {
  const item = props.items[index]!
  return { item, index, key: keyOf(item, index) }
}

// Snapshot the window once on collapse. The moving head/tail probes below
// must not become part of it when the item count changes.
let emptyWindow: number[] = []
const visible = computed(() => {
  const { from, to } = range.value
  const { total, start, find } = offsets.value
  if (measured.value && !total) {
    // Keep the actual mounted window, not the full history of zero heights.
    // Either end may also recover on its own after disappearing earlier.
    const indices = new Set(emptyWindow)
    for (let i = 0; i < to; i++) {
      indices.add(i)
      const tail = props.items.length - 1 - i
      if (measuredSizes.wasTracked(keyOf(props.items[tail]!, tail))) indices.add(tail)
    }
    const ordered = [...indices]
    ordered.sort((a, b) => a - b)
    return ordered.map(entryAt)
  }
  const indices: number[] = []
  const probes: number[] = []
  let capacity = 0
  for (let index = from; index < to;) {
    if (!measured.value || start(index + 1) !== start(index)) {
      indices.push(index++)
      continue
    }
    // Keep short gaps observable. A large gap can span thousands of cached
    // zeros: reserve space for every occupied row and probe the gap in order.
    if (!capacity) {
      const estimate = sizeBy(props.estimateSize, from)
      const rows = estimate > 0 ? Math.ceil(viewport.value / estimate) : 1
      capacity = Math.max(1, rows + 2 * props.overscan, measuredSizes.mountedIndices().length)
    }
    const end = start(index) === total ? to : Math.max(index + 1, Math.min(to, find(start(index))))
    while (index < end && probes.length < capacity) probes.push(index++)
    index = end
  }
  if (probes.length) {
    const limit = Math.max(1, capacity - indices.length)
    for (const probe of probes.slice(0, limit)) indices.push(probe)
    indices.sort((a, b) => a - b)
  }
  return indices.map(entryAt)
})
const spacerBefore = computed(() => offsets.value.start(range.value.from))
const spacerAfter = computed(() =>
  Math.max(0, offsets.value.total - offsets.value.start(range.value.to)),
)

const style = computed(() =>
  props.height === undefined
    ? undefined
    : { height: typeof props.height === 'number' ? `${props.height}px` : props.height },
)

let reachedEnd = false
function onScroll(event: Event) {
  const el = event.currentTarget as HTMLElement
  const pending = touch.pendingShift(el)
  // iOS reports positions past either end while the content bounces back
  const top = logicalTopOf(el)
  scrollTop.value = top
  // An echo of our own scroll must not discard the exact subpixel anchor.
  if (anchor?.top !== top) {
    const previous = anchor
    remember(el, top)
    // On the way up, the leading item may still be an estimate. Hold the
    // previously visible row until that estimate is replaced by a real size.
    if (
      previous &&
      anchor &&
      top < previous.top &&
      previous.index > anchor.index &&
      previous.index < props.items.length &&
      previous.start + previous.origin < top + viewport.value &&
      anchor.start + anchor.origin < top &&
      !measuredSizes.isMeasuredOnPage(anchor.key)
    ) {
      remember(el, top, top, { index: previous.index, reason: 'estimate' })
    }
  }
  emit('scroll', event)
  const atEnd = top + el.clientHeight >= el.scrollHeight + pending - props.endThreshold
  if (atEnd && !reachedEnd && props.items.length) emit('endReached')
  reachedEnd = atEnd
}
// New items push the end away again.
watch(
  () => props.items.length,
  (length) => {
    reachedEnd = false
    emptyWindow = emptyWindow.filter((index) => index < length)
    if (!length) {
      touch.clearShift(elRef.value)
      anchor = undefined
    } else if (!anchor && elRef.value) {
      remember(elRef.value)
    }
  },
)

// With measured items, items added or removed above the view keep the
// first visible item where it was, e.g. earlier messages loaded on top,
// also when the view is at the very top.
interface AnchorHold {
  index: number
  reason: 'estimate' | 'pagination'
}

interface ScrollAnchor {
  key: VirtualListKey
  index: number
  start: number
  offset: number
  top: number
  origin: number
  padding: number
  reason?: AnchorHold['reason']
}
let anchor: ScrollAnchor | undefined

function itemOrigin(el: HTMLElement) {
  const spacer = el.firstElementChild
  if (!spacer) return 0
  // ChatList adjusts the first gap with a margin. Undo any temporary iOS
  // margin shift here because logicalTopOf already includes that shift.
  return (Number.parseFloat(getComputedStyle(spacer).marginTop) || 0) + touch.pendingShift(el)
}

// ChatList offsets a change in the gap (item padding) with the opposite
// change in the spacer margin. A top inset change only moves the spacer.
function itemPadding(el: HTMLElement) {
  const row = el.firstElementChild?.querySelector('[data-index]')
  return row ? Number.parseFloat(getComputedStyle(row).paddingTop) || 0 : 0
}

function remember(el: HTMLElement, top = logicalTopOf(el), target = top, hold?: AnchorHold) {
  if (!measured.value || !offsets.value.total) return (anchor = undefined)
  const origin = itemOrigin(el)
  const index = hold?.index ?? offsets.value.find(target - origin)
  const start = offsets.value.start(index)
  anchor = {
    key: keyOf(props.items[index]!, index),
    index,
    top,
    origin,
    padding: itemPadding(el),
    reason: hold?.reason,
    start,
    offset: start - target,
  }
}

function restoreTarget(el: HTMLElement, top: number, target: number, hold?: AnchorHold) {
  touch.shiftScroll(el, target - top)
  const actual = logicalTopOf(el)
  scrollTop.value = actual
  // Keep fractions skipped by shiftScroll or rounded by the browser, but
  // don't carry a clamped scroll target past the end of the list.
  if (Math.abs(actual - target) >= 1) return remember(el, actual)
  remember(el, actual, target, hold)
}

function restoreAfterMeasure(el: HTMLElement, previous: ReturnType<typeof createOffsets>) {
  if (!measured.value || !props.items.length) return
  const top = logicalTopOf(el)
  // When every row is empty all starts coincide. There is no visible row
  // to preserve, and find(0) would otherwise select the last one.
  if (!previous.total || !offsets.value.total) {
    if (previous.total) emptyWindow = measuredSizes.mountedIndices()
    else if (offsets.value.total) emptyWindow = []
    scrollTop.value = top
    remember(el, top)
    return
  }
  const origin = itemOrigin(el)
  const marginOnly = anchor && anchor.origin !== origin && anchor.padding === itemPadding(el)
  const previousOrigin = !anchor || marginOnly ? origin : anchor.origin
  // The tail of a prepended row can occupy the top gap. Keep the original
  // message through delayed resizes while it still sits in the current gap.
  const inTopGap =
    anchor?.reason === 'pagination' && anchor.offset <= 0 && anchor.offset + origin > 0
  // Validate against the old layout, including the old margin when a gap
  // changes. A changed estimate can move a row without changing its key.
  const held =
    anchor?.top === top &&
    (!marginOnly || inTopGap || previous.find(top - origin) === anchor.index) &&
    anchor.index < props.items.length &&
    anchor.start === previous.start(anchor.index) &&
    keyOf(props.items[anchor.index]!, anchor.index) === anchor.key
      ? anchor
      : undefined
  const index = held?.index ?? previous.find(top - previousOrigin)
  const offset = held?.offset ?? previous.start(index) - top
  const target = offsets.value.start(index) - offset
  // A later inset increase can put the prepended row back into the gap.
  // Retain pagination while the original message is still the reading anchor.
  let hold: AnchorHold | undefined
  if (
    held?.reason === 'pagination' &&
    (inTopGap || offsets.value.find(target - origin) === index)
  ) {
    hold = { index, reason: 'pagination' }
  } else if (held?.reason === 'estimate') {
    // Another row can report a size before the newly mounted leading row.
    const leading = previous.find(top - previousOrigin)
    if (leading < index && !measuredSizes.isMeasuredOnPage(keyOf(props.items[leading]!, leading))) {
      hold = { index, reason: 'estimate' }
    }
  }
  restoreTarget(el, top, target, hold)
}

function syncScroll(el: HTMLElement) {
  scrollTop.value = logicalTopOf(el)
  // Absorbing the temporary iOS margin changes the native scrollTop, but
  // the logical location and its exact pagination anchor can be unchanged.
  if (anchor?.top !== scrollTop.value) remember(el, scrollTop.value)
}
watch(
  pendingOffset,
  (next, prev) => {
    if (prev > 0 && next === 0 && elRef.value?.isConnected) syncScroll(elRef.value)
  },
  { flush: 'sync' },
)
function targetOf(items: T[]) {
  const held = anchor
  if (!held) return undefined
  const index = items.findIndex((item, at) => keyOf(item, at) === held.key)
  if (index < 0) return undefined
  // An append can arrive between scrolling up and measuring the leading
  // row. Preserve that temporary hold without turning it into pagination.
  const reason: AnchorHold['reason'] | undefined = index > held.index ? 'pagination' : held.reason
  return {
    top: Math.max(0, offsets.value.start(index) - held.offset),
    hold: reason && { index, reason },
  }
}
// Keep the rendered window on the anchored item before DOM updates so visible
// items stay mounted and newly prepended items do not briefly render at top.
watch(
  () => props.items,
  (items) => {
    const target = targetOf(items)
    if (target !== undefined) scrollTop.value = target.top
  },
)
watch(
  () => props.items,
  (items) => {
    const el = elRef.value
    if (!el) return
    const target = targetOf(items)
    if (target === undefined) {
      remember(el)
      return
    }
    restoreTarget(el, logicalTopOf(el), target.top, target.hold)
  },
  { flush: 'post' },
)

const observer = shallowRef<ResizeObserver>()
onMounted(() => {
  const el = elRef.value
  if (!el) return
  viewportSize.value = el.clientHeight
  remember(el)
  if (typeof ResizeObserver === 'undefined') return
  observer.value = new ResizeObserver(() => {
    if (el.clientHeight || el.getClientRects().length) viewportSize.value = el.clientHeight
  })
  observer.value.observe(el)
})
onBeforeUnmount(() => {
  observer.value?.disconnect()
  touch.clearShift(elRef.value)
})

function scrollTo(offset: number) {
  const el = elRef.value
  if (!el) return
  touch.absorbShift(el)
  el.scrollTop = offset
  // Rendering follows right away, without waiting for the scroll event.
  scrollTop.value = el.scrollTop
  remember(el)
}

function scrollToIndex(index: number, align: VirtualListAlign = 'nearest', settle = 2) {
  if (index < 0 || index >= props.items.length) return
  if (elRef.value) touch.absorbShift(elRef.value)
  // Measured items land where estimated at first; once the items around
  // the target are rendered and measured, aim again.
  if (measured.value && settle > 0 && typeof requestAnimationFrame !== 'undefined') {
    requestAnimationFrame(() => scrollToIndex(index, align, settle - 1))
  }
  const { start } = offsets.value
  const top = start(index)
  const bottom = start(index + 1)
  const endPadding = elRef.value
    ? Number.parseFloat(getComputedStyle(elRef.value).scrollPaddingBlockEnd) || 0
    : 0
  const height = Math.max(0, viewport.value - endPadding)
  const current = scrollTop.value
  let target = current
  if (align === 'start') target = top
  else if (align === 'end') target = bottom - height
  else if (align === 'center') target = top - (height - (bottom - top)) / 2
  else if (top < current) target = top
  else if (bottom > current + height) target = bottom - height
  if (target !== current) scrollTo(Math.max(0, target))
}

defineExpose<VirtualListExpose>({
  scrollToIndex: (index, align) => scrollToIndex(index, align),
  scrollTo,
  el: () => elRef.value,
})
</script>

<template>
  <div ref="el" tabindex="0" :class="ns.b()" :style="style" @scroll.passive="onScroll">
    <div v-if="items.length" :class="ns.e('spacer')">
      <div
        v-if="spacerBefore > 0"
        :class="ns.e('pad')"
        aria-hidden="true"
        :style="{ height: `${spacerBefore}px` }"
      />
      <div
        v-for="entry in visible"
        :key="entry.key"
        :ref="
          measured ? (el) => measuredSizes.track(el as Element, entry.key, entry.index) : undefined
        "
        :class="ns.e('item')"
        :data-index="entry.index"
        :style="measured ? undefined : { height: sizeOf(entry.index) }"
      >
        <slot :item="entry.item" :index="entry.index" />
      </div>
      <div
        v-if="spacerAfter > 0"
        :class="ns.e('pad')"
        aria-hidden="true"
        :style="{ height: `${spacerAfter}px` }"
      />
    </div>
    <slot v-else name="empty" />
  </div>
</template>

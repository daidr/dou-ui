<script setup lang="ts" generic="T">
import type { HTMLAttributes } from 'vue'
import type { ForwardedAttributes } from '../../utils/install'
import { ArrowDownIcon } from '@dou-ui/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { DouVirtualList } from '../virtual-list'
import type { VirtualListAlign, VirtualListExpose, VirtualListKey } from '../virtual-list'
import { virtualItemKey } from '../virtual-list/virtual-list'
import { useReducedMotion } from '../../composables/use-motion'
import { scrollShiftTotalOf, useTouchScroll } from '../../composables/use-touch-scroll'
import { scrollPositionOf } from '../../utils/scroll'
import { useNamespace } from '../../utils/namespace'
import { devWarn } from '../../utils/status-check'
import { useLocale } from '../config-provider/use-config'
import type {
  ChatListEmits,
  ChatListExpose,
  ChatListProps,
  ChatListSlots,
  ChatListTarget,
} from './chat-list'
import { elementOf, isTarget } from './chat-list'

defineOptions({ name: 'DouChatList' })

const props = withDefaults(
  defineProps<
    ChatListProps<T> &
      /* @vue-ignore */ ForwardedAttributes<
        HTMLAttributes,
        ChatListProps<T>,
        keyof ChatListEmits & string
      >
  >(),
  {
    autoScroll: true,
    threshold: 24,
    topThreshold: 320,
    showScrollButton: true,
    bottomInset: undefined,
    bottomFade: false,
    items: undefined,
    itemKey: undefined,
    estimateSize: 120,
  },
)
const emit = defineEmits<ChatListEmits>()
defineSlots<ChatListSlots<T>>()

const ns = useNamespace('chat-list')
const reducedMotion = useReducedMotion()
const { t } = useLocale()

const rootStyle = computed(() => {
  if (props.bottomInset === undefined) return undefined
  return {
    '--dou-chat-list-bottom-inset':
      typeof props.bottomInset === 'number' ? `${props.bottomInset}px` : props.bottomInset,
  }
})

const plainViewport = useTemplateRef<HTMLElement>('viewport')
const plainContent = useTemplateRef<HTMLElement>('content')
const listRef = useTemplateRef<VirtualListExpose>('list')
// With `items`, the virtual list scrolls and its spacer holds the content.
const viewportRef = {
  get value() {
    return props.items ? (listRef.value?.el() ?? null) : plainViewport.value
  },
}
const contentRef = {
  get value() {
    return props.items
      ? (viewportRef.value?.firstElementChild as HTMLElement | null | undefined)
      : plainContent.value
  },
}

const atBottom = ref(true)
watch(atBottom, (value) => emit('atBottomChange', value))

const TOUCH_SLOP = 2
const touchEndListen = { capture: true, passive: true } as const

// Following is a decision of the reader: scrolling up turns it off,
// reaching the bottom turns it on again. Growing content alone never
// changes it.
let following = true
let lastTop = 0
let lastDist = 0
let lastMaxTop = 0
let lastPhysicalMaxTop = 0
let lastShifted = 0
let lastObservedScrollHeight = 0
let lastObservedClientHeight = 0
let lastObservedContentHeight: number | undefined
let atTop = false
let topFirstKey: VirtualListKey | undefined
let touchingViewport = false
let listeningDocumentTouch = false
let touchId: number | undefined
let touchAnchorX = 0
let touchAnchorY = 0
let touchDirection: 'up' | 'down' | null = null
let pendingFollow = false
// Set when lifting the finger while stretched past the bottom (iOS rubber-band
// overscroll). Holds the pre-bounce bottom baseline until the touch scroll
// settles so multi-frame spring-back and concurrent content growth cannot look
// like scrolling up or drop a deferred follow().
let bottomBounceOrigin: number | undefined
const touch = useTouchScroll()

function physicalMaxTopOf(el: HTMLElement) {
  return Math.max(0, el.scrollHeight - el.clientHeight)
}

function logicalMaxTopOf(el: HTMLElement) {
  return Math.max(0, el.scrollHeight + touch.pendingShift(el) - el.clientHeight)
}

function logicalTopOf(el: HTMLElement) {
  const maxTop = logicalMaxTopOf(el)
  return Math.min(maxTop, Math.max(0, scrollPositionOf(el).top + touch.pendingShift(el)))
}

function distanceToBottom(el: HTMLElement) {
  return Math.max(0, logicalMaxTopOf(el) - logicalTopOf(el))
}

// Use a 1px margin so sub-pixel scrollTop values on high-DPI displays
// (where scrollHeight/clientHeight are rounded integers) do not look like
// iOS rubber-band overscroll past the bottom.
function isBouncingBottom(el: HTMLElement) {
  return el.scrollTop > physicalMaxTopOf(el) + 1
}

function clearBottomBounce() {
  bottomBounceOrigin = undefined
}

function firstItemKeyOf() {
  return props.items?.length ? virtualItemKey(props.itemKey, props.items[0]!, 0) : undefined
}

function topThresholdOf() {
  return Math.max(0, props.topThreshold)
}

function isNearTop(el: HTMLElement) {
  return logicalMaxTopOf(el) > 0 && logicalTopOf(el) <= topThresholdOf()
}

function syncPosition(el: HTMLElement) {
  const physicalMaxTop = physicalMaxTopOf(el)
  const maxTop = logicalMaxTopOf(el)
  const top = logicalTopOf(el)
  lastTop = top
  lastDist = Math.max(0, maxTop - top)
  lastMaxTop = maxTop
  lastPhysicalMaxTop = physicalMaxTop
  lastShifted = scrollShiftTotalOf(el)
  if (!isNearTop(el)) {
    atTop = false
    setTopAnchor(el, undefined)
  }
}

function onScroll() {
  const el = viewportRef.value
  if (!el) return
  const physicalMaxTop = physicalMaxTopOf(el)
  const maxTop = logicalMaxTopOf(el)
  const top = logicalTopOf(el)
  const dist = Math.max(0, maxTop - top)
  const near = dist <= props.threshold
  const maxTopDelta = maxTop - lastMaxTop
  const shifted = scrollShiftTotalOf(el)
  const shiftDelta = shifted - lastShifted
  const userDelta = top - lastTop - shiftDelta
  const distBeforeUser = Math.max(0, maxTop - (lastTop + shiftDelta))

  let inBottomBounce = false
  if (bottomBounceOrigin !== undefined) {
    if (
      touch.active.value &&
      following &&
      el.scrollTop >= Math.min(bottomBounceOrigin, physicalMaxTop) - 1
    ) {
      inBottomBounce = true
    } else {
      clearBottomBounce()
    }
  }

  const movedUp =
    !inBottomBounce &&
    (shiftDelta !== 0 ? userDelta < -1 : userDelta < 0) &&
    (maxTopDelta >= 0 ? dist > distBeforeUser : dist > distBeforeUser + 1)
  const movedDown =
    (shiftDelta !== 0 ? userDelta > 1 : userDelta > 0) &&
    (shiftDelta !== 0
      ? dist < distBeforeUser - 1
      : maxTopDelta <= 0
        ? dist < lastDist
        : dist < lastDist - 1 || (dist <= 0.5 && lastDist > 1))

  if (movedUp) {
    following = false
    pendingFollow = false
    clearBottomBounce()
  } else if (near && movedDown && touchDirection !== 'up') {
    following = true
  }

  const keepBounceBaseline =
    inBottomBounce ||
    (following && isBouncingBottom(el) && lastDist <= 1 && physicalMaxTop > lastPhysicalMaxTop)
  if (!keepBounceBaseline) {
    lastTop = top
    lastDist = dist
    lastMaxTop = maxTop
    lastPhysicalMaxTop = physicalMaxTop
    lastShifted = shifted
  }
  if (
    bottomBounceOrigin === undefined &&
    !touchingViewport &&
    touch.active.value &&
    following &&
    isBouncingBottom(el)
  ) {
    bottomBounceOrigin = Math.min(lastPhysicalMaxTop, physicalMaxTop)
    touch.whenSettled(finishBottomBounce)
  }
  atBottom.value = near
  if (!isNearTop(el)) {
    atTop = false
    setTopAnchor(el, undefined)
  } else if (!atTop && (movedUp || touchDirection === 'up')) {
    reachTop()
  }
}

// Preload earlier messages as soon as upward scrolling enters `topThreshold`,
// without waiting to hit 0px and settle. Earlier messages keep what is in
// view in place (via `DouVirtualList` with `items`, or `topAnchor` in plain mode).
function reachTop() {
  const el = viewportRef.value
  if (!el || atTop || !isNearTop(el)) return
  atTop = true
  topFirstKey = firstItemKeyOf()
  // the virtual list keeps its own first item in place
  if (!props.items) setTopAnchor(el, anchorOf())
  emit('topReached')
}

/** The first message, and how far it is from the top of the messages. */
let topAnchor: { node: Element; y: number } | undefined
/** Kept by hand while it lasts, so the browser's own anchoring can't add to it. */
function setTopAnchor(el: HTMLElement, anchor: typeof topAnchor) {
  topAnchor = anchor
  el.style.overflowAnchor = anchor ? 'none' : ''
}

const offsetOf = (node: Element, content: Element) =>
  node.getBoundingClientRect().top - content.getBoundingClientRect().top

function anchorOf() {
  const content = contentRef.value
  const node = content?.firstElementChild
  return content && node ? { node, y: offsetOf(node, content) } : undefined
}

function keepTopAnchor() {
  const content = contentRef.value
  if (!content || !topAnchor?.node.isConnected) return
  const y = offsetOf(topAnchor.node, content)
  const shift = y - topAnchor.y
  if (Math.abs(shift) < 1) return
  topAnchor.y = y
  const el = viewportRef.value
  if (el) touch.shiftScroll(el, shift, content)
  if (atTop && content.firstElementChild !== topAnchor.node) atTop = false
}

function findTouch(touches: TouchList | undefined, id: number | undefined): Touch | undefined {
  if (!touches || !touches.length) return undefined
  if (id !== undefined) {
    for (let i = 0; i < touches.length; i++) {
      if (touches[i]!.identifier === id) return touches[i]
    }
  }
  return touches[0]
}

function addDocumentTouchListeners() {
  if (listeningDocumentTouch || typeof document === 'undefined') return
  listeningDocumentTouch = true
  document.addEventListener('touchend', onTouchEnd, touchEndListen)
  document.addEventListener('touchcancel', onTouchEnd, touchEndListen)
}

function removeDocumentTouchListeners() {
  if (!listeningDocumentTouch || typeof document === 'undefined') return
  listeningDocumentTouch = false
  document.removeEventListener('touchend', onTouchEnd, touchEndListen)
  document.removeEventListener('touchcancel', onTouchEnd, touchEndListen)
}

function resetTouchTracking() {
  touchingViewport = false
  touchId = undefined
  touchDirection = null
  removeDocumentTouchListeners()
}

function onTouchStart(event: TouchEvent) {
  const point = event.touches?.[0]
  if (!point) return
  clearBottomBounce()
  if (!touchingViewport || event.touches.length === 1) {
    touchingViewport = true
    touchId = point.identifier
    touchAnchorX = point.clientX ?? 0
    touchAnchorY = point.clientY ?? 0
    touchDirection = null
    addDocumentTouchListeners()
  }
}

function onTouchMove(event: TouchEvent) {
  const point = findTouch(event.touches, touchId)
  if (!point) return
  const x = point.clientX ?? 0
  const y = point.clientY ?? 0
  if (!touchingViewport) {
    clearBottomBounce()
    touchingViewport = true
    touchId = point.identifier
    touchAnchorX = x
    touchAnchorY = y
    touchDirection = null
    addDocumentTouchListeners()
    return
  }

  // While stretched past the bottom (iOS rubber-band overscroll), keep the
  // anchor synced so relaxing the pull does not look like scrolling up.
  const el = viewportRef.value
  if (el && isBouncingBottom(el)) {
    touchAnchorX = x
    touchAnchorY = y
    return
  }

  const dx = x - touchAnchorX
  const dy = y - touchAnchorY
  if (Math.abs(dy) < TOUCH_SLOP && Math.abs(dx) < TOUCH_SLOP) return
  if (Math.abs(dy) <= Math.abs(dx)) return

  touchAnchorX = x
  touchAnchorY = y

  // Finger moving down (clientY increasing) scrolls content up toward older messages.
  if (dy >= TOUCH_SLOP) {
    touchDirection = 'up'
    following = false
    pendingFollow = false
    clearBottomBounce()
    if (el && !atTop && isNearTop(el)) reachTop()
    return
  }

  // Finger moving up (clientY decreasing) scrolls content down toward the bottom.
  touchDirection = 'down'
  if (el && distanceToBottom(el) <= 1) following = true
}

function flushPendingFollow() {
  if (!pendingFollow || touchingViewport || !following) {
    pendingFollow = false
    return
  }
  pendingFollow = false
  follow()
}

function finishBottomBounce() {
  const hadBounce = bottomBounceOrigin !== undefined
  clearBottomBounce()
  if (pendingFollow) {
    flushPendingFollow()
  } else if (hadBounce && !touchingViewport && viewportRef.value) {
    syncPosition(viewportRef.value)
  }
}

function onTouchEnd(event: TouchEvent) {
  if (!touchingViewport) return
  if (event.touches && event.touches.length > 0) {
    const remaining = findTouch(event.touches, touchId)
    if (remaining && remaining.identifier !== touchId) {
      touchId = remaining.identifier
      touchAnchorX = remaining.clientX ?? 0
      touchAnchorY = remaining.clientY ?? 0
    }
    return
  }
  const el = viewportRef.value
  const bouncing = !!el && following && isBouncingBottom(el)
  resetTouchTracking()
  if (bouncing) {
    bottomBounceOrigin = Math.min(lastPhysicalMaxTop, physicalMaxTopOf(el))
    touch.whenSettled(finishBottomBounce)
  } else if (pendingFollow && following) {
    flushPendingFollow()
  }
}

function onWheel(event: WheelEvent) {
  // a wheel turn upwards stops following at once, even mid smooth-scroll
  if (event.deltaY < 0) {
    following = false
    pendingFollow = false
    clearBottomBounce()
    const el = viewportRef.value
    if (el && !atTop && isNearTop(el)) reachTop()
  } else if (event.deltaY > 0) {
    const el = viewportRef.value
    if (el && distanceToBottom(el) <= 1) following = true
  }
}

function scrollToBottom(behavior: ScrollBehavior = reducedMotion.value ? 'auto' : 'smooth') {
  const el = viewportRef.value
  if (!el) return
  resetTouchTracking()
  clearBottomBounce()
  pendingFollow = false
  touch.absorbShift(el)
  following = true
  if (props.items && listRef.value?.scrollTo && behavior !== 'smooth') {
    listRef.value.scrollTo(el.scrollHeight)
  } else {
    el.scrollTo?.({ top: el.scrollHeight, behavior })
    if (!el.scrollTo) el.scrollTop = el.scrollHeight
  }
  syncPosition(el)
}

function contentHeightOf(entries: ResizeObserverEntry[], content: HTMLElement | null | undefined) {
  if (!content) return undefined
  for (const entry of entries) {
    if (entry.target !== content) continue
    const block = entry.borderBoxSize?.[0]?.blockSize
    if (typeof block === 'number' && block > 0) return block
    const rect = content.getBoundingClientRect().height
    if (rect > 0) return rect
  }
  return undefined
}

function follow() {
  const el = viewportRef.value
  if (el && !props.items) keepTopAnchor()
  if (!el || !props.autoScroll || !following) {
    if (el) {
      syncPosition(el)
      atBottom.value = distanceToBottom(el) <= props.threshold
    }
    return
  }
  const settlingBounce =
    touch.active.value && (bottomBounceOrigin !== undefined || isBouncingBottom(el))
  if (touchingViewport || settlingBounce) {
    pendingFollow = true
    if (!settlingBounce && !isBouncingBottom(el)) syncPosition(el)
    atBottom.value = distanceToBottom(el) <= props.threshold
    if (!touchingViewport) {
      if (bottomBounceOrigin === undefined && isBouncingBottom(el)) {
        bottomBounceOrigin = Math.min(lastPhysicalMaxTop, physicalMaxTopOf(el))
      }
      touch.whenSettled(finishBottomBounce)
    }
    return
  }
  pendingFollow = false
  clearBottomBounce()
  touch.absorbShift(el)
  if (props.items && listRef.value?.scrollTo) {
    listRef.value.scrollTo(el.scrollHeight)
  } else {
    el.scrollTop = el.scrollHeight
  }
  syncPosition(el)
  lastObservedScrollHeight = el.scrollHeight
  lastObservedClientHeight = el.clientHeight
  atBottom.value = true
}

function onResize(entries: ResizeObserverEntry[] = []) {
  const el = viewportRef.value
  if (!el) return

  const content = contentRef.value
  const contentHeight = contentHeightOf(entries, content)
  const viewportResized = entries.some((entry) => entry.target === el)
  const scrollHeightChanged = el.scrollHeight !== lastObservedScrollHeight
  const clientHeightChanged = el.clientHeight !== lastObservedClientHeight
  const contentChanged =
    contentHeight === undefined ||
    lastObservedContentHeight === undefined ||
    Math.abs(contentHeight - lastObservedContentHeight) >= 0.5

  // Ignore sub-pixel spacer fluctuations when a virtual list switches its
  // rendered window without changing the scrollable extent or viewport size.
  if (
    props.items &&
    !viewportResized &&
    !scrollHeightChanged &&
    !clientHeightChanged &&
    !contentChanged
  ) {
    atBottom.value = distanceToBottom(el) <= props.threshold
    return
  }

  if (contentHeight !== undefined) lastObservedContentHeight = contentHeight
  lastObservedScrollHeight = el.scrollHeight
  lastObservedClientHeight = el.clientHeight
  follow()
}

let observer: ResizeObserver | undefined
onMounted(() => {
  follow()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(onResize)
  observeContent()
  if (viewportRef.value) observer.observe(viewportRef.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  resetTouchTracking()
  clearBottomBounce()
  touch.clearShift(plainViewport.value)
})

// A virtual list draws its content only once it has items.
let observed: HTMLElement | null | undefined
function observeContent() {
  const content = contentRef.value
  if (!observer || content === observed) return
  if (observed) observer.unobserve(observed)
  observed = content
  lastObservedContentHeight = undefined
  if (content) observer.observe(content)
}
watch(() => props.items?.length, observeContent, { flush: 'post' })
watch(
  () => firstItemKeyOf(),
  (next) => {
    if (atTop && next !== undefined && next !== topFirstKey) atTop = false
  },
  { flush: 'post' },
)
watch(
  () => props.bottomInset,
  () => void nextTick(follow),
)

// Jump straight to the message, by key or by element alike: a virtual list
// only knows where an item is once it is rendered, so it cannot glide there.
function scrollToMessage(
  target: ChatListTarget | null | undefined,
  align: VirtualListAlign = 'center',
) {
  // nothing there, e.g. the ref of a message no longer shown: like a key not found
  if (target == null) return
  if (isTarget(target)) {
    const el = viewportRef.value
    const node = elementOf(target)
    if (!el || !node || !el.contains(node)) return
    // Absorb any deferred positive shift before measuring geometry so
    // `getBoundingClientRect()` and `el.scrollTop` share the same frame.
    touch.absorbShift(el)
    const box = el.getBoundingClientRect()
    const item = node.getBoundingClientRect()
    const top = item.top - box.top + el.scrollTop
    const bottomInset = Number.parseFloat(getComputedStyle(el).scrollPaddingBlockEnd) || 0
    const visibleHeight = Math.max(0, el.clientHeight - bottomInset)
    const offsets = { start: top, end: top + item.height - visibleHeight }
    let to = top - (visibleHeight - item.height) / 2
    if (align === 'start') to = offsets.start
    else if (align === 'end') to = offsets.end
    else if (align === 'nearest')
      to =
        item.top < box.top
          ? offsets.start
          : item.bottom > box.bottom - bottomInset
            ? offsets.end
            : el.scrollTop
    // the reader asked to look elsewhere: new content must not pull them away
    following = false
    pendingFollow = false
    clearBottomBounce()
    const targetTop = Math.max(0, to)
    if (props.items && listRef.value?.scrollTo) {
      listRef.value.scrollTo(targetTop)
    } else {
      el.scrollTop = targetTop
    }
    syncPosition(el)
    return
  }
  if (!props.items) {
    if (process.env.NODE_ENV !== 'production')
      devWarn(
        '[dou-ui] DouChatList: `scrollToMessage` takes a key only with `items`; with the default slot, pass the message’s element or component.',
      )
    return
  }
  const index = props.items.findIndex(
    (item, at) => virtualItemKey(props.itemKey, item, at) === target,
  )
  if (index < 0) return
  following = false
  pendingFollow = false
  clearBottomBounce()
  listRef.value?.scrollToIndex(index, align)
  if (viewportRef.value) syncPosition(viewportRef.value)
}

defineExpose<ChatListExpose>({
  get viewport() {
    return viewportRef.value
  },
  scrollToBottom,
  scrollToMessage,
  get atBottom() {
    return atBottom.value
  },
})
</script>

<template>
  <div
    :class="[
      ns.b(),
      ns.is('at-bottom', atBottom),
      ns.is('virtual', !!items),
      ns.is('bottom-fade', bottomFade),
    ]"
    :style="rootStyle"
  >
    <DouVirtualList
      v-if="items"
      ref="list"
      :class="ns.e('viewport')"
      :items="items"
      :item-key="itemKey"
      :estimate-size="estimateSize"
      role="log"
      :aria-label="t('chat.messages')"
      @scroll="onScroll"
      @wheel.passive="onWheel"
      @touchstart.passive="onTouchStart"
      @touchmove.passive="onTouchMove"
      @touchend.passive="onTouchEnd"
      @touchcancel.passive="onTouchEnd"
    >
      <template #default="{ item, index }">
        <slot name="item" :item="item" :index="index" />
      </template>
    </DouVirtualList>
    <div
      v-else
      ref="viewport"
      :class="ns.e('viewport')"
      role="log"
      tabindex="0"
      :aria-label="t('chat.messages')"
      @scroll.passive="onScroll"
      @wheel.passive="onWheel"
      @touchstart.passive="onTouchStart"
      @touchmove.passive="onTouchMove"
      @touchend.passive="onTouchEnd"
      @touchcancel.passive="onTouchEnd"
    >
      <div ref="content" :class="ns.e('content')"><slot /></div>
    </div>
    <Transition name="dou-chat-list-button">
      <div v-if="showScrollButton && !atBottom" :class="ns.e('scroll')">
        <slot name="button" :scroll-to-bottom="() => scrollToBottom()">
          <button
            type="button"
            :class="ns.e('scroll-button')"
            :aria-label="t('chat.scrollToBottom')"
            @click="scrollToBottom()"
          >
            <ArrowDownIcon />
          </button>
        </slot>
      </div>
    </Transition>
  </div>
</template>

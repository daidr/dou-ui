import { computed, onBeforeUnmount, shallowRef } from 'vue'
import { createOffsets } from '../components/virtual-list/virtual-list'
import { scrollPositionOf } from '../utils/scroll'
import { useTouchScroll } from './use-touch-scroll'

export interface UseMeasuredSizesOptions<K> {
  /** How many items there are. */
  count: () => number
  /** A key that follows an item as the list changes. */
  keyOf: (index: number) => K
  /** The height to assume for an item not measured yet. */
  estimate: (index: number) => number
  /** The element that scrolls, kept steady while items above the view change height. */
  container: () => HTMLElement | null | undefined
  /**
   * The content element inside `container` whose `margin-top` carries deferred
   * positive touch shifts on iOS. Defaults to `container.firstElementChild`.
   */
  content?: () => HTMLElement | null | undefined
  /**
   * Where an item starts in the scrolled content, when items don't simply
   * follow each other from the top, e.g. under group labels. Defaults to
   * the sum of the sizes before it.
   */
  start?: (index: number) => number
  /** Which box should trigger a remeasurement, e.g. when item padding changes. */
  observeBox?: ResizeObserverBoxOptions
  /** Restore a custom scroll anchor instead of shifting for each item starting above the view. */
  onMeasure?: (el: HTMLElement, previous: ReturnType<typeof createOffsets>) => void
  /** Called right after a height change above the view shifts the scroll position. */
  onShift?: (shift: number, el: HTMLElement) => void
}

/**
 * Item offsets for a list whose items are measured once rendered.
 *
 * Unmeasured items count at their estimate. Rendered items are watched for
 * size changes; when one above the top of the view changes, the scroll
 * position moves by the same amount, so what the reader sees stays put. On
 * iOS hosts with native `scrollend` support, positive growth during touch or
 * momentum scrolling is deferred via negative `margin-top` and absorbed atomically.
 */
export function useMeasuredSizes<K>(options: UseMeasuredSizesOptions<K>) {
  const known = new Map<K, number>()
  const touch = useTouchScroll()
  // Bumped when a measurement changes; reading it ties offsets to it.
  const version = shallowRef(0)

  const sizeOf = (index: number) => {
    void version.value
    return known.get(options.keyOf(index)) ?? options.estimate(index)
  }
  const offsets = computed(() => createOffsets(options.count(), sizeOf))
  const startOf = (index: number) => options.start?.(index) ?? offsets.value.start(index)

  // An item can span several elements, e.g. a table row and its detail row.
  // A fallback DOM measurement also counts for this mount, even without
  // a border-box size to cache. Neither field survives a key change.
  const tracked = new Map<Element, { key: K; index: number; measured: boolean; block?: number }>()
  const byKey = new Map<K, Set<Element>>()
  // Exact border-box heights from ResizeObserver keep virtual pads aligned
  // with rendered items down to sub-pixel layout units.
  const elementHeightOf = (element: Element) => {
    const observed = tracked.get(element)?.block
    if (observed !== undefined) return observed
    const rect = element.getBoundingClientRect().height
    return rect > 0 ? rect : (element as HTMLElement).offsetHeight
  }
  const heightOf = (key: K) => {
    let size = 0
    for (const element of byKey.get(key) ?? []) size += elementHeightOf(element)
    return size
  }

  /** Record new heights for `keys`, keeping the view steady above the top. */
  function update(items: Iterable<{ key: K; index: number }>, firstObservation = false) {
    let shift = 0
    let changed = false
    const el = options.container()
    const previous = options.onMeasure ? offsets.value : undefined
    const top = el && !previous ? Math.max(0, scrollPositionOf(el).top + touch.pendingShift(el)) : 0
    const count = options.count()
    let firstRestored = count
    const seen = new Set<K>()
    for (const { key, index } of items) {
      if (index < 0 || index >= count || seen.has(key)) continue
      seen.add(key)
      const size = heightOf(key)
      const before = sizeOf(index)
      const diff = size - before
      if (known.has(key) && Math.abs(diff) < 0.01) continue
      known.set(key, size)
      changed = true
      if (previous?.total === 0 && size > 0) firstRestored = Math.min(firstRestored, index)
      if (!previous && startOf(index) < top) shift += diff
    }
    // Release a temporary anchor on first measurement even if a remounted
    // row still has its cached height. No need to rebuild offsets in that case.
    if (!changed && !firstObservation) return
    // After a collapse, an unmounted zero below the first restored row is
    // stale. Use estimates again so the next viewport is measured in order.
    // Keep the empty prefix: only the last row may have regained content.
    for (let index = firstRestored + 1; index < count; index++) {
      const key = options.keyOf(index)
      if (known.get(key) === 0 && !byKey.has(key)) known.delete(key)
    }
    if (changed) version.value++
    if (el && previous) {
      options.onMeasure?.(el, previous)
    } else if (el && Math.abs(shift) >= 0.5) {
      touch.shiftScroll(el, shift, options.content ? options.content() : undefined)
      options.onShift?.(shift, el)
    }
  }

  const observer =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver((entries) => {
          // A hidden panel reports zero for every item. Keep the last layout
          // until the scroller has a box again; a visible zero-height row is valid.
          const container = options.onMeasure && options.container()
          if (container && !container.clientHeight && !container.getClientRects().length) return
          const items: { key: K; index: number }[] = []
          let firstObservation = false
          for (const entry of entries) {
            const item = tracked.get(entry.target)
            if (!item) continue
            if (container && !item.measured) firstObservation = true
            item.measured = true
            const block = entry.borderBoxSize?.[0]?.blockSize
            if (
              typeof block === 'number' &&
              (block > 0 || entry.target.getBoundingClientRect().height === 0)
            ) {
              item.block = block
            } else {
              item.block = undefined
            }
            items.push(item)
          }
          if (items.length) update(items, firstObservation)
        })

  /** Watch an item's element; call it from a function ref on every render. */
  function track(element: Element | null, key: K, index: number) {
    if (!element) return
    const item = tracked.get(element)
    if (item) {
      if (item.key !== key) {
        byKey.get(item.key)?.delete(element)
        item.measured = false
        item.block = undefined
        item.key = key
        add(element, key)
      }
      item.index = index
      return
    }
    tracked.set(element, { key, index, measured: false })
    add(element, key)
    observer?.observe(element, { box: options.observeBox })
  }
  function add(element: Element, key: K) {
    let set = byKey.get(key)
    if (!set) byKey.set(key, (set = new Set()))
    set.add(element)
  }
  /** Stop watching elements that left the page, and re-measure what they belonged to. */
  function prune() {
    const touched: { key: K; index: number }[] = []
    for (const [element, item] of tracked) {
      if (element.isConnected) continue
      observer?.unobserve(element)
      tracked.delete(element)
      const set = byKey.get(item.key)
      set?.delete(element)
      // Only re-measure an item still on the page, e.g. a row whose detail closed.
      if (set?.size) touched.push(item)
      else byKey.delete(item.key)
    }
    if (touched.length) update(touched)
  }
  onBeforeUnmount(() => observer?.disconnect())

  // `known` survives unmounts and is only an estimate on the next mount.
  function isMeasuredOnPage(key: K) {
    const elements = byKey.get(key)
    if (!elements?.size) return false
    for (const element of elements) if (!tracked.get(element)?.measured) return false
    return true
  }

  // Unlike the measurement cache, tracked only contains the current DOM window.
  const mountedIndices = () => Array.from(tracked.values(), (item) => item.index)
  const wasTracked = (key: K) => known.has(key) || byKey.has(key)

  return { offsets, sizeOf, track, prune, isMeasuredOnPage, mountedIndices, wasTracked }
}

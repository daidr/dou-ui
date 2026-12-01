import { onBeforeUnmount, onMounted, readonly, shallowRef } from 'vue'
import type { Ref } from 'vue'

/** How long scrolling has to stay still after the finger lifts to count as over, in ms. */
const SETTLE = 150
/** Safety fallback for recovering lingering momentum/pending shifts if native `scrollend` is lost. */
const SCROLLEND_FALLBACK = 800
const TOUCH_SLOP = 2

let users = 0
let touching = false
const moving = shallowRef(false)
const active = readonly(moving)
let timer: ReturnType<typeof setTimeout> | undefined
const waiting = new Set<() => void>()

let touchGeneration = 0
let touchTarget: EventTarget | null = null
let lastTouchTarget: EventTarget | null = null
const touchAncestors = new Set<EventTarget>()
const lastTouchAncestors = new Set<EventTarget>()
let touchId: number | undefined
let touchStartX: number | undefined
let touchStartY: number | undefined
let touchMovedVertically = false

interface ScrollerState {
  /** Whether the scroller actually scrolled during the current touch gesture. */
  scrolledDuringTouch: boolean
  /** Scroll top at the start of the current touch gesture (for filtering zero-delta taps). */
  touchStartTop: number | undefined
  /** Whether momentum scrolling is still underway awaiting a native `scrollend`. */
  momentum: boolean
  /** Accumulated positive shift currently held as a negative `margin-top` on `content`. */
  pending: number
  /** Content element whose `margin-top` carries the deferred positive shift. */
  content: HTMLElement | null
  /** Computed `margin-top` (px) before the deferred shift was applied. */
  baseMarginTop: number
  /** Original inline `margin-top` value and priority to restore on absorb/clear. */
  savedMarginTopValue: string
  savedMarginTopPriority: string
  /** Last programmatic `scrollTop` written to suppress echo `scroll` events. */
  programmaticTop: number | undefined
  programmaticGeneration: number
  /** Touch generation whose momentum/compositor scroll has already been terminated. */
  settledGeneration: number
  /** Per-scroller fallback timer recovering stale momentum/pending shifts if `scrollend` is lost. */
  fallbackTimer: ReturnType<typeof setTimeout> | undefined
}

let scrollers = new WeakMap<HTMLElement, ScrollerState>()
const activeScrollers = new Set<HTMLElement>()
const pendingVersion = shallowRef(0)
/** Cumulative programmatic anchor shifts applied to each scroller. */
let shifted = new WeakMap<HTMLElement, number>()

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent ?? ''
  if (/iP(hone|ad|od)/i.test(ua)) return true
  if (navigator.maxTouchPoints > 1 && /Macintosh|Mac OS X/i.test(ua)) return true
  if (typeof window !== 'undefined' && 'GestureEvent' in window && navigator.maxTouchPoints > 0)
    return true
  return false
}

function isWebKit(): boolean {
  if (isIOS()) return true
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent ?? ''
  if (/Chrome|Chromium|Edg|OPR|Android|HappyDOM|jsdom/i.test(ua)) return false
  if (typeof window !== 'undefined' && 'GestureEvent' in window) return true
  if (navigator.vendor === 'Apple Computer, Inc.') return true
  return /AppleWebKit/i.test(ua) && /Safari|Macintosh|Mac OS X/i.test(ua)
}

function supportsNativeScrollEnd(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement != null &&
    'onscrollend' in document.documentElement
  )
}

function supportsDeferredTouchShift(): boolean {
  return isIOS() && supportsNativeScrollEnd()
}

function collectAncestors(target: EventTarget | null, out: Set<EventTarget>) {
  out.clear()
  let node = target instanceof Node ? target : null
  while (node) {
    out.add(node)
    node = node.parentNode
  }
}

function matchesTouch(
  el: HTMLElement,
  target: EventTarget | null,
  ancestors: Set<EventTarget>,
): boolean {
  if (!target) return false
  if (target === document || target === window) return true
  return ancestors.has(el) || (target instanceof Node && el.contains(target))
}

function getOrCreateScroller(el: HTMLElement): ScrollerState {
  let state = scrollers.get(el)
  if (!state) {
    state = {
      scrolledDuringTouch: false,
      touchStartTop: undefined,
      momentum: false,
      pending: 0,
      content: null,
      baseMarginTop: 0,
      savedMarginTopValue: '',
      savedMarginTopPriority: '',
      programmaticTop: undefined,
      programmaticGeneration: -1,
      settledGeneration: -1,
      fallbackTimer: undefined,
    }
    scrollers.set(el, state)
  }
  return state
}

function cancelFallback(state: ScrollerState) {
  if (state.fallbackTimer !== undefined) {
    clearTimeout(state.fallbackTimer)
    state.fallbackTimer = undefined
  }
}

function pruneScroller(el: HTMLElement, state: ScrollerState) {
  if (!state.pending && !state.momentum && !state.scrolledDuringTouch) {
    cancelFallback(state)
    state.touchStartTop = undefined
    activeScrollers.delete(el)
  }
}

function recordShift(el: HTMLElement, delta: number) {
  if (!delta) return
  shifted.set(el, (shifted.get(el) ?? 0) + delta)
}

/**
 * Total vertical anchor shift applied to `el` via `shiftScroll` (including
 * positive touch shifts currently held as negative `margin-top` on iOS).
 * Listeners can diff this value to tell user scrolling apart from anchor compensation.
 */
export function scrollShiftTotalOf(el: HTMLElement | null | undefined): number {
  return el ? (shifted.get(el) ?? 0) : 0
}

function maxTopOf(el: HTMLElement) {
  return el.clientHeight > 0 ? Math.max(0, el.scrollHeight - el.clientHeight) : Infinity
}

function clampTop(value: number, maxTop: number) {
  return Math.min(maxTop, Math.max(0, value))
}

function isEdgeOrBouncing(el: HTMLElement): boolean {
  const top = el.scrollTop
  if (top <= 0.5) return true
  return top > maxTopOf(el) + 1
}

function resolveContent(el: HTMLElement, explicit?: HTMLElement | null): HTMLElement | null {
  if (explicit !== undefined) return explicit
  return el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null
}

function restoreMargin(state: ScrollerState) {
  const content = state.content
  if (!content) return
  content.style.setProperty('margin-top', state.savedMarginTopValue, state.savedMarginTopPriority)
  state.content = null
  state.baseMarginTop = 0
  state.savedMarginTopValue = ''
  state.savedMarginTopPriority = ''
}

function applyMarginShift(state: ScrollerState, content: HTMLElement, offset: number) {
  if (state.content !== content) {
    restoreMargin(state)
    state.content = content
    state.savedMarginTopValue = content.style.getPropertyValue('margin-top')
    state.savedMarginTopPriority = content.style.getPropertyPriority('margin-top')
    state.baseMarginTop = Number.parseFloat(getComputedStyle(content).marginTop) || 0
  }
  content.style.setProperty(
    'margin-top',
    `${state.baseMarginTop - offset}px`,
    state.savedMarginTopPriority,
  )
}

function writeScrollDelta(el: HTMLElement, delta: number) {
  const maxTop = maxTopOf(el)
  const base = Math.max(0, el.scrollTop)
  const target = clampTop(base + delta, maxTop)
  const effective = target - el.scrollTop
  if (Math.abs(effective) < 0.001) return
  if (typeof el.scrollBy === 'function') {
    el.scrollBy({ top: effective, behavior: 'instant' })
  } else {
    el.scrollTop = target
  }
}

/**
 * Applies a synchronous relative vertical scroll compensation.
 * On WebKit (iOS / macOS Safari), temporarily toggling `overflow-y: hidden !important`
 * with forced reflows releases compositor scroll ownership so the write is never
 * overwritten asynchronously. Returns `true` when compositor ownership was released.
 */
function applyScrollCompensation(el: HTMLElement, delta: number): boolean {
  if (Math.abs(delta) < 0.001) return false
  const maxTop = maxTopOf(el)
  if (el.scrollTop >= 0 && Math.abs(clampTop(el.scrollTop + delta, maxTop) - el.scrollTop) < 0.001)
    return false
  if (!isWebKit()) {
    writeScrollDelta(el, delta)
    return false
  }
  const overflow = el.style.getPropertyValue('overflow-y')
  const priority = el.style.getPropertyPriority('overflow-y')
  try {
    el.style.setProperty('overflow-y', 'hidden', 'important')
    void el.offsetHeight
    writeScrollDelta(el, delta)
    void el.offsetHeight
  } finally {
    el.style.setProperty('overflow-y', overflow, priority)
  }
  return true
}

function isInTouchScroll(el: HTMLElement): boolean {
  const state = scrollers.get(el)
  if (state?.momentum) return true
  if (!touching) return false
  if (!matchesTouch(el, touchTarget, touchAncestors)) return false
  if (state?.scrolledDuringTouch) return true
  if (state?.settledGeneration === touchGeneration) return false
  return touchMovedVertically
}

function settle() {
  if (touching) return
  moving.value = false
  lastTouchTarget = null
  lastTouchAncestors.clear()
  const nativeScrollEnd = supportsNativeScrollEnd()
  for (const el of activeScrollers) {
    const state = scrollers.get(el)
    if (!state) {
      activeScrollers.delete(el)
      continue
    }
    if (!el.isConnected) {
      clearShift(el)
    } else if (!nativeScrollEnd) {
      state.momentum = false
      pruneScroller(el, state)
    }
  }
  const callbacks = [...waiting]
  waiting.clear()
  for (const callback of callbacks) callback()
}

function settleLater() {
  clearTimeout(timer)
  timer = setTimeout(settle, SETTLE)
}

function recoverStaleMomentum(el: HTMLElement) {
  const state = scrollers.get(el)
  if (!state) {
    activeScrollers.delete(el)
    return
  }
  state.fallbackTimer = undefined
  if (touching && matchesTouch(el, touchTarget, touchAncestors)) return
  if (!el.isConnected) {
    clearShift(el)
    return
  }
  if (!state.momentum && state.pending <= 0) {
    pruneScroller(el, state)
    return
  }
  state.scrolledDuringTouch = false
  state.momentum = false
  state.settledGeneration = touchGeneration
  if (state.pending > 0) {
    absorbShift(el)
  } else {
    pruneScroller(el, state)
  }
}

function scheduleFallback(el: HTMLElement, state: ScrollerState) {
  cancelFallback(state)
  if (touching && matchesTouch(el, touchTarget, touchAncestors)) return
  if (!state.momentum && state.pending <= 0) return
  state.fallbackTimer = setTimeout(() => recoverStaleMomentum(el), SCROLLEND_FALLBACK)
}

function onVisibilityChange() {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return
  touching = false
  touchTarget = null
  lastTouchTarget = null
  touchAncestors.clear()
  lastTouchAncestors.clear()
  touchId = undefined
  touchStartX = undefined
  touchStartY = undefined
  touchMovedVertically = false
  clearTimeout(timer)
  for (const el of activeScrollers) {
    const state = scrollers.get(el)
    if (!state) {
      activeScrollers.delete(el)
      continue
    }
    cancelFallback(state)
    if (!el.isConnected) {
      clearShift(el)
      continue
    }
    state.scrolledDuringTouch = false
    state.momentum = false
    state.settledGeneration = touchGeneration
    if (state.pending > 0) {
      absorbShift(el)
    } else {
      pruneScroller(el, state)
    }
  }
  settle()
}

function onTouchStart(event: TouchEvent) {
  touching = true
  moving.value = true
  clearTimeout(timer)
  const touches = event.touches
  if (!touches || touches.length <= 1) {
    touchGeneration++
    touchTarget = event.target
    lastTouchTarget = event.target
    collectAncestors(event.target, touchAncestors)
    collectAncestors(event.target, lastTouchAncestors)
    const point = touches?.[0]
    touchId = point?.identifier
    touchStartX = point?.clientX
    touchStartY = point?.clientY
    touchMovedVertically = false
    for (const el of activeScrollers) {
      const state = scrollers.get(el)
      if (!state) continue
      if (matchesTouch(el, touchTarget, touchAncestors)) {
        cancelFallback(state)
        state.scrolledDuringTouch = false
        state.touchStartTop = el.scrollTop
        state.programmaticTop = undefined
      }
    }
  }
}

function onTouchMove(event: TouchEvent) {
  if (!touching || touchMovedVertically) return
  const touches = event.touches
  if (!touches || !touches.length) return
  let point = touches[0]
  if (touchId !== undefined) {
    for (let i = 0; i < touches.length; i++) {
      if (touches[i]!.identifier === touchId) {
        point = touches[i]
        break
      }
    }
  }
  if (!point || touchStartY === undefined) return
  const dx = Math.abs((point.clientX ?? 0) - (touchStartX ?? 0))
  const dy = Math.abs((point.clientY ?? 0) - touchStartY)
  if (dy >= TOUCH_SLOP && dy > dx) {
    touchMovedVertically = true
  }
}

function onTouchEnd(event: TouchEvent) {
  if (event.touches && event.touches.length > 0) return
  touching = false
  const target = touchTarget
  const ancestors = new Set(touchAncestors)
  const movedVertically = touchMovedVertically
  touchTarget = null
  touchAncestors.clear()
  touchId = undefined
  touchStartX = undefined
  touchStartY = undefined
  touchMovedVertically = false

  let hadTouchScroll = false
  for (const el of activeScrollers) {
    const state = scrollers.get(el)
    if (!state) {
      activeScrollers.delete(el)
      continue
    }
    if (!matchesTouch(el, target, ancestors)) continue
    if (state.scrolledDuringTouch) {
      hadTouchScroll = true
      state.momentum = true
      state.scrolledDuringTouch = false
      scheduleFallback(el, state)
    } else {
      // Tap without scroll/displacement (e.g. tapping to arrest momentum): absorb immediately.
      state.momentum = false
      if (!movedVertically) state.settledGeneration = touchGeneration
      if (state.pending > 0) {
        absorbShift(el)
      } else {
        pruneScroller(el, state)
      }
    }
  }
  if (!hadTouchScroll && !movedVertically) {
    lastTouchTarget = null
    lastTouchAncestors.clear()
  }
  settleLater()
}

function onTouchCancel() {
  touching = false
  touchTarget = null
  lastTouchTarget = null
  touchAncestors.clear()
  lastTouchAncestors.clear()
  touchId = undefined
  touchStartX = undefined
  touchStartY = undefined
  touchMovedVertically = false

  for (const el of activeScrollers) {
    const state = scrollers.get(el)
    if (!state) {
      activeScrollers.delete(el)
      continue
    }
    cancelFallback(state)
    state.scrolledDuringTouch = false
    state.momentum = false
    state.settledGeneration = touchGeneration
    if (state.pending > 0) {
      absorbShift(el)
    } else {
      pruneScroller(el, state)
    }
  }
  settleLater()
}

// momentum and the bounce at an end go on firing scroll events after the finger lifts
function onScroll(event: Event) {
  const el = event.target
  if (el instanceof HTMLElement) {
    const state = scrollers.get(el)
    const isEcho =
      state?.programmaticTop !== undefined &&
      state.programmaticGeneration === touchGeneration &&
      Math.abs(el.scrollTop - state.programmaticTop) < 0.5
    if (isEcho) {
      state.programmaticTop = undefined
    } else {
      if (state) state.programmaticTop = undefined
      if (touching && matchesTouch(el, touchTarget, touchAncestors)) {
        const scroller = getOrCreateScroller(el)
        const moved =
          scroller.touchStartTop === undefined ||
          Math.abs(el.scrollTop - scroller.touchStartTop) >= 0.5
        if (moved) {
          scroller.scrolledDuringTouch = true
          scroller.settledGeneration = -1
          activeScrollers.add(el)
        }
      } else if (
        !touching &&
        moving.value &&
        matchesTouch(el, lastTouchTarget, lastTouchAncestors) &&
        state?.settledGeneration !== touchGeneration
      ) {
        const scroller = getOrCreateScroller(el)
        scroller.momentum = true
        activeScrollers.add(el)
      }
      // Reaching physical top (<= 0.5px) absorbs deferred shifts immediately to
      // release the prepended history region above and prevent hitting a dead wall.
      const current = scrollers.get(el)
      if (current && current.pending > 0 && el.scrollTop <= 0.5) {
        absorbShift(el)
      } else if (current && (current.momentum || current.pending > 0)) {
        scheduleFallback(el, current)
      }
    }
  }
  if (moving.value && !touching) settleLater()
}

function onScrollEnd(event: Event) {
  const el = event.target
  if (!(el instanceof HTMLElement)) return
  const state = scrollers.get(el)
  if (!state) return
  if (touching && matchesTouch(el, touchTarget, touchAncestors)) {
    if (!touchMovedVertically) {
      state.momentum = false
      state.scrolledDuringTouch = false
      state.touchStartTop = el.scrollTop
    }
    return
  }
  cancelFallback(state)
  state.momentum = false
  state.settledGeneration = touchGeneration
  if (state.pending > 0) {
    absorbShift(el)
  } else {
    pruneScroller(el, state)
  }
}

function pendingShift(el: HTMLElement | null | undefined) {
  void pendingVersion.value
  return el ? (scrollers.get(el)?.pending ?? 0) : 0
}

/**
 * Atomically absorbs any deferred positive touch shift on `el` within the same
 * synchronous JS task: restores the content container's `margin-top` and
 * immediately applies the safe relative scroll compensation.
 */
function absorbShift(el: HTMLElement | null | undefined) {
  if (!el) return
  const activeTouch = touching && matchesTouch(el, touchTarget, touchAncestors)
  const state = scrollers.get(el)
  if (!state) {
    if (moving.value && !activeTouch) getOrCreateScroller(el).settledGeneration = touchGeneration
    return
  }
  state.momentum = false
  if (!activeTouch) state.settledGeneration = touchGeneration
  cancelFallback(state)
  const pending = state.pending
  if (pending <= 0) {
    restoreMargin(state)
    pruneScroller(el, state)
    return
  }
  const beforeLogical = Math.max(0, el.scrollTop) + pending
  state.pending = 0
  restoreMargin(state)
  let releasedCompositor = false
  if (el.isConnected) {
    releasedCompositor = applyScrollCompensation(el, pending)
  }
  if (releasedCompositor) {
    state.scrolledDuringTouch = false
    state.touchStartTop = el.scrollTop
  }
  const afterLogical = clampTop(el.scrollTop, maxTopOf(el))
  state.programmaticTop = el.scrollTop
  state.programmaticGeneration = touchGeneration
  recordShift(el, afterLogical - beforeLogical)
  pruneScroller(el, state)
  pendingVersion.value++
}

function clearShift(el: HTMLElement | null | undefined) {
  if (!el) return
  const state = scrollers.get(el)
  if (!state) {
    if (moving.value) getOrCreateScroller(el).settledGeneration = touchGeneration
    return
  }
  const hadPending = state.pending > 0
  cancelFallback(state)
  state.pending = 0
  state.momentum = false
  state.scrolledDuringTouch = false
  state.touchStartTop = undefined
  state.programmaticTop = undefined
  state.settledGeneration = touchGeneration
  restoreMargin(state)
  activeScrollers.delete(el)
  if (hadPending) pendingVersion.value++
}

function shiftScroll(el: HTMLElement, delta: number, content?: HTMLElement | null) {
  if (Math.abs(delta) < 0.5) return
  const state = scrollers.get(el)
  const currentPending = state?.pending ?? 0

  if (currentPending > 0 && state) {
    const targetContent = resolveContent(el, content) ?? state.content
    const nextPending = currentPending + delta
    if (
      nextPending >= 0.5 &&
      supportsDeferredTouchShift() &&
      isInTouchScroll(el) &&
      !isEdgeOrBouncing(el) &&
      targetContent
    ) {
      applyMarginShift(state, targetContent, nextPending)
      state.pending = nextPending
      state.programmaticTop = undefined
      recordShift(el, delta)
      scheduleFallback(el, state)
      pendingVersion.value++
      return
    }
    const beforeLogical = Math.max(0, el.scrollTop) + currentPending
    state.pending = 0
    restoreMargin(state)
    const combined = currentPending + delta
    let releasedCompositor = false
    if (Math.abs(combined) >= 0.5) {
      releasedCompositor = applyScrollCompensation(el, combined)
    }
    if (releasedCompositor) {
      state.momentum = false
      state.scrolledDuringTouch = false
      state.touchStartTop = el.scrollTop
      if (!(touching && matchesTouch(el, touchTarget, touchAncestors))) {
        state.settledGeneration = touchGeneration
      }
    } else if (!isInTouchScroll(el)) {
      state.momentum = false
    }
    const afterLogical = clampTop(el.scrollTop, maxTopOf(el))
    if (Math.abs(combined) >= 0.5) {
      state.programmaticTop = el.scrollTop
      state.programmaticGeneration = touchGeneration
    }
    recordShift(el, afterLogical - beforeLogical)
    pruneScroller(el, state)
    pendingVersion.value++
    return
  }

  if (delta > 0 && supportsDeferredTouchShift() && isInTouchScroll(el) && !isEdgeOrBouncing(el)) {
    const targetContent = resolveContent(el, content)
    if (targetContent) {
      const scroller = getOrCreateScroller(el)
      applyMarginShift(scroller, targetContent, delta)
      scroller.pending = delta
      scroller.programmaticTop = undefined
      activeScrollers.add(el)
      recordShift(el, delta)
      scheduleFallback(el, scroller)
      pendingVersion.value++
      return
    }
  }

  const beforeLogical = clampTop(el.scrollTop, maxTopOf(el))
  const releasedCompositor = applyScrollCompensation(el, delta)
  const afterLogical = clampTop(el.scrollTop, maxTopOf(el))
  const tracked = state ?? (touching || moving.value ? getOrCreateScroller(el) : undefined)
  if (tracked) {
    if (releasedCompositor) {
      tracked.scrolledDuringTouch = false
      tracked.momentum = false
      tracked.touchStartTop = el.scrollTop
      if (!(touching && matchesTouch(el, touchTarget, touchAncestors))) {
        tracked.settledGeneration = touchGeneration
      }
    }
    tracked.programmaticTop = el.scrollTop
    tracked.programmaticGeneration = touchGeneration
    pruneScroller(el, tracked)
  }
  recordShift(el, afterLogical - beforeLogical)
}

const listen = { capture: true, passive: true } as const

function install() {
  document.addEventListener('touchstart', onTouchStart, listen)
  document.addEventListener('touchmove', onTouchMove, listen)
  document.addEventListener('touchend', onTouchEnd, listen)
  document.addEventListener('touchcancel', onTouchCancel, listen)
  document.addEventListener('scroll', onScroll, listen)
  document.addEventListener('scrollend', onScrollEnd, listen)
  document.addEventListener('visibilitychange', onVisibilityChange)
}

function uninstall() {
  document.removeEventListener('touchstart', onTouchStart, listen)
  document.removeEventListener('touchmove', onTouchMove, listen)
  document.removeEventListener('touchend', onTouchEnd, listen)
  document.removeEventListener('touchcancel', onTouchCancel, listen)
  document.removeEventListener('scroll', onScroll, listen)
  document.removeEventListener('scrollend', onScrollEnd, listen)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  clearTimeout(timer)
  touching = false
  moving.value = false
  touchTarget = null
  lastTouchTarget = null
  touchAncestors.clear()
  lastTouchAncestors.clear()
  touchId = undefined
  touchStartX = undefined
  touchStartY = undefined
  touchMovedVertically = false
  waiting.clear()
  let hadPending = false
  for (const el of activeScrollers) {
    const state = scrollers.get(el)
    if (!state) continue
    cancelFallback(state)
    if (state.pending > 0) hadPending = true
    restoreMargin(state)
  }
  activeScrollers.clear()
  scrollers = new WeakMap()
  shifted = new WeakMap()
  if (hadPending) pendingVersion.value++
}

export interface UseTouchScrollReturn {
  /** Whether a finger is on the screen, or the scrolling it started is still moving. */
  active: Readonly<Ref<boolean>>
  /**
   * Runs `callback` now, or once a touch scroll has come to rest. Passing
   * the same function again while it waits doesn't queue it twice.
   */
  whenSettled(callback: () => void): void
  /**
   * Moves the vertical scroll position of `el` by `delta` px, e.g. to keep
   * what is in view in place after items above it change. On iOS hosts with
   * native `scrollend` support, positive growth during confirmed touch or
   * momentum scrolling is held as a negative `margin-top` on `content`
   * (defaulting to `el.firstElementChild`) and atomically absorbed once
   * scrolling ends, hits physical top, is cancelled, or receives explicit navigation.
   */
  shiftScroll(el: HTMLElement, delta: number, content?: HTMLElement | null): void
  /**
   * Total positive vertical shift in px currently held as a negative
   * `margin-top` for `el` until absorbed. Reactive so views can keep their
   * logical scroll position and anchor in sync until then.
   */
  pendingShift(el: HTMLElement | null | undefined): number
  /**
   * Atomically absorbs any deferred positive shift tracked for `el`, restoring
   * its content container's `margin-top` and synchronously applying the safe
   * relative scroll compensation.
   */
  absorbShift(el: HTMLElement | null | undefined): void
  /** Discards any deferred shift tracked for `el` and restores `margin-top` without scrolling. */
  clearShift(el: HTMLElement | null | undefined): void
}

/**
 * Coordinates scroll-position compensation across touch scrolling, momentum,
 * and bounce on WebKit / iOS. Positive growth during confirmed iOS touch or
 * momentum scrolling (when native `scrollend` is available) is deferred via
 * negative `margin-top` on the content container and atomically absorbed
 * without breaking momentum; negative shrinkage, non-`scrollend` WebKit hosts,
 * and absorption use synchronous safe relative scrolling.
 */
export function useTouchScroll(): UseTouchScrollReturn {
  const own = new Set<() => void>()
  let mounted = false
  onMounted(() => {
    mounted = true
    if (users++ === 0) install()
  })
  onBeforeUnmount(() => {
    if (!mounted) return
    mounted = false
    for (const callback of own) waiting.delete(callback)
    own.clear()
    if (--users === 0) uninstall()
  })
  return {
    active,
    whenSettled(callback) {
      if (!moving.value) return callback()
      own.add(callback)
      waiting.add(callback)
    },
    shiftScroll,
    pendingShift,
    absorbShift,
    clearShift,
  }
}

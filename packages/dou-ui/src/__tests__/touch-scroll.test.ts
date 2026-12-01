import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import {
  createScrollLink,
  DouChatList,
  DouVirtualList,
  scrollPositionOf,
  useTouchScroll,
} from '../index'

// happy-dom lays nothing out: sizes are set by hand, and resize notices sent by hand
let observers: FakeObserver[] = []
class FakeObserver {
  elements = new Set<Element>()
  constructor(public callback: ResizeObserverCallback) {
    observers.push(this)
  }
  observe(element: Element) {
    this.elements.add(element)
  }
  unobserve(element: Element) {
    this.elements.delete(element)
  }
  disconnect() {
    this.elements.clear()
  }
}
function resizeAll() {
  for (const observer of observers) {
    const entries = [...observer.elements].map((target) => ({ target }) as ResizeObserverEntry)
    observer.callback(entries, observer as unknown as ResizeObserver)
  }
}

function sized(el: HTMLElement, size: { width?: number; height?: number; client?: number }) {
  const client = size.client ?? 100
  Object.defineProperties(el, {
    scrollHeight: { configurable: true, get: () => size.height ?? client },
    scrollWidth: { configurable: true, get: () => size.width ?? client },
    clientHeight: { configurable: true, get: () => client },
    clientWidth: { configurable: true, get: () => client },
  })
}

/** A scroll position as iOS reports it, past an end while bouncing. */
function position(el: HTMLElement, top = 0, left = 0) {
  Object.defineProperty(el, 'scrollTop', { configurable: true, writable: true, value: top })
  Object.defineProperty(el, 'scrollLeft', { configurable: true, writable: true, value: left })
}

const touch = (
  type: string,
  target: EventTarget = document,
  points?: { clientX?: number; clientY?: number; identifier?: number }[],
) => {
  const touches =
    points?.map((point, index) => ({
      identifier: point.identifier ?? index,
      clientX: point.clientX ?? 200,
      clientY: point.clientY ?? 400,
    })) ?? (type === 'touchstart' ? [{ identifier: 0, clientX: 200, clientY: 400 }] : [])
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches }))
}

function mockHost(kind: 'ios-scrollend' | 'ios-legacy' | 'macos-safari' | 'desktop') {
  delete (document.documentElement as { onscrollend?: unknown }).onscrollend
  delete (window as { GestureEvent?: unknown }).GestureEvent
  if (kind === 'ios-scrollend') {
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1',
      vendor: 'Apple Computer, Inc.',
      maxTouchPoints: 5,
    })
    Object.defineProperty(document.documentElement, 'onscrollend', {
      configurable: true,
      writable: true,
      value: null,
    })
    return
  }
  if (kind === 'ios-legacy') {
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
      vendor: 'Apple Computer, Inc.',
      maxTouchPoints: 5,
    })
    return
  }
  if (kind === 'macos-safari') {
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      vendor: 'Apple Computer, Inc.',
      maxTouchPoints: 0,
    })
  }
}

function createScroller(height = 20_000, client = 600, initialTop = 400) {
  const el = document.createElement('div')
  const content = document.createElement('div')
  el.append(content)
  document.body.append(el)
  let logicalHeight = height
  let top = initialTop
  const overflowDuringScrollBy: { value: string; priority: string; delta: number }[] = []
  let scrollByCalls = 0
  let reflowCalls = 0

  Object.defineProperties(el, {
    scrollHeight: {
      configurable: true,
      get: () => {
        const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
        return Math.max(client, logicalHeight + Math.min(0, marginTop))
      },
    },
    clientHeight: { configurable: true, get: () => client },
    offsetHeight: {
      configurable: true,
      get: () => {
        reflowCalls++
        return client
      },
    },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    },
  })
  el.scrollBy = ((options: ScrollToOptions | number, y?: number) => {
    const delta = typeof options === 'object' ? (options.top ?? 0) : (y ?? 0)
    scrollByCalls++
    overflowDuringScrollBy.push({
      value: el.style.getPropertyValue('overflow-y'),
      priority: el.style.getPropertyPriority('overflow-y'),
      delta,
    })
    top += delta
  }) as typeof el.scrollBy

  return {
    el,
    content,
    get top() {
      return top
    },
    set top(value: number) {
      top = value
    },
    setLogicalHeight(next: number) {
      logicalHeight = next
    },
    get scrollByCalls() {
      return scrollByCalls
    },
    get reflowCalls() {
      return reflowCalls
    },
    overflowDuringScrollBy,
    scroll(next: number) {
      top = next
      el.dispatchEvent(new Event('scroll'))
    },
  }
}

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', FakeObserver)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (document.documentElement as { onscrollend?: unknown }).onscrollend
  delete (window as { GestureEvent?: unknown }).GestureEvent
  document.body.innerHTML = ''
})

describe('scrollPositionOf', () => {
  it('keeps a bouncing position inside the scroll range', () => {
    const el = document.createElement('div')
    sized(el, { height: 500, width: 300 })
    position(el, -40, 260)
    expect(scrollPositionOf(el)).toEqual({ top: 0, left: 200 })
    position(el, 520, -3)
    expect(scrollPositionOf(el)).toEqual({ top: 400, left: 0 })
  })
})

describe('createScrollLink', () => {
  it('follows the leader and skips the echo of its own write', () => {
    const a = document.createElement('div')
    const b = document.createElement('div')
    sized(a, { height: 1000 })
    sized(b, { height: 1000 })
    position(a)
    position(b)
    const link = createScrollLink('y')
    a.scrollTop = 120
    link.follow(a, b)
    expect(b.scrollTop).toBe(120)
    // a went on with its momentum before b's scroll event came in
    a.scrollTop = 180
    link.follow(b, a)
    expect(a.scrollTop).toBe(180)
    link.follow(a, b)
    expect(b.scrollTop).toBe(180)
    // a bounce past the start is followed to the start only
    a.scrollTop = -30
    link.follow(a, b)
    expect(b.scrollTop).toBe(0)
  })
})

describe('useTouchScroll', () => {
  it('waits for the finger to lift and the scrolling to stop', async () => {
    vi.useFakeTimers()
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const done = vi.fn<() => void>()
    touchScroll.whenSettled(done)
    expect(done).toHaveBeenCalledTimes(1)

    touch('touchstart')
    expect(touchScroll.active.value).toBe(true)
    touchScroll.whenSettled(done)
    touchScroll.whenSettled(done)
    vi.advanceTimersByTime(500)
    expect(done).toHaveBeenCalledTimes(1)
    touch('touchend')
    // momentum keeps it going
    vi.advanceTimersByTime(100)
    document.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(100)
    expect(done).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(100)
    expect(touchScroll.active.value).toBe(false)
    expect(done).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})

const make = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: from + i, text: `第 ${from + i} 条` }))

function list() {
  const items = ref(make(0, 30))
  const wrapper = mount(
    defineComponent({
      setup: () => () =>
        h(
          DouVirtualList,
          { items: items.value, itemKey: 'id', estimateSize: 50, height: 200 },
          { default: ({ item }: { item: { text: string } }) => h('div', item.text) },
        ),
    }),
    { attachTo: document.body },
  )
  const el = wrapper.get('.dou-virtual-list').element as HTMLElement
  sized(el, { height: 10_000, client: 200 })
  position(el)
  return { wrapper, items, el }
}

describe('shiftScroll', () => {
  it('uses direct instant scrollBy on non-WebKit hosts without toggling overflow-y or deferring', () => {
    mockHost('desktop')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 400)
    touch('touchstart', scroller.el)
    scroller.scroll(380)
    touchScroll.shiftScroll(scroller.el, 500)
    expect(scroller.top).toBe(880)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.overflowDuringScrollBy).toEqual([{ value: '', priority: '', delta: 500 }])
    expect(scroller.reflowCalls).toBe(0)
    wrapper.unmount()
  })

  it('uses WebKit safe overflow-y toggle on macOS Safari and legacy iOS without scrollend', () => {
    for (const host of ['macos-safari', 'ios-legacy'] as const) {
      mockHost(host)
      let touchScroll!: ReturnType<typeof useTouchScroll>
      const wrapper = mount(
        defineComponent({
          setup() {
            touchScroll = useTouchScroll()
            return () => h('div')
          },
        }),
        { attachTo: document.body },
      )
      const scroller = createScroller(20_000, 600, 400)
      scroller.el.style.setProperty('overflow-y', 'scroll', 'important')

      touch('touchstart', scroller.el)
      scroller.scroll(380)
      touchScroll.shiftScroll(scroller.el, 500)

      expect(scroller.top).toBe(880)
      expect(touchScroll.pendingShift(scroller.el)).toBe(0)
      expect(scroller.content.style.marginTop).toBe('')
      expect(scroller.overflowDuringScrollBy).toEqual([
        { value: 'hidden', priority: 'important', delta: 500 },
      ])
      expect(scroller.reflowCalls).toBeGreaterThanOrEqual(2)
      // Original inline overflow-y and priority are restored cleanly
      expect(scroller.el.style.getPropertyValue('overflow-y')).toBe('scroll')
      expect(scroller.el.style.getPropertyPriority('overflow-y')).toBe('important')
      wrapper.unmount()
    }
  })

  it('defers positive shifts via synchronous negative margin-top on iOS with scrollend and absorbs atomically on scrollend', () => {
    vi.useFakeTimers()
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 400)
    // Preserve an existing CSS/inline margin-top baseline (like virtual ChatList spacer)
    scroller.content.style.marginTop = '4px'

    // 1. Idle (no touch scroll): applies synchronously, does not defer
    touchScroll.shiftScroll(scroller.el, 100)
    expect(scroller.top).toBe(500)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('4px')
    expect(scroller.scrollByCalls).toBe(1)

    // 2. Confirmed touch scroll -> momentum: positive shifts defer synchronously via negative margin-top
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(460)
    touch('touchend', scroller.el, [])
    scroller.scroll(420)

    touchScroll.shiftScroll(scroller.el, 1200)
    expect(scroller.scrollByCalls).toBe(1) // no scrollTop/scrollBy write -> momentum stays unbroken
    expect(scroller.top).toBe(420)
    expect(touchScroll.pendingShift(scroller.el)).toBe(1200)
    expect(scroller.content.style.marginTop).toBe('-1196px')

    // Consecutive positive shift accumulates without touching scrollTop
    touchScroll.shiftScroll(scroller.el, 300)
    expect(scroller.scrollByCalls).toBe(1)
    expect(touchScroll.pendingShift(scroller.el)).toBe(1500)
    expect(scroller.content.style.marginTop).toBe('-1496px')

    // Partial negative correction reduces pending while keeping margin-top negative (no blank hole)
    touchScroll.shiftScroll(scroller.el, -100)
    expect(scroller.scrollByCalls).toBe(1)
    expect(touchScroll.pendingShift(scroller.el)).toBe(1400)
    expect(scroller.content.style.marginTop).toBe('-1396px')

    // 150ms settle timer must NOT prematurely absorb while native scrollend is pending
    vi.advanceTimersByTime(300)
    expect(touchScroll.pendingShift(scroller.el)).toBe(1400)
    expect(scroller.scrollByCalls).toBe(1)

    // Native scrollend absorbs atomically: restores margin-top AND performs safe WebKit scrollBy
    scroller.el.dispatchEvent(new Event('scrollend'))
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('4px')
    expect(scroller.top).toBe(1820)
    expect(scroller.scrollByCalls).toBe(2)
    expect(scroller.overflowDuringScrollBy.at(-1)).toEqual({
      value: 'hidden',
      priority: 'important',
      delta: 1400,
    })

    wrapper.unmount()
  })

  it('never defers negative shrinkage or edge/bounce shifts, preventing top blank holes', () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 500)

    // Negative shift with no pending shift during touch scroll -> immediate WebKit-safe write
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(460)
    touchScroll.shiftScroll(scroller.el, -80)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(380)

    // Negative shift larger than current positive pending -> immediately restores margin and applies net negative shift
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(340)
    touchScroll.shiftScroll(scroller.el, 50)
    expect(touchScroll.pendingShift(scroller.el)).toBe(50)
    expect(scroller.content.style.marginTop).toBe('-50px')
    touchScroll.shiftScroll(scroller.el, -120)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(270)

    // Physical top (scrollTop <= 0.5) -> positive shift applies synchronously (no deferral)
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(0)
    touchScroll.shiftScroll(scroller.el, 1200)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1200)

    // Bottom overscroll bounce -> positive shift applies synchronously (no deferral)
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 460 }])
    scroller.scroll(19_420) // > maxTop 19_400 + 1
    touchScroll.shiftScroll(scroller.el, 200)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')

    wrapper.unmount()
  })

  it('immediately absorbs deferred shift on physical top, touchcancel, and zero-displacement tap', () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 300)

    // 1. Reaching physical scrollTop <= 0.5 immediately absorbs to release prepended content above
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(220)
    touch('touchend', scroller.el, [])
    touchScroll.shiftScroll(scroller.el, 1200)
    expect(touchScroll.pendingShift(scroller.el)).toBe(1200)
    expect(scroller.content.style.marginTop).toBe('-1200px')

    // Momentum glides down to physical top 0 -> absorbs immediately!
    scroller.scroll(0)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1200)

    // 2. Zero-displacement tap (e.g. tapping to catch momentum) absorbs on touchend
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(1100)
    touch('touchend', scroller.el, [])
    touchScroll.shiftScroll(scroller.el, 800)
    expect(touchScroll.pendingShift(scroller.el)).toBe(800)
    touch('touchstart', scroller.el, [{ clientY: 400 }])
    touch('touchend', scroller.el, [])
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1900)

    // 3. touchcancel absorbs immediately
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 540 }])
    scroller.scroll(1800)
    touchScroll.shiftScroll(scroller.el, 600)
    expect(touchScroll.pendingShift(scroller.el)).toBe(600)
    touch('touchcancel', scroller.el, [])
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(2400)

    wrapper.unmount()
  })

  it('keeps tracking a scroller even when the touched virtual item is unmounted mid-scroll', () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 500)
    const child = document.createElement('div')
    scroller.content.append(child)

    touch('touchstart', child, [{ clientY: 500 }])
    touch('touchmove', child, [{ clientY: 540 }])
    scroller.scroll(420)
    // Simulate virtual list recycling removing the touched item from the DOM
    child.remove()

    touchScroll.shiftScroll(scroller.el, 900)
    expect(touchScroll.pendingShift(scroller.el)).toBe(900)
    expect(scroller.content.style.marginTop).toBe('-900px')

    touch('touchend', document, [])
    // Momentum continues and absorbs on scrollend
    expect(touchScroll.pendingShift(scroller.el)).toBe(900)
    scroller.el.dispatchEvent(new Event('scrollend'))
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.top).toBe(1320)

    wrapper.unmount()
  })

  it('does not record a fake pendingShift when a laid-out short container clamps scrollTop to 0', () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const el = document.createElement('div')
    const content = document.createElement('div')
    el.append(content)
    document.body.append(el)
    sized(el, { height: 240, client: 400 })
    let top = 0
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        const max = Math.max(0, el.scrollHeight - el.clientHeight)
        top = Math.min(Math.max(0, value), max)
      },
    })

    touch('touchstart', el, [{ clientY: 500 }])
    touchScroll.shiftScroll(el, 80)
    expect(top).toBe(0)
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    touch('touchend', el, [])
    wrapper.unmount()
  })

  it('keeps active touch deferral working after a mid-drag negative shrinkage and ignores stale scrollend while touching', () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 500)

    touch('touchstart', scroller.el, [{ clientY: 200 }])
    touch('touchmove', scroller.el, [{ clientY: 260 }])
    scroller.scroll(460)

    // Mid-drag negative shrinkage writes synchronously and may emit a programmatic scrollend while touching
    touchScroll.shiftScroll(scroller.el, -40)
    expect(scroller.top).toBe(420)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    scroller.el.dispatchEvent(new Event('scrollend'))

    // Positive prepend later in the same active drag still defers via negative margin-top
    touchScroll.shiftScroll(scroller.el, 800)
    expect(scroller.top).toBe(420)
    expect(touchScroll.pendingShift(scroller.el)).toBe(800)
    expect(scroller.content.style.marginTop).toBe('-800px')

    // Another mid-touch scrollend must not prematurely absorb while the finger is still down
    scroller.el.dispatchEvent(new Event('scrollend'))
    expect(touchScroll.pendingShift(scroller.el)).toBe(800)

    // Lifting the finger without further movement absorbs cleanly instead of stranding pending shift
    touch('touchend', scroller.el, [])
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1220)

    wrapper.unmount()
  })

  it('does not misclassify click/layout scroll after a zero-displacement tap as momentum', () => {
    vi.useFakeTimers()
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 500)
    const button = document.createElement('button')
    scroller.content.append(button)

    // 1. Untracked scroller: tap button without vertical move/scroll, then @click causes scroll within 150ms
    touch('touchstart', button, [{ clientX: 100, clientY: 200 }])
    touch('touchend', button, [])
    vi.advanceTimersByTime(20)
    scroller.scroll(460)

    touchScroll.shiftScroll(scroller.el, 300)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(760)

    // 2. Previously tracked scroller (pending === 0): tap without displacement, then layout scroll within 150ms
    touch('touchstart', scroller.el, [{ clientX: 100, clientY: 300 }])
    touch('touchmove', scroller.el, [{ clientX: 100, clientY: 340 }])
    scroller.scroll(720)
    touch('touchend', scroller.el, [])
    scroller.el.dispatchEvent(new Event('scrollend'))

    touch('touchstart', button, [{ clientX: 100, clientY: 200 }])
    touch('touchend', button, [])
    vi.advanceTimersByTime(30)
    scroller.scroll(680)

    touchScroll.shiftScroll(scroller.el, 240)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(920)

    // 3. Active scroller in momentum with pending === 0: tap to arrest, then @click scrolls within 150ms
    touch('touchstart', scroller.el, [{ clientX: 100, clientY: 300 }])
    touch('touchmove', scroller.el, [{ clientX: 100, clientY: 340 }])
    scroller.scroll(880)
    touch('touchend', scroller.el, [])

    touch('touchstart', button, [{ clientX: 100, clientY: 200 }])
    touch('touchend', button, [])
    vi.advanceTimersByTime(30)
    scroller.scroll(840)

    touchScroll.shiftScroll(scroller.el, 160)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1000)

    wrapper.unmount()
  })

  it('recovers lingering momentum and pending shifts if scrollend is lost, hidden, or fires on touch-down brake', () => {
    vi.useFakeTimers()
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const scroller = createScroller(20_000, 600, 500)

    // 1. Touch-down brake: momentum arrested by tap while brake frame fires scroll + scrollend during touching
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 550 }])
    scroller.scroll(460)
    touch('touchend', scroller.el, [])
    touchScroll.shiftScroll(scroller.el, 500)
    expect(touchScroll.pendingShift(scroller.el)).toBe(500)

    touch('touchstart', scroller.el, [{ clientY: 300 }])
    scroller.scroll(455) // brake frame
    scroller.el.dispatchEvent(new Event('scrollend')) // WebKit ends momentum during tap-to-stop
    touch('touchend', scroller.el, [])
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(955)
    // Subsequent idle shift must apply synchronously (momentum did not stay stuck true)
    touchScroll.shiftScroll(scroller.el, 100)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.top).toBe(1055)

    // 2. Lost scrollend: stays deferred across slow momentum frames, then recovers after prolonged silence
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 560 }])
    scroller.scroll(1000)
    touch('touchend', scroller.el, [])
    touchScroll.shiftScroll(scroller.el, 400)
    expect(touchScroll.pendingShift(scroller.el)).toBe(400)

    // Slow momentum frames reset the fallback window and are not interrupted
    const unrelated = createScroller(20_000, 600, 500)
    vi.advanceTimersByTime(400)
    scroller.scroll(980)
    vi.advanceTimersByTime(400)
    expect(touchScroll.pendingShift(scroller.el)).toBe(400)

    // Scrolling an unrelated scroller must not starve recovery of `scroller`
    unrelated.scroll(480)
    vi.advanceTimersByTime(450)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1380)
    touchScroll.shiftScroll(scroller.el, 120)
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.top).toBe(1500)

    // 3. Page backgrounding (visibilitychange -> hidden) absorbs immediately
    touch('touchstart', scroller.el, [{ clientY: 500 }])
    touch('touchmove', scroller.el, [{ clientY: 560 }])
    scroller.scroll(1440)
    touch('touchend', scroller.el, [])
    touchScroll.shiftScroll(scroller.el, 350)
    expect(touchScroll.pendingShift(scroller.el)).toBe(350)

    const vis = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try {
      document.dispatchEvent(new Event('visibilitychange'))
    } finally {
      if (vis) Object.defineProperty(document, 'visibilityState', vis)
      else delete (document as { visibilityState?: string }).visibilityState
    }
    expect(touchScroll.pendingShift(scroller.el)).toBe(0)
    expect(scroller.content.style.marginTop).toBe('')
    expect(scroller.top).toBe(1790)

    wrapper.unmount()
  })
})

describe('loading earlier items at the top', () => {
  it('keeps the first item in view when the list is at the very top', async () => {
    const { wrapper, items, el } = list()
    el.dispatchEvent(new Event('scroll'))
    items.value = [...make(-10, 10), ...items.value]
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(500)
    wrapper.unmount()
  })

  it('moves right away during a touch scroll on non-iOS hosts', async () => {
    mockHost('desktop')
    const { wrapper, items, el } = list()
    touch('touchstart', el)
    for (const top of [320, 300]) {
      el.scrollTop = top
      el.dispatchEvent(new Event('scroll'))
    }
    items.value = [...make(-10, 10), ...items.value]
    await nextTick()
    await nextTick()
    expect(el.scrollTop).toBe(800)
    el.scrollTop = 790
    el.dispatchEvent(new Event('scroll'))
    touch('touchend', el)
    expect(el.scrollTop).toBe(790)
    wrapper.unmount()
  })

  it('holds prepended height in negative margin-top during iOS momentum and absorbs on scrollend or physical top', async () => {
    mockHost('ios-scrollend')
    const { wrapper, items, el } = list()
    const spacer = wrapper.get('.dou-virtual-list__spacer').element as HTMLElement
    let top = 300
    let scrollByCalls = 0
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    el.scrollBy = ((options: ScrollToOptions) => {
      scrollByCalls++
      top += options.top ?? 0
    }) as typeof el.scrollBy
    const scrollTo = (value: number) => {
      top = value
      el.dispatchEvent(new Event('scroll'))
    }

    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 530 }])
    scrollTo(290)
    touch('touchend', el, [])
    scrollTo(270)

    items.value = [...make(-10, 10), ...items.value]
    await nextTick()
    await nextTick()

    // Positive prepend (+500px) deferred via negative margin-top (no transform, no scrollTop write)
    expect(top).toBe(270)
    expect(scrollByCalls).toBe(0)
    expect(spacer.style.marginTop).toBe('-500px')
    expect(spacer.style.transform).toBe('')

    // Momentum continues seamlessly, then absorbs atomically on scrollend
    scrollTo(240)
    el.dispatchEvent(new Event('scrollend'))
    await nextTick()
    expect(top).toBe(740)
    expect(spacer.style.marginTop).toBe('')
    expect(scrollByCalls).toBe(1)

    // Second prepend during momentum, then user glides all the way to physical scrollTop = 0:
    // absorbs immediately at physical top to unlock the newly loaded history above.
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    scrollTo(200)
    touch('touchend', el, [])
    items.value = [...make(-20, 10), ...items.value]
    await nextTick()
    await nextTick()
    expect(top).toBe(200)
    expect(spacer.style.marginTop).toBe('-500px')

    scrollTo(0)
    await nextTick()
    expect(top).toBe(500)
    expect(spacer.style.marginTop).toBe('')
    wrapper.unmount()
  })

  it('triggers topReached immediately on upward scroll in plain mode and anchors prepended messages', async () => {
    vi.useFakeTimers()
    mockHost('ios-scrollend')
    const messages = ref(['a', 'b'])
    const wrapper = mount(
      defineComponent({
        emits: ['topReached'],
        setup(_, { emit }) {
          return () =>
            h(
              DouChatList,
              { topThreshold: 200, onTopReached: () => emit('topReached') },
              {
                default: () => messages.value.map((text) => h('p', { key: text, id: text }, text)),
              },
            )
        },
      }),
      { attachTo: document.body },
    )
    const viewport = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement
    sized(viewport, { height: 1000, client: 300 })
    position(viewport, 500)
    viewport.dispatchEvent(new Event('scroll'))

    // Scroll upward into topThreshold (180 <= 200) during active touch -> emits immediately without 150ms settle
    touch('touchstart', viewport, [{ clientY: 400 }])
    touch('touchmove', viewport, [{ clientY: 460 }])
    viewport.scrollTop = 180
    viewport.dispatchEvent(new Event('scroll'))
    expect(wrapper.emitted('topReached')).toHaveLength(1)

    // Earlier messages arrive while still gliding in momentum -> held in negative margin-top
    touch('touchend', viewport, [])
    messages.value = ['y', 'z', 'a', 'b']
    await nextTick()
    const a = content.querySelector('#a')!
    a.getBoundingClientRect = () => ({ top: 240 }) as DOMRect
    resizeAll()
    expect(viewport.scrollTop).toBe(180)
    expect(content.style.marginTop).toBe('-240px')
    expect(content.style.transform).toBe('')

    // Native scrollend absorbs atomically
    viewport.dispatchEvent(new Event('scrollend'))
    expect(viewport.scrollTop).toBe(420)
    expect(content.style.marginTop).toBe('')
    wrapper.unmount()
  })

  it('keeps the anchor and avoids duplicate topReached during iOS momentum prepend in virtual mode', async () => {
    mockHost('ios-scrollend')
    const items = ref(make(40, 60))
    const wrapper = mount(
      defineComponent({
        emits: ['topReached'],
        setup(_, { emit }) {
          return () =>
            h(
              DouChatList,
              {
                items: items.value,
                itemKey: 'id',
                estimateSize: 120,
                topThreshold: 320,
                onTopReached: () => emit('topReached'),
              },
              {
                item: ({ item }: { item: { id: number } }) =>
                  h('div', { 'data-id': item.id }, `#${item.id}`),
              },
            )
        },
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-virtual-list').element as HTMLElement
    const spacer = wrapper.get('.dou-virtual-list__spacer').element as HTMLElement
    let logicalHeight = 7200
    let top = 600
    Object.defineProperties(el, {
      scrollHeight: {
        configurable: true,
        get: () => {
          const marginTop = Number.parseFloat(spacer.style.marginTop || '0') || 0
          return Math.max(480, logicalHeight + Math.min(0, marginTop))
        },
      },
      clientHeight: { configurable: true, get: () => 480 },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = value
        },
      },
    })
    const scrollTo = (value: number) => {
      top = value
      el.dispatchEvent(new Event('scroll'))
    }

    // Start away from top, then fling upward into topThreshold
    scrollTo(600)
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 560 }])
    scrollTo(280)
    expect(wrapper.emitted('topReached')).toHaveLength(1)

    // Momentum continues; 40 older messages arrive (+4800px) before hitting physical 0
    touch('touchend', el, [])
    scrollTo(240)
    logicalHeight += 4800
    items.value = [...make(0, 40), ...items.value]
    await nextTick()
    await nextTick()

    // Anchor stays on item 42, negative margin-top holds +4800px without touching scrollTop
    expect(top).toBe(240)
    expect(spacer.style.marginTop).toBe('-4800px')
    expect(spacer.style.transform).toBe('')
    expect(wrapper.find('[data-id="0"]').exists()).toBe(false)
    expect(wrapper.find('[data-id="42"]').exists()).toBe(true)

    // Momentum glides to physical top 0 -> absorbs immediately to 4800, no duplicate topReached
    scrollTo(0)
    await nextTick()
    expect(top).toBe(4800)
    expect(spacer.style.marginTop).toBe('')
    expect(wrapper.emitted('topReached')).toHaveLength(1)
    wrapper.unmount()
  })

  it('syncs virtual list scrollTop with ResizeObserver height growth and handles shrinkage synchronously on iOS', async () => {
    mockHost('ios-scrollend')
    const items = ref(make(0, 60))
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(
            DouVirtualList,
            { items: items.value, itemKey: 'id', estimateSize: 120, height: 480, overscan: 4 },
            { default: ({ item }: { item: { id: number } }) => h('div', `#${item.id}`) },
          ),
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-virtual-list').element as HTMLElement
    const spacer = wrapper.get('.dou-virtual-list__spacer').element as HTMLElement
    sized(el, { height: 20_000, client: 480 })
    let top = 5600
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })

    // Start near bottom (item 40..50 rendered), then drag up so item 36 enters overscan
    el.dispatchEvent(new Event('scroll'))
    await nextTick()

    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 560 }])
    top = 5480
    el.dispatchEvent(new Event('scroll'))
    await nextTick()

    const firstIndex = Number(
      wrapper.findAll('.dou-virtual-list__item')[0]!.attributes('data-index'),
    )
    for (const node of wrapper.findAll('.dou-virtual-list__item')) {
      const idx = Number(node.attributes('data-index'))
      Object.defineProperty(node.element, 'offsetHeight', {
        configurable: true,
        get: () => (idx === firstIndex ? 320 : 120),
      })
    }
    // Above-viewport item measures taller (+200px) during iOS touch scroll -> deferred via negative margin-top
    resizeAll()
    await nextTick()

    expect(top).toBe(5480)
    expect(spacer.style.marginTop).toBe('-200px')
    expect(spacer.style.transform).toBe('')
    // Logical scrollTop stayed in sync so an earlier item is NOT cascade-mounted
    const duringIndices = wrapper
      .findAll('.dou-virtual-list__item')
      .map((node) => Number(node.attributes('data-index')))
    expect(duringIndices[0]).toBe(firstIndex)

    // Native scrollend absorbs the +200px shift atomically
    touch('touchend', el, [])
    el.dispatchEvent(new Event('scrollend'))
    await nextTick()
    expect(top).toBe(5680)
    expect(spacer.style.marginTop).toBe('')

    // Above-viewport item measures SHORTER (-60px) during iOS touch scroll -> compensated synchronously, no blank hole
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    top = 5620
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    for (const node of wrapper.findAll('.dou-virtual-list__item')) {
      const idx = Number(node.attributes('data-index'))
      Object.defineProperty(node.element, 'offsetHeight', {
        configurable: true,
        get: () => (idx === firstIndex ? 260 : 120),
      })
    }
    resizeAll()
    await nextTick()
    expect(spacer.style.marginTop).toBe('')
    expect(top).toBe(5560)

    wrapper.unmount()
  })

  it('absorbs deferred shift in DouVirtualList scrollTo and scrollToIndex', async () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const listRef = ref<{
      scrollTo: (offset: number) => void
      scrollToIndex: (index: number, align?: 'start' | 'center' | 'end' | 'nearest') => void
      el: () => HTMLElement | null
    }>()
    const items = ref(make(0, 60))
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () =>
            h(
              DouVirtualList,
              {
                ref: listRef,
                items: items.value,
                itemKey: 'id',
                estimateSize: 50,
                height: 200,
              },
              { default: ({ item }: { item: { text: string } }) => h('div', item.text) },
            )
        },
      }),
      { attachTo: document.body },
    )
    const el = listRef.value!.el()!
    const spacer = wrapper.get('.dou-virtual-list__spacer').element as HTMLElement
    sized(el, { height: 5000, client: 200 })
    position(el, 300)

    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    el.dispatchEvent(new Event('scroll'))
    touchScroll.shiftScroll(el, 400)
    expect(touchScroll.pendingShift(el)).toBe(400)
    expect(spacer.style.marginTop).toBe('-400px')

    // Explicit scrollToIndex with align='nearest' on an already-visible item still absorbs the shift
    listRef.value!.scrollToIndex(15, 'nearest')
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(spacer.style.marginTop).toBe('')
    expect(el.scrollTop).toBe(700)

    // Explicit scrollTo absorbs before jumping to offset
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    el.scrollTop = 650
    el.dispatchEvent(new Event('scroll'))
    touchScroll.shiftScroll(el, 300)
    expect(touchScroll.pendingShift(el)).toBe(300)
    listRef.value!.scrollTo(1200)
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(spacer.style.marginTop).toBe('')
    expect(el.scrollTop).toBe(1200)
    wrapper.unmount()
  })

  it('clears pendingShift and restores margin-top in DouChatList follow() before auto-scrolling to bottom', async () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h(DouChatList, null, { default: () => h('p', '消息') })
        },
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement
    let logicalHeight = 2000
    let top = 1600
    Object.defineProperties(el, {
      scrollHeight: {
        configurable: true,
        get: () => {
          const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
          return Math.max(400, logicalHeight + Math.min(0, marginTop))
        },
      },
      clientHeight: { configurable: true, get: () => 400 },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = value
        },
      },
    })

    // Start at bottom (following = true), touch scroll starts on document so viewport is not held by touchingViewport
    el.dispatchEvent(new Event('scroll'))
    touch('touchstart', document, [{ clientY: 500 }])
    touch('touchmove', document, [{ clientY: 540 }])
    logicalHeight = 2150
    touchScroll.shiftScroll(el, 150)
    expect(touchScroll.pendingShift(el)).toBe(150)
    expect(content.style.marginTop).toBe('-150px')

    // New content grows while following = true -> follow() clears pendingShift & restores margin-top before scrolling
    logicalHeight = 2200
    resizeAll()
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(top).toBe(2200)

    touch('touchend', document, [])
    wrapper.unmount()
  })

  it('absorbs pendingShift in DouChatList scrollToBottom and scrollToMessage(element)', async () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const chatRef = ref<{
      scrollToBottom: (behavior?: ScrollBehavior) => void
      scrollToMessage: (target: Element, align?: 'start' | 'center' | 'end' | 'nearest') => void
    }>()
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () =>
            h(
              DouChatList,
              { ref: chatRef },
              {
                default: () => [h('p', { id: 'msg-a' }, 'A'), h('p', { id: 'msg-b' }, 'B')],
              },
            )
        },
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement
    const target = wrapper.get('#msg-b').element as HTMLElement
    const logicalHeight = 5000
    let top = 100
    Object.defineProperties(el, {
      scrollHeight: {
        configurable: true,
        get: () => {
          const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
          return Math.max(400, logicalHeight + Math.min(0, marginTop))
        },
      },
      clientHeight: { configurable: true, get: () => 400 },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = value
        },
      },
    })
    el.scrollTo = ((options: ScrollToOptions) => {
      top = options.top ?? top
    }) as typeof el.scrollTo

    // Create a deferred positive shift of +600px: content has margin-top: -600px
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    el.dispatchEvent(new Event('scroll'))
    touchScroll.shiftScroll(el, 600)
    expect(touchScroll.pendingShift(el)).toBe(600)
    expect(content.style.marginTop).toBe('-600px')

    // Layout offset of #msg-b is 1000px (height 50px).
    // Visual top = 1000 - top + marginTop = 1000 - 100 - 600 = 300px (and stays 300px after absorb!).
    el.getBoundingClientRect = () =>
      ({ top: 0, bottom: 400, height: 400, left: 0, right: 400, width: 400 }) as DOMRect
    target.getBoundingClientRect = () => {
      const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
      const visualTop = 1000 - top + marginTop
      return {
        top: visualTop,
        bottom: visualTop + 50,
        height: 50,
        left: 0,
        right: 400,
        width: 400,
      } as DOMRect
    }

    // 1. align = 'nearest' when already visible: absorbs +600 and stays at 700
    chatRef.value!.scrollToMessage(target, 'nearest')
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(top).toBe(700)

    // 2. align = 'start' with another deferred +500px: absorbs +500, then lands at 1000
    top = 100
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    el.dispatchEvent(new Event('scroll'))
    touchScroll.shiftScroll(el, 500)
    expect(touchScroll.pendingShift(el)).toBe(500)
    chatRef.value!.scrollToMessage(target, 'start')
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(top).toBe(1000)

    // 3. scrollToBottom absorbs deferred shift before scrolling to full un-shifted scrollHeight
    top = 200
    touch('touchstart', el, [{ clientY: 500 }])
    touch('touchmove', el, [{ clientY: 540 }])
    el.dispatchEvent(new Event('scroll'))
    touchScroll.shiftScroll(el, 400)
    expect(touchScroll.pendingShift(el)).toBe(400)
    chatRef.value!.scrollToBottom('smooth')
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(top).toBe(5000)

    wrapper.unmount()
  })

  it('does not re-enter deferred momentum mode on programmatic scroll echoes after absorbShift', () => {
    mockHost('ios-scrollend')
    let touchScroll!: ReturnType<typeof useTouchScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          touchScroll = useTouchScroll()
          return () => h('div')
        },
      }),
      { attachTo: document.body },
    )
    const { el, content } = createScroller(4000, 400, 800)

    touch('touchstart', el, [{ clientY: 400 }])
    touch('touchmove', el, [{ clientY: 440 }])
    el.scrollTop = 760
    el.dispatchEvent(new Event('scroll'))
    touch('touchend', el, [])

    touchScroll.shiftScroll(el, 200)
    expect(touchScroll.pendingShift(el)).toBe(200)

    // Explicit navigation absorbs shift and jumps to a new position during the same touch generation
    touchScroll.absorbShift(el)
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(el.scrollTop).toBe(960)
    el.scrollTop = 1500
    el.dispatchEvent(new Event('scroll'))

    // A later positive shift in the same generation must apply synchronously, not get stuck deferred
    touchScroll.shiftScroll(el, 100)
    expect(touchScroll.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(el.scrollTop).toBe(1600)

    wrapper.unmount()
  })
})

describe('right to left', () => {
  it('reads and follows positions in the browser’s own terms', () => {
    const a = document.createElement('div')
    const b = document.createElement('div')
    for (const el of [a, b]) {
      el.style.direction = 'rtl'
      document.body.append(el)
      sized(el, { width: 1000 })
      position(el)
    }
    a.scrollLeft = -300
    expect(scrollPositionOf(a).left).toBe(-300)
    a.scrollLeft = 20
    expect(scrollPositionOf(a).left).toBe(0)
    a.scrollLeft = -950
    expect(scrollPositionOf(a).left).toBe(-900)
    a.scrollLeft = -300
    createScrollLink('x').follow(a, b)
    expect(b.scrollLeft).toBe(-300)
  })
})

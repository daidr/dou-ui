import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick, ref, shallowRef } from 'vue'
import { resolveCalendar } from '../core/calendar'
import type { GanttScale } from '../core/scale'
import { parseTime, toTimestamp, type GanttTime } from '../core/time'
import { ganttLocales } from '../locale'
import { lockSelection, markerSpanOf, useTimeAxis } from '../time-axis'
import type { GanttViewport } from '../types'

/**
 * A timeline that scrolls like one on iOS: while a finger is down, or the
 * momentum and the bounce at the end go on, positions written to it are
 * dropped, and it reports positions past either end.
 */
function iosScroller(total: () => number, width = 800) {
  const el = document.createElement('div')
  const state = { left: 0, dropWrites: false }
  Object.defineProperties(el, {
    clientWidth: { get: () => width },
    scrollWidth: { get: () => Math.max(total(), width) },
    scrollLeft: {
      get: () => state.left,
      set: (value: number) => {
        if (!state.dropWrites)
          state.left = Math.min(Math.max(value, 0), Math.max(0, total() - width))
      },
    },
  })
  return { el, state }
}

/** A timeline on a touch screen, or with `coarse` false, one with a mouse. */
function setup(
  scale: GanttScale = 'day',
  coarse = true,
  options?: { follow?: boolean; today?: boolean },
) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse, media: query }))
  let axis!: ReturnType<typeof useTimeAxis>
  const { el, state } = iosScroller(() => axis?.totalWidth.value ?? 0)
  document.body.append(el)
  const content = ref({ start: parseTime('2026-03-02')!.at, end: parseTime('2026-03-20')!.at })
  const follow = ref(options?.follow ?? false)
  const scaleRef = ref<GanttScale | undefined>(scale)
  const wrapper = mount(
    defineComponent({
      setup() {
        axis = useTimeAxis({
          chart: shallowRef(el),
          tableBody: shallowRef(null),
          viewWidth: ref(800),
          scale: scaleRef,
          follow,
          range: () => undefined,
          today: () => options?.today ?? false,
          weekStart: computed(() => 1),
          calendar: computed(() => resolveCalendar()),
          messages: computed(() => ganttLocales['zh-CN']!),
          content: computed(() => content.value),
          fitWidth: () => 800,
        })
        return () => null
      },
    }),
    { attachTo: document.body },
  )
  /** The user moves the timeline to `left`, as the browser reports it. */
  const scroll = async (left: number) => {
    state.left = left
    axis.onChartScroll()
    await nextTick()
  }
  /** The time at the left edge of what's drawn. */
  const shownStart = () => axis.origin.value + axis.scrollLeft.value / axis.ppm.value
  return { wrapper, axis, state, scroll, shownStart, el, content, follow, scaleRef }
}

const touch = (type: string) =>
  document.dispatchEvent(
    Object.assign(new Event(type, { bubbles: true }), {
      touches: type === 'touchstart' ? [{}] : [],
    }),
  )

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('time axis on iOS', () => {
  it('leaves room before the view for a run of swipes', async () => {
    vi.useFakeTimers()
    const { wrapper, axis, state, scroll, shownStart } = setup()
    await nextTick()
    const origin = axis.origin.value
    const room = axis.scrollLeft.value
    expect(room).toBeGreaterThanOrEqual(300 * 800 - 800)
    // swipe back two hundred screens in a run of swipes that never lets the
    // momentum stop; writes are dropped meanwhile
    state.dropWrites = true
    let left = room
    for (let swipe = 0; swipe < 100; swipe++) {
      touch('touchstart')
      for (let i = 0; i < 4; i++) await scroll((left -= 400))
      touch('touchend')
      await scroll((left -= 400))
    }
    // the start never came near, and nothing moved under the finger
    expect(axis.origin.value).toBe(origin)
    expect(axis.scrollLeft.value).toBeGreaterThan(40 * 800)
    const at = shownStart()
    // once the scroll is over, the room is made up again and the view stays put
    state.dropWrites = false
    vi.advanceTimersByTime(200)
    await nextTick()
    expect(axis.origin.value).toBeLessThan(origin)
    expect(shownStart()).toBeCloseTo(at, 3)
    expect(axis.scrollLeft.value).toBeGreaterThanOrEqual(300 * 800 - 800)
    vi.useRealTimers()
    wrapper.unmount()
  })

  it('leaves the same room at the year scale', async () => {
    const { wrapper, axis, state, scroll } = setup('year')
    await nextTick()
    const origin = axis.origin.value
    const room = axis.scrollLeft.value
    expect(room).toBeGreaterThanOrEqual(300 * 800 - 800)
    state.dropWrites = true
    let left = room
    for (let swipe = 0; swipe < 100; swipe++) {
      touch('touchstart')
      for (let i = 0; i < 4; i++) await scroll((left -= 400))
      touch('touchend')
      await scroll((left -= 400))
    }
    expect(axis.origin.value).toBe(origin)
    expect(axis.scrollLeft.value).toBeGreaterThan(40 * 800)
    wrapper.unmount()
  })

  it('adds time after the end as you scroll, finger down or not', async () => {
    const { wrapper, axis, state, scroll } = setup()
    await nextTick()
    const origin = axis.origin.value
    touch('touchstart')
    state.dropWrites = true
    let left = axis.scrollLeft.value
    const end = axis.totalWidth.value
    // forty screens on, without ever reaching the end
    for (let i = 0; i < 80; i++) {
      await scroll((left += 400))
      // always a few screens ahead
      expect(axis.totalWidth.value - left - 800).toBeGreaterThanOrEqual(3 * 800)
    }
    expect(axis.totalWidth.value).toBeGreaterThan(end)
    expect(axis.origin.value).toBe(origin)
    touch('touchend')
    wrapper.unmount()
  })

  it('keeps the view in place when content comes in earlier during a touch scroll', async () => {
    vi.useFakeTimers()
    const { wrapper, axis, state, scroll, shownStart, content } = setup()
    await nextTick()
    const origin = axis.origin.value
    touch('touchstart')
    state.dropWrites = true
    await scroll(axis.scrollLeft.value - 400)
    const at = shownStart()
    // a task a year earlier comes in, as from someone else editing the plan
    content.value = { ...content.value, start: content.value.start - 365 * 24 * 60 }
    await nextTick()
    await scroll(axis.scrollLeft.value - 400)
    expect(axis.origin.value).toBe(origin)
    expect(shownStart()).toBeCloseTo(at - 400 / axis.ppm.value, 3)
    touch('touchend')
    const rest = shownStart()
    // once the scroll is over, the start moves out and the view stays put
    state.dropWrites = false
    vi.advanceTimersByTime(200)
    await nextTick()
    expect(axis.origin.value).toBeLessThan(origin - 300 * 24 * 60)
    expect(shownStart()).toBeCloseTo(rest, 3)
    vi.useRealTimers()
    wrapper.unmount()
  })

  it('keeps little room with a mouse, made up right away near the start', async () => {
    const { wrapper, axis, scroll, shownStart } = setup('day', false)
    await nextTick()
    // a few screens, so the scrollbar thumb still shows where the view is
    expect(axis.scrollLeft.value).toBeLessThan(5 * 800)
    await nextTick()
    const origin = axis.origin.value
    await scroll(100)
    await nextTick()
    expect(axis.origin.value).toBeLessThan(origin)
    expect(shownStart()).toBeCloseTo(origin + 100 / axis.ppm.value, 3)
    // a bounce at the start on a trackpad waits for the bounce to end
    const next = axis.origin.value
    await scroll(-40)
    expect(axis.origin.value).toBe(next)
    wrapper.unmount()
  })
})

describe('live monitoring time axis', () => {
  it('follows current time at 1s granularity and keeps now anchored near the right edge', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 2, 5, 15, 0, 0))
    const { wrapper, axis, follow } = setup('second', false, { follow: true, today: true })
    await nextTick()

    // followMargin = min(80, round(800 * 0.12)) = 80 => anchor at 720px from left edge
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(720, 0)
    const beforeLeft = axis.scrollLeft.value

    // advance 10 seconds: at second scale (432_000 px/day = 5 px/s), scrollLeft advances ~50px
    vi.advanceTimersByTime(10_000)
    await nextTick()
    expect(follow.value).toBe(true)
    expect(axis.scrollLeft.value - beforeLeft).toBeGreaterThanOrEqual(45)
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(720, 0)

    // zooming while following keeps follow active and now pinned at the anchor
    axis.zoomOut()
    await nextTick()
    expect(follow.value).toBe(true)
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(720, 0)
    wrapper.unmount()
  })

  it('detaches follow on horizontal scroll/wheel/drag or scrollToDate, but not on vertical wheel', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 2, 5, 15, 0, 0))
    const { wrapper, axis, follow, scroll } = setup('minute', false, { follow: true, today: true })
    await nextTick()

    // vertical wheel keeps follow active
    axis.onWheel(new WheelEvent('wheel', { deltaY: 120, deltaX: 0 }))
    expect(follow.value).toBe(true)

    // horizontal wheel detaches follow
    axis.onWheel(new WheelEvent('wheel', { deltaX: -60, deltaY: 0 }))
    expect(follow.value).toBe(false)

    // re-enable follow, then shift+wheel detaches follow
    follow.value = true
    await nextTick()
    axis.onWheel(Object.assign(new WheelEvent('wheel', { deltaY: 60 }), { shiftKey: true }))
    expect(follow.value).toBe(false)

    // re-enable follow, then manual horizontal scroll detaches follow
    follow.value = true
    await nextTick()
    await scroll(axis.scrollLeft.value - 120)
    expect(follow.value).toBe(false)

    // re-enable follow, then scrollToDate detaches follow
    follow.value = true
    await nextTick()
    axis.scrollToDate('2026-03-05 14:30')
    expect(follow.value).toBe(false)

    // scrollToToday while following keeps follow on and aligns now to the right anchor
    follow.value = true
    await nextTick()
    axis.scrollToToday()
    await nextTick()
    expect(follow.value).toBe(true)
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(720, 0)
    wrapper.unmount()
  })

  it('fits an explicit sub-hour window and preserves follow when trailing now', async () => {
    vi.useFakeTimers()
    const nowTs = new Date(2026, 2, 5, 15, 0, 0).getTime()
    vi.setSystemTime(nowTs)
    const { wrapper, axis, follow, scaleRef } = setup('hour', false, {
      follow: true,
      today: true,
    })
    await nextTick()

    // 15-minute trailing window while following => switches to minute scale and stays following
    axis.fit([nowTs - 15 * 60_000, nowTs])
    await nextTick()
    expect(scaleRef.value).toBe('minute')
    expect(follow.value).toBe(true)
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(720, 0)

    // historical 2-minute window => switches to second scale and detaches follow
    axis.fit(['2026-03-05 12:00:00', '2026-03-05 12:02:00'])
    await nextTick()
    expect(scaleRef.value).toBe('second')
    expect(follow.value).toBe(false)
    wrapper.unmount()
  })

  it('pans horizontally by pointer drag and clamps second-scale totalWidth safely', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 2, 5, 15, 0, 0))
    const { wrapper, axis, follow, el } = setup('second', false, { follow: true, today: true })
    await nextTick()
    expect(axis.totalWidth.value).toBeLessThanOrEqual(8_100_000)

    const beforeLeft = axis.scrollLeft.value
    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerType: 'mouse',
        clientX: 400,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerType: 'mouse',
        clientX: 520,
      }),
    )
    expect(axis.panning.value).toBe(true)
    expect(axis.wasPanned()).toBe(true)
    expect(follow.value).toBe(false)
    expect(axis.scrollLeft.value).toBe(beforeLeft - 120)

    window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', clientX: 520 }))
    expect(axis.panning.value).toBe(false)
    vi.advanceTimersByTime(10)
    expect(axis.wasPanned()).toBe(false)

    // clicks on interactive descendants (e.g. marker buttons) do not start a pan
    const btn = document.createElement('button')
    el.append(btn)
    const down = new PointerEvent('pointerdown', {
      button: 0,
      pointerType: 'mouse',
      clientX: 400,
    })
    Object.defineProperty(down, 'target', { value: btn })
    axis.startPan(down)
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 480 }))
    expect(axis.panning.value).toBe(false)
    wrapper.unmount()
  })

  it('keeps truncated extent anchored during touch and pinch-zoom at second scale', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 2, 5, 15, 0, 0))
    const { wrapper, axis } = setup('second', true, { follow: true, today: true })
    await nextTick()

    const beforeStart = axis.extent.value.start
    expect(axis.todayX.value).not.toBeNull()
    expect(axis.now.value).toBeGreaterThanOrEqual(beforeStart)
    expect(axis.now.value).toBeLessThanOrEqual(axis.extent.value.end)

    // starting a touch must lock the truncated extent start, not revert to freeStart (Mar 2)
    touch('touchstart')
    await nextTick()
    expect(axis.extent.value.start).toBe(beforeStart)
    expect(axis.todayX.value).not.toBeNull()
    expect(axis.now.value).toBeGreaterThanOrEqual(axis.extent.value.start)
    expect(axis.now.value).toBeLessThanOrEqual(axis.extent.value.end)

    // zooming while touch is active re-locks to the new truncated extent around now
    axis.zoomTo(8_640_000)
    await nextTick()
    expect(axis.todayX.value).not.toBeNull()
    expect(axis.now.value).toBeGreaterThanOrEqual(axis.extent.value.start)
    expect(axis.now.value).toBeLessThanOrEqual(axis.extent.value.end)
    expect(axis.totalWidth.value).toBeLessThanOrEqual(8_200_000)

    touch('touchend')
    vi.advanceTimersByTime(200)
    await nextTick()
    wrapper.unmount()
  })

  it('fits an explicit non-aligned range symmetrically without clipping the right edge', async () => {
    const { wrapper, axis, shownStart } = setup('minute', false)
    await nextTick()

    const start = parseTime('2026-03-05 12:00:05')!.at
    const end = parseTime('2026-03-05 12:02:05')!.at
    axis.fit(['2026-03-05 12:00:05', '2026-03-05 12:02:05'])
    await nextTick()

    const leftPad = (start - shownStart()) * axis.ppm.value
    const rightPad = 800 - (end - shownStart()) * axis.ppm.value
    expect(leftPad).toBeCloseTo(16, 0)
    expect(rightPad).toBeCloseTo(16, 0)
    wrapper.unmount()
  })

  it('does not let later fitWhenSized calls overwrite an explicit fit([start, end])', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))
    let axis!: ReturnType<typeof useTimeAxis>
    const viewWidth = ref(0)
    let fitW = 0
    const { el } = iosScroller(() => axis?.totalWidth.value ?? 0, 800)
    document.body.append(el)
    const content = ref({ start: parseTime('2026-03-01')!.at, end: parseTime('2026-03-31')!.at })
    const scaleRef = ref<GanttScale | undefined>(undefined)
    const wrapper = mount(
      defineComponent({
        setup() {
          axis = useTimeAxis({
            chart: shallowRef(el),
            tableBody: shallowRef(null),
            viewWidth,
            scale: scaleRef,
            range: () => undefined,
            today: () => false,
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar()),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => content.value),
            fitWidth: () => fitW,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()

    // queued before layout width is known
    axis.fit(['2026-03-05 12:00:00', '2026-03-05 12:10:00'])
    fitW = 800
    viewWidth.value = 800
    axis.fitWhenSized()
    await nextTick()
    const fittedDayWidth = axis.dayWidth.value
    expect(scaleRef.value).toBe('minute')

    // subsequent resize must not trigger a fallback fit() that zooms out to the whole month
    fitW = 960
    viewWidth.value = 960
    axis.fitWhenSized()
    await nextTick()
    expect(axis.dayWidth.value).toBe(fittedDayWidth)
    expect(scaleRef.value).toBe('minute')

    // explicit fit while already sized must also clear fitPending
    axis.fit(['2026-03-05 12:00:00', '2026-03-05 12:01:00'])
    await nextTick()
    const secondDayWidth = axis.dayWidth.value
    expect(scaleRef.value).toBe('second')
    fitW = 1024
    viewWidth.value = 1024
    axis.fitWhenSized()
    await nextTick()
    expect(axis.dayWidth.value).toBe(secondDayWidth)
    wrapper.unmount()
  })

  it('supports external now clock, follow retention in fit(), pause without closing follow, and viewport sync', async () => {
    vi.useFakeTimers()
    // local clock intentionally differs by 30 minutes from serverNow
    vi.setSystemTime(new Date(2026, 4, 10, 14, 0, 0))
    const serverNow = ref<GanttTime>(new Date(2026, 4, 10, 14, 30, 0).getTime())
    const viewports: GanttViewport[] = []
    let axis!: ReturnType<typeof useTimeAxis>
    const { el } = iosScroller(() => axis?.totalWidth.value ?? 0, 800)
    document.body.append(el)
    const content = ref({
      start: parseTime(new Date(2026, 4, 10, 14, 0, 0).getTime())!.at,
      end: parseTime(new Date(2026, 4, 10, 14, 30, 0).getTime())!.at,
      timed: true,
    })
    const follow = ref(true)
    const scaleRef = ref<GanttScale | undefined>('minute')
    const wrapper = mount(
      defineComponent({
        setup() {
          axis = useTimeAxis({
            chart: shallowRef(el),
            tableBody: shallowRef(null),
            viewWidth: ref(800),
            scale: scaleRef,
            follow,
            range: () => undefined,
            today: () => true,
            now: () => serverNow.value,
            onViewportChange: (vp) => viewports.push(vp),
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar()),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => content.value),
            fitWidth: () => 800,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()

    expect(viewports.length).toBeGreaterThan(0)
    // external now drives todayX and coordinate round-trip
    const xNow = axis.timeToX(serverNow.value)!
    expect(axis.todayX.value).toBeCloseTo(xNow, 3)
    expect(axis.xToTime(xNow)).toBeCloseTo(serverNow.value as number, -1)

    // fitting [serverNow - 10m, serverNow] keeps follow=true despite 30m clock skew vs Date.now()
    const endMs = serverNow.value as number
    axis.fit([endMs - 10 * 60_000, endMs])
    await nextTick()
    expect(follow.value).toBe(true)

    // advancing local timers does NOT move viewport when external now is paused (hover pause)
    const beforePause = axis.getViewport()
    const countBeforePause = viewports.length
    vi.advanceTimersByTime(5000)
    await nextTick()
    expect(follow.value).toBe(true)
    expect(axis.getViewport().start).toBe(beforePause.start)
    expect(viewports.length).toBe(countBeforePause)

    // advancing external now moves viewport and emits viewportChange while keeping follow=true
    serverNow.value = endMs + 2 * 60_000
    await nextTick()
    expect(follow.value).toBe(true)
    expect(axis.getViewport().end).toBeGreaterThan(beforePause.end)
    expect(viewports.length).toBeGreaterThan(countBeforePause)
    expect(toTimestamp(axis.now.value)).toBe(serverNow.value)

    wrapper.unmount()
  })

  it('locks and restores global selection and cursor safely across nested calls', () => {
    const docStyle = document.documentElement.style
    docStyle.userSelect = 'text'
    docStyle.cursor = 'default'
    const releaseA = lockSelection('grabbing')
    expect(docStyle.userSelect).toBe('none')
    expect(docStyle.cursor).toBe('grabbing')
    const blocked = new Event('selectstart', { cancelable: true })
    document.dispatchEvent(blocked)
    expect(blocked.defaultPrevented).toBe(true)

    const releaseB = lockSelection('col-resize')
    expect(docStyle.cursor).toBe('col-resize')
    releaseB()
    expect(docStyle.userSelect).toBe('none')

    releaseA()
    expect(docStyle.userSelect).toBe('text')
    expect(docStyle.cursor).toBe('default')
    const allowed = new Event('selectstart', { cancelable: true })
    document.dispatchEvent(allowed)
    expect(allowed.defaultPrevented).toBe(false)
    docStyle.userSelect = ''
    docStyle.cursor = ''
  })

  it('parses markerSpanOf intervals for date-only, datetime and Unix ms values', () => {
    expect(markerSpanOf('2026-03-02', undefined)).toBeNull()
    expect(markerSpanOf('2026-03-05', '2026-03-02')).toBeNull()
    const dateSpan = markerSpanOf('2026-03-02', '2026-03-04')
    expect(dateSpan).not.toBeNull()
    expect(dateSpan!.end - dateSpan!.start).toBe(3 * 1440)
    const t0 = new Date(2026, 4, 10, 14, 0, 0).getTime()
    const msSpan = markerSpanOf(t0, t0 + 90_000)
    expect(msSpan).not.toBeNull()
    expect(msSpan!.end - msSpan!.start).toBeCloseTo(1.5, 6)
  })

  it('keeps external lockSelection listeners intact and resets panning when startPan is interrupted', async () => {
    const { axis, wrapper, el } = setup('day', false)
    await nextTick()

    // 1. An active external lockSelection() must stay active after startPan finishes
    const releaseExternal = lockSelection('col-resize')
    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 200,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 200 }),
    )
    const stillBlocked = new Event('selectstart', { cancelable: true })
    document.dispatchEvent(stillBlocked)
    expect(stillBlocked.defaultPrevented).toBe(true)

    // Also verify after an active drag (> 3px) finishes while the external lock is held
    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 2,
        pointerType: 'mouse',
        clientX: 200,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 2, pointerType: 'mouse', clientX: 220 }),
    )
    expect(axis.panning.value).toBe(true)
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 2, pointerType: 'mouse', clientX: 220 }),
    )
    expect(axis.panning.value).toBe(false)
    const blockedAfterDrag = new Event('selectstart', { cancelable: true })
    document.dispatchEvent(blockedAfterDrag)
    expect(blockedAfterDrag.defaultPrevented).toBe(true)

    releaseExternal()
    const allowed = new Event('selectstart', { cancelable: true })
    document.dispatchEvent(allowed)
    expect(allowed.defaultPrevented).toBe(false)

    // 2. If pointerup is lost during an active pan and a new click starts, panning resets cleanly
    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 3,
        pointerType: 'mouse',
        clientX: 200,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 3, pointerType: 'mouse', clientX: 230 }),
    )
    expect(axis.panning.value).toBe(true)

    // Start a fresh click without pointerup for pointerId 3
    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 4,
        pointerType: 'mouse',
        clientX: 230,
      }),
    )
    expect(axis.panning.value).toBe(false)
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 4, pointerType: 'mouse', clientX: 231 }),
    )
    expect(axis.panning.value).toBe(false)

    wrapper.unmount()
    el.remove()
  })

  it('keeps timeWindow and viewport continuous when origin shifts left during drag pan or growBefore', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))
    // At minute scale (dayWidth = 21_600 => ppm = 15, viewWidth = 800, followAnchor = 720px = 48m,
    // roomBefore = 3200px = 213m20s): now = 20:21:21 puts freeStart target at 16:00:01 (origin = 16:00).
    // A 1px scroll nudge keeps follow=true (delta <= 2) while shifting viewStart to 19:33:16;
    // then dragging right out of follow runs watch(follow) -> keep(viewStart) and shifts origin left by 1h (900px).
    const nowTs = new Date(2026, 4, 10, 20, 21, 21).getTime()
    const viewports: GanttViewport[] = []
    const renderedWindows: { start: number; end: number; origin: number }[] = []
    let axis!: ReturnType<typeof useTimeAxis>
    const { el } = iosScroller(() => axis?.totalWidth.value ?? 0, 800)
    document.body.append(el)
    const content = ref({
      start: parseTime(nowTs - 35 * 60_000)!.at,
      end: parseTime(nowTs - 5 * 60_000)!.at,
      timed: true,
    })
    const follow = ref(true)
    const scaleRef = ref<GanttScale | undefined>('minute')
    const wrapper = mount(
      defineComponent({
        setup() {
          axis = useTimeAxis({
            chart: shallowRef(el),
            tableBody: shallowRef(null),
            viewWidth: ref(800),
            scale: scaleRef,
            follow,
            range: () => undefined,
            today: () => true,
            now: () => nowTs,
            onViewportChange: (vp) => viewports.push(vp),
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar(false)),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => content.value),
            fitWidth: () => 800,
          })
          return () => {
            // Read timeWindow during Vue's render phase (before flush:'post' scroll sync)
            renderedWindows.push({
              start: axis.timeWindow.value.start,
              end: axis.timeWindow.value.end,
              origin: axis.origin.value,
            })
            return null
          }
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()

    // 1px nudge keeps follow active while viewStart crosses just below the 15:00 alignment boundary
    el.scrollLeft = axis.scrollLeft.value - 1
    axis.onChartScroll()
    await nextTick()
    expect(follow.value).toBe(true)

    const initialOrigin = axis.origin.value
    const initialStart = axis.getViewport().start
    const visibleBarMid = parseTime(nowTs - 20 * 60_000)!.at
    viewports.length = 0
    renderedWindows.length = 0

    // Pan right by 250px: follow detaches -> keep(viewStart) shifts origin left by 1 hour (720px)
    const dragDistance = 250
    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 100,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 100 + dragDistance,
      }),
    )
    await nextTick()
    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 100 + dragDistance,
      }),
    )
    await nextTick()

    expect(follow.value).toBe(false)
    expect(axis.origin.value).toBe(initialOrigin - 60)

    const expectedStart = initialStart - (dragDistance / axis.ppm.value) * 60_000
    const expectedStartMin = parseTime(expectedStart)!.at
    // Intermediate render frame must never jump an hour into the past and drop visible bars
    for (const win of renderedWindows) {
      expect(win.start).toBeLessThan(visibleBarMid)
      expect(win.end).toBeGreaterThan(visibleBarMid)
      expect(win.start).toBeGreaterThan(expectedStartMin - 40)
    }
    // Emitted viewportChange events must never dip an hour into the past
    expect(viewports.length).toBeGreaterThan(0)
    for (const vp of viewports) {
      expect(Math.abs(vp.start - expectedStart)).toBeLessThan(2 * 60_000)
    }
    expect(Math.abs(axis.getViewport().start - expectedStart)).toBeLessThan(2 * 60_000)

    // Also verify growBefore() path: position just above 2 * viewWidth (1600px), then pan right 250px across it
    el.scrollLeft = 1700
    axis.onChartScroll()
    await nextTick()

    const originBeforeGrow = axis.origin.value
    const startBeforeGrow = axis.getViewport().start
    viewports.length = 0
    renderedWindows.length = 0

    axis.startPan(
      new PointerEvent('pointerdown', {
        button: 0,
        pointerId: 2,
        pointerType: 'mouse',
        clientX: 100,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 2,
        pointerType: 'mouse',
        clientX: 350,
      }),
    )
    await nextTick()
    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 2,
        pointerType: 'mouse',
        clientX: 350,
      }),
    )
    await nextTick()

    expect(axis.origin.value).toBeLessThan(originBeforeGrow)
    const expectedGrowStart = startBeforeGrow - (250 / axis.ppm.value) * 60_000
    const expectedGrowStartMin = parseTime(expectedGrowStart)!.at
    expect(viewports.length).toBeGreaterThan(0)
    for (const vp of viewports) {
      expect(Math.abs(vp.start - expectedGrowStart)).toBeLessThan(2 * 60_000)
    }
    for (const win of renderedWindows) {
      expect(win.start).toBeGreaterThan(expectedGrowStartMin - 40)
    }

    wrapper.unmount()
    el.remove()
  })

  it('uses measured chart width for followAnchor during onMounted fit([start, end]) before ResizeObserver fires', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))
    const nowTs = new Date(2026, 4, 10, 21, 0, 0).getTime()
    const viewWidth = ref(0)
    let axis!: ReturnType<typeof useTimeAxis>
    const { el } = iosScroller(() => axis?.totalWidth.value ?? 0, 1191)
    document.body.append(el)
    const content = ref({
      start: parseTime(nowTs - 50 * 60_000)!.at,
      end: parseTime(nowTs - 10 * 60_000)!.at,
      timed: true,
    })
    const follow = ref(true)
    const scaleRef = ref<GanttScale | undefined>('minute')
    const wrapper = mount(
      defineComponent({
        setup() {
          axis = useTimeAxis({
            chart: shallowRef(el),
            tableBody: shallowRef(null),
            viewWidth,
            scale: scaleRef,
            follow,
            range: () => undefined,
            today: () => true,
            now: () => nowTs,
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar(false)),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => content.value),
            fitWidth: () => viewWidth.value,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )

    // Parent onMounted calls fit([now - 1h, now]) while ResizeObserver has not reported viewWidth yet (0)
    axis.fit([nowTs - 3600_000, nowTs])
    await nextTick()

    // followAnchor for 1191px = 1191 - min(80, round(1191 * 0.12)) = 1111px
    const expectedAnchor = 1191 - Math.min(80, Math.round(1191 * 0.12))
    const expectedDayWidth = (expectedAnchor / 60) * 1440
    const initialDayWidth = axis.dayWidth.value
    expect(follow.value).toBe(true)
    expect(initialDayWidth).toBeCloseTo(expectedDayWidth, 3)
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(expectedAnchor, 0)

    // ResizeObserver later reports 1191px and user clicks "1h" calling fit([now - 1h, now]) again
    viewWidth.value = 1191
    axis.fitWhenSized()
    await nextTick()
    axis.fit([nowTs - 3600_000, nowTs])
    await nextTick()

    expect(axis.dayWidth.value).toBeCloseTo(initialDayWidth, 6)
    expect(axis.todayX.value! - axis.scrollLeft.value).toBeCloseTo(expectedAnchor, 0)

    wrapper.unmount()
    el.remove()
  })

  it('keeps pendingScrollSync active when scrollWidth is not yet scrollable on mount', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))
    const nowTs = new Date(2026, 4, 10, 21, 0, 0).getTime()
    const serverNow = ref(nowTs)
    const viewWidth = ref(0)
    const viewports: GanttViewport[] = []
    let axis!: ReturnType<typeof useTimeAxis>
    let clientW = 0
    let scrollable = false
    let left = 0
    const el = document.createElement('div')
    Object.defineProperties(el, {
      clientWidth: { get: () => clientW },
      scrollWidth: {
        get: () => (scrollable ? Math.max(axis?.totalWidth.value ?? 0, clientW) : clientW),
      },
      scrollLeft: {
        get: () => left,
        set: (value: number) => {
          const max = Math.max(0, el.scrollWidth - clientW)
          left = Math.min(Math.max(value, 0), max)
        },
      },
    })
    document.body.append(el)

    const follow = ref(true)
    const scaleRef = ref<GanttScale | undefined>('minute')
    const wrapper = mount(
      defineComponent({
        setup() {
          axis = useTimeAxis({
            chart: shallowRef(el),
            tableBody: shallowRef(null),
            viewWidth,
            scale: scaleRef,
            follow,
            range: () => undefined,
            today: () => true,
            now: () => serverNow.value,
            onViewportChange: (vp) => viewports.push(vp),
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar(false)),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => ({
              start: parseTime(nowTs - 30 * 60_000)!.at,
              end: parseTime(nowTs)!.at,
              timed: true,
            })),
            fitWidth: () => viewWidth.value,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()

    // Container starts zero-width and unscrollable: no viewportChange yet
    expect(viewports).toHaveLength(0)

    // Container gains clientWidth before inner canvas expands scrollWidth: still no scrollLeft: 0 glitch
    clientW = 1191
    viewWidth.value = 1191
    await nextTick()
    expect(viewports.length).toBeGreaterThan(0)
    for (const vp of viewports) {
      expect(vp.scrollLeft).toBeGreaterThan(0)
      expect(vp.start).toBeGreaterThan(vp.origin)
    }

    // Once scrollWidth becomes ready and next follow tick aligns, DOM scrollLeft catches up cleanly
    scrollable = true
    serverNow.value = nowTs + 1000
    await nextTick()
    expect(el.scrollLeft).toBeGreaterThan(0)
    expect(axis.scrollLeft.value).toBeGreaterThan(0)
    for (const vp of viewports) {
      expect(vp.scrollLeft).toBeGreaterThan(0)
      expect(vp.start).toBeGreaterThan(vp.origin)
    }
    wrapper.unmount()
    el.remove()

    // Also verify non-follow mode when container expands to 800px (same as fallback width)
    const nonFollowViewports: GanttViewport[] = []
    const nonFollowViewWidth = ref(0)
    let nonFollowAxis!: ReturnType<typeof useTimeAxis>
    let nonFollowW = 0
    let nonFollowScrollable = false
    let nonFollowLeft = 0
    const el2 = document.createElement('div')
    Object.defineProperties(el2, {
      clientWidth: { get: () => nonFollowW },
      scrollWidth: {
        get: () =>
          nonFollowScrollable ? Math.max(nonFollowAxis?.totalWidth.value ?? 0, nonFollowW) : 0,
      },
      scrollLeft: {
        get: () => nonFollowLeft,
        set: (value: number) => {
          const max = Math.max(0, el2.scrollWidth - nonFollowW)
          nonFollowLeft = Math.min(Math.max(value, 0), max)
        },
      },
    })
    document.body.append(el2)
    const wrapper2 = mount(
      defineComponent({
        setup() {
          nonFollowAxis = useTimeAxis({
            chart: shallowRef(el2),
            tableBody: shallowRef(null),
            viewWidth: nonFollowViewWidth,
            scale: ref<GanttScale | undefined>('day'),
            follow: ref(false),
            range: () => undefined,
            today: () => false,
            onViewportChange: (vp) => nonFollowViewports.push(vp),
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar()),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => ({
              start: parseTime('2026-03-02')!.at,
              end: parseTime('2026-03-20')!.at,
            })),
            fitWidth: () => nonFollowViewWidth.value,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()
    expect(nonFollowViewports).toHaveLength(0)

    nonFollowW = 800
    nonFollowScrollable = true
    nonFollowViewWidth.value = 800
    await nextTick()

    expect(el2.scrollLeft).toBeGreaterThan(0)
    expect(nonFollowAxis.scrollLeft.value).toBeGreaterThan(0)
    expect(nonFollowViewports.length).toBeGreaterThan(0)
    for (const vp of nonFollowViewports) {
      expect(vp.scrollLeft).toBeGreaterThan(0)
      expect(vp.start).toBeGreaterThan(vp.origin)
    }
    wrapper2.unmount()
    el2.remove()
  })

  it('does not stall pendingScrollSync under fractional viewWidth exact-fit or truncate before DOM scrollWidth expands', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))

    // 1. Fractional viewWidth (1190.4) vs integer clientWidth/scrollWidth (1191) at fixed-range exact fit
    let axis!: ReturnType<typeof useTimeAxis>
    const viewWidth = ref(1190.4)
    const rangeStart = '2026-03-01 00:00'
    const rangeEnd = '2026-03-02 00:00'
    let scrollLeftPx = 0
    const el = document.createElement('div')
    Object.defineProperties(el, {
      clientWidth: { get: () => 1191 },
      scrollWidth: { get: () => Math.max(axis?.totalWidth.value ?? 0, 1191) },
      scrollLeft: {
        get: () => scrollLeftPx,
        set: (value: number) => {
          const max = Math.max(0, el.scrollWidth - 1191)
          scrollLeftPx = Math.min(Math.max(value, 0), max)
        },
      },
    })
    document.body.append(el)
    const wrapper = mount(
      defineComponent({
        setup() {
          axis = useTimeAxis({
            chart: shallowRef(el),
            tableBody: shallowRef(null),
            viewWidth,
            scale: ref<GanttScale | undefined>('hour'),
            follow: ref(false),
            range: () => [rangeStart, rangeEnd],
            today: () => false,
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar(false)),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => ({
              start: parseTime(rangeStart)!.at,
              end: parseTime(rangeEnd)!.at,
              timed: true,
            })),
            fitWidth: () => viewWidth.value,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()

    // Zoom in so timeline is scrollable and move scrollLeft > 0
    axis.zoomTo(2400)
    await nextTick()
    axis.scrollToDate('2026-03-01 06:00')
    await nextTick()
    expect(axis.scrollLeft.value).toBeGreaterThan(0)

    // Zoom to exact integer fit: totalWidth === 1191 === clientWidth === scrollWidth while viewWidth === 1190.4
    axis.zoomTo(1191)
    await nextTick()
    expect(axis.totalWidth.value).toBe(1191)
    expect(axis.scrollLeft.value).toBe(0)
    expect(axis.getViewport().scrollLeft).toBe(0)

    // Zoom back in and scroll via onChartScroll: must NOT be dropped by a stuck pendingScrollSync
    axis.zoomTo(2400)
    await nextTick()
    scrollLeftPx = 320
    axis.onChartScroll()
    await nextTick()
    expect(axis.scrollLeft.value).toBe(320)
    wrapper.unmount()
    el.remove()

    // 2. Stale DOM scrollWidth smaller than target + domWidth must defer instead of truncating scrollLeft
    let axis2!: ReturnType<typeof useTimeAxis>
    const viewWidth2 = ref(1440)
    let domScrollWidth = 6864
    let left2 = 0
    const content2 = ref({
      start: parseTime('2026-03-02')!.at,
      end: parseTime('2026-03-20')!.at,
    })
    const el2 = document.createElement('div')
    Object.defineProperties(el2, {
      clientWidth: { get: () => 1440 },
      scrollWidth: { get: () => domScrollWidth },
      scrollLeft: {
        get: () => left2,
        set: (value: number) => {
          const max = Math.max(0, domScrollWidth - 1440)
          left2 = Math.min(Math.max(value, 0), max)
        },
      },
    })
    document.body.append(el2)
    const wrapper2 = mount(
      defineComponent({
        setup() {
          axis2 = useTimeAxis({
            chart: shallowRef(el2),
            tableBody: shallowRef(null),
            viewWidth: viewWidth2,
            scale: ref<GanttScale | undefined>('day'),
            follow: ref(false),
            range: () => undefined,
            today: () => false,
            weekStart: computed(() => 1),
            calendar: computed(() => resolveCalendar(false)),
            messages: computed(() => ganttLocales['zh-CN']!),
            content: computed(() => content2.value),
            fitWidth: () => viewWidth2.value,
          })
          return () => null
        },
      }),
      { attachTo: document.body },
    )
    await nextTick()

    // totalWidth is > 11000 while DOM scrollWidth is still 6864 (domMax = 5424 < target ~5760)
    const expectedStart = axis2.getViewport().start
    const expectedTarget = axis2.getViewport().scrollLeft
    expect(expectedTarget).toBeGreaterThan(5424)
    expect(el2.scrollLeft).toBe(0)
    expect(axis2.scrollLeft.value).toBe(0)

    // Once DOM canvas expands to totalWidth, next layout sync writes the exact untruncated scrollLeft
    domScrollWidth = axis2.totalWidth.value + 80
    viewWidth2.value = 1440.5
    await nextTick()
    const syncedVp = axis2.getViewport()
    expect(syncedVp.start).toBe(expectedStart)
    expect(el2.scrollLeft).toBe(syncedVp.scrollLeft)
    expect(axis2.scrollLeft.value).toBe(syncedVp.scrollLeft)
    expect(el2.scrollLeft).toBeGreaterThan(5424)
    wrapper2.unmount()
    el2.remove()
  })
})

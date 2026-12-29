import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeResizeObserver } from '../../../../../../test/resize-observer'
import { DouChatList, useTouchScroll } from '../../../index'
import type { ChatListExpose, ChatListProps } from '../chat-list'

function sized(el: HTMLElement, scrollHeight: number, clientHeight = 100) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
}

interface VirtualMsg {
  id: number
  text: string
}

function makeVirtualMsgs(from: number, count: number): VirtualMsg[] {
  return Array.from({ length: count }, (_, i) => ({ id: from + i, text: `消息 ${from + i}` }))
}

function measuredChat(margin = 0) {
  const ro = createFakeResizeObserver()
  const items = makeVirtualMsgs(0, 20)
  const wrapper = mount(DouChatList, {
    props: { items, itemKey: 'id', estimateSize: 100, autoScroll: false },
    attachTo: document.body,
  })
  const el = wrapper.get('.dou-virtual-list').element as HTMLElement
  sized(el, 2000, 400)
  const spacer = wrapper.get('.dou-virtual-list__spacer').element as HTMLElement
  spacer.style.marginTop = `${margin}px`
  const row = wrapper.get('[data-index="1"]').element
  const resize = (height: number) => ro.fire(new Map([[row, height]]), (target) => target === row)
  const scroll = (top: number) => {
    el.scrollTop = top
    return wrapper.get('.dou-virtual-list').trigger('scroll')
  }
  return { wrapper, el, items, resize, scroll, spacer, ro }
}

function touchEvent(
  type: string,
  points: { clientX?: number; clientY: number; identifier?: number }[] = [],
) {
  const touches = points.map((point, index) => ({
    identifier: point.identifier ?? index,
    clientX: point.clientX ?? 200,
    clientY: point.clientY,
  }))
  return Object.assign(new Event(type, { bubbles: true }), { touches })
}

const nativeUserAgent = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent')
const nativeMaxTouchPoints = Object.getOwnPropertyDescriptor(Navigator.prototype, 'maxTouchPoints')
const nativeVendor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'vendor')
const nativeGestureEvent = Object.getOwnPropertyDescriptor(window, 'GestureEvent')
const nativeOnScrollEnd = Object.getOwnPropertyDescriptor(document.documentElement, 'onscrollend')

function restoreHost() {
  if (nativeUserAgent) Object.defineProperty(navigator, 'userAgent', nativeUserAgent)
  if (nativeMaxTouchPoints) Object.defineProperty(navigator, 'maxTouchPoints', nativeMaxTouchPoints)
  if (nativeVendor) Object.defineProperty(navigator, 'vendor', nativeVendor)
  if (nativeGestureEvent) Object.defineProperty(window, 'GestureEvent', nativeGestureEvent)
  else Reflect.deleteProperty(window, 'GestureEvent')
  if (nativeOnScrollEnd)
    Object.defineProperty(document.documentElement, 'onscrollend', nativeOnScrollEnd)
  else Reflect.deleteProperty(document.documentElement, 'onscrollend')
}

function mockIOSScrollEnd() {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    get: () =>
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1',
  })
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 })
  Object.defineProperty(navigator, 'vendor', {
    configurable: true,
    get: () => 'Apple Computer, Inc.',
  })
  Object.defineProperty(window, 'GestureEvent', { configurable: true, value: Event })
  Object.defineProperty(document.documentElement, 'onscrollend', {
    configurable: true,
    writable: true,
    value: null,
  })
}

afterEach(() => {
  restoreHost()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('DouChatList', () => {
  it('is a labelled log', () => {
    const wrapper = mount(DouChatList, { slots: { default: () => '消息' } })
    const viewport = wrapper.get('.dou-chat-list__viewport')
    expect(viewport.attributes('role')).toBe('log')
    expect(viewport.attributes('aria-label')).toBe('消息列表')
    expect(wrapper.get('.dou-chat-list__content').text()).toBe('消息')
  })

  it('shows the scroll button away from the bottom and goes back down', async () => {
    const wrapper = mount(DouChatList, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000)
    el.scrollTop = 900
    await wrapper.get('.dou-chat-list__viewport').trigger('scroll')
    expect(wrapper.find('.dou-chat-list__scroll-button').exists()).toBe(false)

    el.scrollTop = 400
    await wrapper.get('.dou-chat-list__viewport').trigger('scroll')
    expect(wrapper.emitted('atBottomChange')).toEqual([[false]])
    const button = wrapper.get('.dou-chat-list__scroll-button')
    expect(button.attributes('aria-label')).toBe('回到底部')

    el.scrollTo = ((options: ScrollToOptions) => {
      el.scrollTop = options.top!
    }) as typeof el.scrollTo
    await button.trigger('click')
    expect(el.scrollTop).toBe(1000)
    wrapper.unmount()
  })

  it('reports reaching the top once per visit and supports topThreshold preloading', async () => {
    const wrapper = mount(DouChatList, {
      props: { topThreshold: 200 },
      attachTo: document.body,
    })
    const viewport = wrapper.get('.dou-chat-list__viewport')
    const el = viewport.element as HTMLElement
    sized(el, 1000, 100)
    // Start away from top (bottom = 900); downward or initial scroll must not emit topReached
    el.scrollTop = 900
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toBeUndefined()

    // Scroll upward into topThreshold (180 <= 200) -> fires immediately once without waiting for 0px
    el.scrollTop = 180
    await viewport.trigger('scroll')
    el.scrollTop = 60
    await viewport.trigger('scroll')
    el.scrollTop = 0
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toHaveLength(1)

    // Scrolling downward while still within topThreshold must not re-trigger
    el.scrollTop = 150
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toHaveLength(1)

    // Leaving topThreshold (350 > 200) resets the latch; scrolling upward back into threshold fires again
    el.scrollTop = 350
    await viewport.trigger('scroll')
    el.scrollTop = 190
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toHaveLength(2)
    wrapper.unmount()
  })

  it('does not falsely emit topReached on initial mount or downward scroll even for short lists', async () => {
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      props: { topThreshold: 320 },
      slots: { default: () => [h('p', '消息 1'), h('p', '消息 2')] },
      attachTo: document.body,
    })
    const viewport = wrapper.get('.dou-chat-list__viewport')
    const el = viewport.element as HTMLElement
    let scrollHeight = 500
    let top = 0
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 400 })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(Math.max(0, scrollHeight - 400), Math.max(0, value))
      },
    })

    // Initial auto-scroll to bottom (maxTop = 100 <= topThreshold 320)
    ro.fire()
    expect(top).toBe(100)
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toBeUndefined()

    // Streaming growth keeps moving down within topThreshold -> still no topReached
    scrollHeight = 560
    ro.fire()
    expect(top).toBe(160)
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toBeUndefined()

    // Real upward scroll inside topThreshold triggers topReached
    top = 120
    await viewport.trigger('scroll')
    expect(wrapper.emitted('topReached')).toHaveLength(1)
    wrapper.unmount()
  })

  it('supports function estimateSize and resets topReached latch after small prepends in virtual mode', async () => {
    interface Msg {
      id: number
      tall: boolean
    }
    const items = ref<Msg[]>(
      Array.from({ length: 20 }, (_, i) => ({ id: i + 10, tall: i % 2 === 0 })),
    )
    const estimateCalls: number[] = []
    const estimateSize: ChatListProps<Msg>['estimateSize'] = (item, index) => {
      estimateCalls.push(index)
      return item.tall ? 240 : 60
    }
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
                topThreshold: 320,
                estimateSize: estimateSize as (item: unknown, index: number) => number,
                onTopReached: () => emit('topReached'),
              },
              {
                item: ({ item }: { item: Msg }) => h('div', { 'data-id': item.id }, `#${item.id}`),
              },
            )
        },
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-virtual-list').element as HTMLElement
    expect(estimateCalls.length).toBeGreaterThan(0)
    // 10 tall (240px) + 10 short (60px) = 3000px total estimated height
    let scrollHeight = 3000
    let top = 800
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 400 })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    // First rendered item around offset 800: items 0..5 = 240+60+240+60+240+60 = 900 -> index 4 starts at 600, index 5 at 840
    const firstPad = wrapper.find('.dou-virtual-list__pad')
    expect(firstPad.exists()).toBe(true)

    // Scroll upward into topThreshold -> fires topReached #1
    top = 100
    el.dispatchEvent(new Event('scroll'))
    expect(wrapper.emitted('topReached')).toHaveLength(1)

    // Small prepend (+120px, still inside topThreshold: 100 + 120 = 220 <= 320)
    scrollHeight += 120
    items.value = [{ id: 8, tall: false }, { id: 9, tall: false }, ...items.value]
    await nextTick()
    await nextTick()
    expect(top).toBe(220)
    // Must not auto-emit without further upward scrolling
    expect(wrapper.emitted('topReached')).toHaveLength(1)

    // User continues scrolling upward -> latch was reset by prepend, so topReached #2 fires
    top = 150
    el.dispatchEvent(new Event('scroll'))
    expect(wrapper.emitted('topReached')).toHaveLength(2)

    wrapper.unmount()
  })

  it('keeps following new content when the target is not in the list', async () => {
    let grow: (() => void) | undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          grow = callback
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = mount(DouChatList, {
      slots: { default: '<p>一</p><p id="two">二</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const exposed = wrapper.vm as unknown as { scrollToMessage: (target: unknown) => void }
    sized(el, 1000)
    exposed.scrollToMessage(document.createElement('p'))
    // the ref of a message no longer shown: ignored like a key not found, without a warning
    exposed.scrollToMessage(null)
    exposed.scrollToMessage(undefined)
    // the value a function ref receives, as Vue types it, is accepted as is
    const fromRef: Element | ComponentPublicInstance | null = document.createElement('p')
    ;(exposed as ChatListExpose).scrollToMessage(fromRef)
    expect(warn).not.toHaveBeenCalled()
    exposed.scrollToMessage('m1')
    expect(warn).toHaveBeenCalledTimes(1)
    grow?.()
    expect(el.scrollTop).toBe(1000)
    // a message that is there: new content no longer pulls the reader down
    exposed.scrollToMessage(wrapper.get('#two').element)
    el.scrollTop = 200
    sized(el, 1400)
    grow?.()
    expect(el.scrollTop).toBe(200)
    wrapper.unmount()
    warn.mockRestore()
    vi.unstubAllGlobals()
  })

  it('scrolls a message into view by its element, and by its key with items', async () => {
    const wrapper = mount(DouChatList, {
      slots: { default: '<p>一</p><p id="two">二</p>' },
      attachTo: document.body,
    })
    const viewport = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(viewport, 1000)
    const exposed = wrapper.vm as unknown as {
      scrollToMessage: (target: unknown, align?: string) => void
    }
    // an element from elsewhere is left alone
    viewport.scrollTop = 0
    exposed.scrollToMessage(document.createElement('p'))
    expect(viewport.scrollTop).toBe(0)
    // a component gives its root element
    exposed.scrollToMessage({ $el: wrapper.get('#two').element }, 'start')
    expect(viewport.scrollTop).toBeGreaterThanOrEqual(0)
    wrapper.unmount()

    const items = Array.from({ length: 50 }, (_, index) => ({ id: `m${index}` }))
    const scrollToIndex = vi.fn<(index: number, align?: string) => void>()
    const VirtualList = defineComponent({
      name: 'DouVirtualList',
      setup(_, { expose }) {
        expose({ scrollToIndex, el: () => null })
        return () => h('div')
      },
    })
    const list = mount(DouChatList, {
      props: { items, itemKey: 'id' },
      global: { stubs: { DouVirtualList: VirtualList } },
    })
    await nextTick()
    const scrollToMessage = (list.vm as unknown as { scrollToMessage: (key: string) => void })
      .scrollToMessage
    scrollToMessage('m30')
    scrollToMessage('nope')
    expect(scrollToIndex).toHaveBeenCalledTimes(1)
    expect(scrollToIndex).toHaveBeenCalledWith(30, 'center')
    list.unmount()
  })

  it('exposes bottomInset as a CSS variable and toggles the bottomFade class', async () => {
    const wrapper = mount(DouChatList)
    expect(wrapper.attributes('style')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('is-bottom-fade')

    await wrapper.setProps({ bottomInset: 120, bottomFade: true })
    expect(wrapper.attributes('style')).toContain('--dou-chat-list-bottom-inset: 120px')
    expect(wrapper.classes()).toContain('is-bottom-fade')

    await wrapper.setProps({ bottomInset: '8rem' })
    expect(wrapper.attributes('style')).toContain('--dou-chat-list-bottom-inset: 8rem')
  })

  it('keeps following the bottom when bottomInset changes while at bottom', async () => {
    const wrapper = mount(DouChatList, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000)
    el.scrollTop = 900
    await wrapper.get('.dou-chat-list__viewport').trigger('scroll')

    sized(el, 1140)
    await wrapper.setProps({ bottomInset: 140 })
    await nextTick()
    expect(el.scrollTop).toBe(1140)
    wrapper.unmount()
  })

  it('respects scroll-padding-block-end when scrolling to a message', () => {
    const wrapper = mount(DouChatList, {
      slots: { default: '<p id="one">一</p><p id="two">二</p>' },
      attachTo: document.body,
    })
    const viewport = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const target = wrapper.get('#two').element as HTMLElement
    sized(viewport, 1000, 300)
    viewport.style.scrollPaddingBlockEnd = '100px'
    viewport.getBoundingClientRect = () =>
      ({ top: 0, bottom: 300, height: 300, left: 0, right: 400, width: 400 }) as DOMRect
    target.getBoundingClientRect = () =>
      ({ top: 400, bottom: 450, height: 50, left: 0, right: 400, width: 400 }) as DOMRect

    const exposed = wrapper.vm as unknown as ChatListExpose
    exposed.scrollToMessage(target, 'end')
    // visible height above the floating composer is 300 - 100 = 200
    expect(viewport.scrollTop).toBe(250)
    wrapper.unmount()
  })

  it('exits auto-scroll on small upward scroll steps inside threshold and resumes when scrolling back down', async () => {
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      props: { threshold: 24 },
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000, 400)
    el.scrollTop = 600
    el.dispatchEvent(new Event('scroll'))

    // Scroll up by 5px (dist = 5 <= threshold 24): must immediately turn following off
    el.scrollTop = 595
    el.dispatchEvent(new Event('scroll'))
    // Redundant scroll at same offset inside threshold must not re-enable following
    el.dispatchEvent(new Event('scroll'))

    // Streaming growth arrives -> must NOT snap back to bottom
    sized(el, 1080, 400)
    ro.fire()
    expect(el.scrollTop).toBe(595)
    expect((wrapper.vm as unknown as ChatListExpose).atBottom).toBe(false)

    // Small upward wheel step inside threshold stays detached too
    el.scrollTop = 675
    el.dispatchEvent(new Event('scroll'))
    expect((wrapper.vm as unknown as ChatListExpose).atBottom).toBe(true)
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -4 }))
    el.scrollTop = 671
    el.dispatchEvent(new Event('scroll'))
    sized(el, 1140, 400)
    ro.fire()
    expect(el.scrollTop).toBe(671)

    // Scrolling back down into threshold re-engages following
    el.scrollTop = 730
    el.dispatchEvent(new Event('scroll'))
    sized(el, 1200, 400)
    ro.fire()
    expect(el.scrollTop).toBe(1200)
    wrapper.unmount()
  })

  it('stops following immediately on upward touch drag even before leaving threshold or during streaming/resize/bottomInset updates', async () => {
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      props: { threshold: 24, bottomInset: 80 },
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 2000, 758)
    el.scrollTop = 1242
    el.dispatchEvent(new Event('scroll'))

    // Finger touches down and moves downward (scrolling content UP toward older messages)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 505 }]))
    el.scrollTop = 1237
    el.dispatchEvent(new Event('scroll'))

    // Concurrent streaming growth, Safari toolbar viewport resize, and bottomInset update
    sized(el, 2120, 720)
    ro.fire()
    await wrapper.setProps({ bottomInset: 96 })
    await nextTick()
    expect(el.scrollTop).toBe(1237)

    // Finger keeps dragging up and lifts
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 530 }]))
    el.scrollTop = 1212
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))

    // Further streaming growth after finger lift must still not pull back down
    sized(el, 2240, 720)
    ro.fire()
    expect(el.scrollTop).toBe(1212)
    wrapper.unmount()
  })

  it('defers follow() while finger is resting on viewport and catches up on touchend if user did not scroll up', async () => {
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000, 400)
    el.scrollTop = 600
    el.dispatchEvent(new Event('scroll'))

    // User places finger on viewport without dragging up (e.g., tapping or reading)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    sized(el, 1120, 400)
    ro.fire()
    // Must not yank scrollTop while finger is actively on viewport
    expect(el.scrollTop).toBe(600)

    // Lifting finger without scrolling up catches up to the bottom
    el.dispatchEvent(touchEvent('touchend', []))
    expect(el.scrollTop).toBe(1120)
    wrapper.unmount()
  })

  it('keeps following across horizontal swipes, iOS bottom rubber-band bounces, and content/viewport shrinkage at bottom', async () => {
    vi.useFakeTimers()
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000, 400)
    el.scrollTop = 600
    el.dispatchEvent(new Event('scroll'))

    // 1. Horizontal swipe (e.g., wide Markdown table or code block) with slight vertical drift
    el.dispatchEvent(touchEvent('touchstart', [{ clientX: 240, clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientX: 160, clientY: 504 }]))
    el.dispatchEvent(touchEvent('touchend', []))
    sized(el, 1050, 400)
    ro.fire()
    expect(el.scrollTop).toBe(1050)

    // 2. iOS bottom rubber-band overscroll (scrollTop > maxTop) and spring-back
    el.scrollTop = 650
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 460 }]))
    el.scrollTop = 685 // stretched 35px past maxTop = 650
    el.dispatchEvent(new Event('scroll'))
    // Slight finger relaxation downward while still stretched past bottom
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 468 }]))
    el.dispatchEvent(touchEvent('touchend', []))
    // Rubber-band springs back: 685 -> 665 -> 650, then settles
    el.scrollTop = 665
    el.dispatchEvent(new Event('scroll'))
    el.scrollTop = 650
    el.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(200)
    sized(el, 1120, 400)
    ro.fire()
    expect(el.scrollTop).toBe(1120)

    // 3. Content collapse / keyboard close shrinks maxTop and browser clamps scrollTop down
    el.scrollTop = 720
    el.dispatchEvent(new Event('scroll'))
    sized(el, 850, 400) // maxTop shrinks from 720 -> 450
    el.scrollTop = 450
    el.dispatchEvent(new Event('scroll'))
    sized(el, 960, 400)
    ro.fire()
    expect(el.scrollTop).toBe(960)
    wrapper.unmount()
  })

  it('keeps a partly visible message in place throughout expansion and collapse', async () => {
    const { wrapper, el, resize, scroll } = measuredChat()
    resize(215.25)
    await scroll(227.75) // The message starts at 100, with 87.5px still visible.

    for (const height of [236, 260.5, 274.5, 254, 223.5, 215.25]) {
      resize(height)
      await nextTick()
      expect(el.scrollTop).toBe(227.75)
    }
    wrapper.unmount()
  })

  it('carries subpixel changes at the viewport edge until the reader scrolls', async () => {
    const { wrapper, el, resize, scroll } = measuredChat()
    await scroll(200)
    resize(100.25)
    expect(el.scrollTop).toBe(200)
    await nextTick()
    resize(160)
    expect(el.scrollTop).toBe(260)
    resize(160.25)
    await scroll(259)
    resize(180)
    expect(el.scrollTop).toBe(259)
    wrapper.unmount()
  })

  it.each([
    { margin: 4, top: 202, expected: 202 },
    { margin: -12, top: 190, expected: 250 },
  ])(
    'accounts for a $margin px spacer margin before compensating',
    async ({ margin, top, expected }) => {
      const { wrapper, el, resize, scroll } = measuredChat(margin)
      await scroll(top)
      resize(160)
      expect(el.scrollTop).toBe(expected)
      wrapper.unmount()
    },
  )

  it('keeps the original message through delayed history growth until the reader scrolls', async () => {
    const { wrapper, el, items, ro, scroll } = measuredChat(4)
    await wrapper.setProps({ items: [...makeVirtualMsgs(-1, 1), ...items] })
    const history = wrapper.get('[data-index="0"]').element
    const resize = (height: number) =>
      ro.fire(new Map([[history, height]]), (target) => target === history)
    resize(100)
    expect(el.scrollTop).toBe(100)
    await nextTick()
    resize(400) // An image finished loading in the prepended message.
    expect(el.scrollTop).toBe(400)
    await scroll(350)
    resize(460)
    expect(el.scrollTop).toBe(350)
    wrapper.unmount()
  })

  it.each([
    { before: 24, after: 4, top: 0 },
    { before: 4, after: 24, top: 8 },
  ])(
    'keeps the pagination anchor when the margin changes from $before to $after',
    async ({ before, after, top }) => {
      const { wrapper, el, items, ro, spacer, scroll } = measuredChat(before)
      await scroll(top)
      await wrapper.setProps({ items: [...makeVirtualMsgs(-1, 1), ...items] })
      const history = wrapper.get('[data-index="0"]').element
      const resize = (height: number) =>
        ro.fire(new Map([[history, height]]), (target) => target === history)
      resize(100)
      expect(el.scrollTop).toBe(100 + top)
      spacer.style.marginTop = `${after}px`
      await nextTick()
      resize(400)
      expect(el.scrollTop).toBe(400 + top)
      await scroll(350)
      resize(460)
      expect(el.scrollTop).toBe(350)
      wrapper.unmount()
    },
  )

  it('does not treat an append as pagination when the top padding grows', async () => {
    const { wrapper, el, items, ro, spacer, scroll } = measuredChat(4)
    await scroll(108)
    await wrapper.setProps({ items: [...items, ...makeVirtualMsgs(20, 1)] })
    spacer.style.marginTop = '24px'
    await nextTick()
    // The first row is now partially visible and can expand in place.
    const first = wrapper.get('[data-index="0"]').element
    ro.fire(new Map([[first, 400]]), (target) => target === first)
    expect(el.scrollTop).toBe(108)
    wrapper.unmount()
  })

  it('keeps the pagination anchor through iOS scrollend and delayed image growth', async () => {
    mockIOSScrollEnd()
    const { wrapper, el, items, ro, scroll, spacer } = measuredChat(4)
    await scroll(22)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 520 }]))
    await scroll(2)
    el.dispatchEvent(touchEvent('touchend'))
    await wrapper.setProps({ items: [...makeVirtualMsgs(-1, 1), ...items] })
    const history = wrapper.get('[data-index="0"]').element
    const resize = (height: number) =>
      ro.fire(new Map([[history, height]]), (target) => target === history)
    resize(100)
    expect(spacer.style.marginTop).toBe('-96px')
    el.dispatchEvent(new Event('scrollend'))
    expect(el.scrollTop).toBe(102)
    resize(400)
    expect(el.scrollTop).toBe(402)
    wrapper.unmount()
  })

  it('uses the new origin after a separate top padding change', async () => {
    const { wrapper, el, spacer, resize, scroll } = measuredChat(24)
    resize(100)
    await scroll(212)
    spacer.style.marginTop = '4px'
    await nextTick()
    resize(160)
    expect(el.scrollTop).toBe(272)
    wrapper.unmount()
  })

  it('uses the previous margin when the message gap and spacer margin change together', async () => {
    const { wrapper, el, spacer, ro, scroll } = measuredChat(4)
    const first = wrapper.get('[data-index="0"]').element as HTMLElement
    first.style.paddingTop = '24px'
    ro.fire(new Map([[first, 100]]), (target) => target === first)
    await scroll(90)
    first.style.paddingTop = '48px'
    spacer.style.marginTop = '-20px'
    ro.fire(new Map([[first, 124]]), (target) => target === first)
    expect(el.scrollTop).toBe(90)
    wrapper.unmount()
  })

  it('anchors the next visible message after a collapse without a scroll event', async () => {
    const { wrapper, el, items, resize, scroll } = measuredChat()
    resize(200)
    await scroll(250)
    resize(100)
    expect(el.scrollTop).toBe(250)
    await wrapper.setProps({
      items: [...items.slice(0, 2), ...makeVirtualMsgs(30, 1), ...items.slice(2)],
    })
    expect(el.scrollTop).toBe(350)
    await wrapper.setProps({ items })
    expect(el.scrollTop).toBe(250)
    wrapper.unmount()
  })

  it('counts deferred iOS shifts only once when measuring with a spacer margin', async () => {
    mockIOSScrollEnd()
    const { wrapper, el, resize, scroll, spacer } = measuredChat(4)
    await scroll(224)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 520 }]))
    await scroll(204)
    el.dispatchEvent(touchEvent('touchend'))
    resize(160)
    expect(el.scrollTop).toBe(204)
    expect(spacer.style.marginTop).toBe('-56px')
    // Scroll back into the trailing 2px of the row during momentum.
    await scroll(202)
    resize(180)
    expect(spacer.style.marginTop).toBe('-56px')
    el.dispatchEvent(new Event('scrollend'))
    expect(el.scrollTop).toBe(262)
    expect(spacer.style.marginTop).toBe('4px')
    wrapper.unmount()
  })

  it('compensates only rows ending at or above the viewport before a resize', async () => {
    const { wrapper, ro, el, scroll } = measuredChat()
    const above = wrapper.get('[data-index="0"]').element
    const edge = wrapper.get('[data-index="1"]').element
    const resize = (first: number, second: number) => {
      const sizes = new Map([
        [above, first],
        [edge, second],
      ])
      ro.fire(sizes, (target) => sizes.has(target))
    }
    resize(100, 100)
    await scroll(200)
    resize(120, 160) // Both were fully above the view, including the one ending at 200.
    expect(el.scrollTop).toBe(280)
    await nextTick()

    await scroll(279.5) // Half a pixel of the second row is now visible.
    resize(100, 100) // Only the first row's shrinkage should move the viewport.
    expect(el.scrollTop).toBe(259.5)
    wrapper.unmount()
  })

  it('does not bounce back to bottom in virtual mode when crossing range.from with sub-pixel heights or unmeasured items', async () => {
    const ro = createFakeResizeObserver()
    const items = ref(Array.from({ length: 40 }, (_, id) => ({ id, text: `消息 ${id}` })))
    const wrapper = mount(DouChatList, {
      props: {
        items: items.value,
        itemKey: 'id',
        estimateSize: 120,
        threshold: 24,
        bottomInset: 108,
      },
      slots: {
        item: ({ item }: { item: { id: number; text: string } }) =>
          h('div', { 'data-id': item.id }, item.text),
      },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-virtual-list').element as HTMLElement
    const spacer = wrapper.get('.dou-virtual-list__spacer').element as HTMLElement

    let scrollHeight = 11_454
    const clientHeight = 758
    let top = 10_696
    let writeCount = 0
    Object.defineProperties(el, {
      scrollHeight: { configurable: true, get: () => scrollHeight },
      clientHeight: { configurable: true, get: () => clientHeight },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          writeCount++
          top = Math.min(Math.max(0, value), Math.max(0, scrollHeight - clientHeight))
        },
      },
    })

    // Initialize at bottom with spacer height 11315.734375
    el.dispatchEvent(new Event('scroll'))
    ro.fire(new Map([[spacer, 11_315.734375]]), (target) => target === spacer)
    await nextTick()
    expect(top).toBe(10_696)
    writeCount = 0

    // Even if a stray sub-pixel spacer fluctuation (-0.015625px) fires ResizeObserver
    // while idle at bottom, DouChatList must not needlessly rewrite scrollTop.
    ro.fire(new Map([[spacer, 11_315.71875]]), (target) => target === spacer)
    expect(writeCount).toBe(0)

    // Simulate 3 upward touch drags in 5px steps crossing the virtual boundary (16px above bottom)
    for (let attempt = 0; attempt < 3; attempt++) {
      let y = 500
      el.dispatchEvent(touchEvent('touchstart', [{ clientY: y }]))
      for (let step = 0; step < 4; step++) {
        y += 5
        el.dispatchEvent(touchEvent('touchmove', [{ clientY: y }]))
        top -= 5
        el.dispatchEvent(new Event('scroll'))
        await nextTick()
        // Simulate sub-pixel spacer resize firing right at virtual boundary
        ro.fire(new Map([[spacer, 11_315.71875]]), (target) => target === spacer)
      }
      el.dispatchEvent(touchEvent('touchend', []))
    }

    // 3 attempts * 4 steps * 5px = 60px scrolled up cleanly, zero bounce-back writes
    expect(top).toBe(10_696 - 60)
    expect(writeCount).toBe(0)

    // Also verify when an unmeasured item above viewport grows by +245px during upward scroll
    // inside threshold, the anchor shift does not falsely flip following back on.
    top = 10_696
    el.dispatchEvent(new Event('scroll'))
    // Return to bottom so following is true again
    ro.fire(new Map([[spacer, 11_315.734375]]), (target) => target === spacer)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 516 }]))
    top = 10_680 // 16px from bottom (inside threshold 24)
    el.dispatchEvent(new Event('scroll'))
    // Unmeasured item above viewport grows by +245px (scrollHeight +245, anchor shift +246 due to rounding)
    scrollHeight += 245
    top += 246
    el.dispatchEvent(new Event('scroll'))
    ro.fire(new Map([[spacer, 11_560.734375]]), (target) => target === spacer)
    el.dispatchEvent(touchEvent('touchend', []))
    // Must stay at anchored position (10680 + 246 = 10926), NOT bounced to maxTop (10941)!
    expect(top).toBe(10_926)

    wrapper.unmount()
  })

  it('handles mid-gesture direction reversal and touchcancel / document touchend cleanup', async () => {
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      props: { threshold: 24 },
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000, 400)
    el.scrollTop = 600
    el.dispatchEvent(new Event('scroll'))

    // Drag up 100px (following = false), then reverse back down to bottom without lifting finger
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 600 }]))
    el.scrollTop = 500
    el.dispatchEvent(new Event('scroll'))
    // Reverse downward back into threshold
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 510 }]))
    el.scrollTop = 590
    el.dispatchEvent(new Event('scroll'))
    // Content grows while finger still on screen -> deferred until release
    sized(el, 1080, 400)
    ro.fire()
    expect(el.scrollTop).toBe(590)
    // Released via document touchcancel (e.g., system gesture or unmounted touch target)
    document.dispatchEvent(touchEvent('touchcancel', []))
    expect(el.scrollTop).toBe(1080)

    wrapper.unmount()
  })

  it('does not treat high-DPI fractional scrollTop at rest as bottom overscroll bounce', () => {
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      props: { threshold: 24 },
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    sized(el, 1000, 400)
    // On DPR=3 screens, scrollTop at rest can exceed integer (scrollHeight - clientHeight) by < 1px
    el.scrollTop = 600.333
    el.dispatchEvent(new Event('scroll'))

    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 506 }]))
    el.scrollTop = 594
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))

    // Content grows right after upward drag -> must NOT snap back to bottom
    sized(el, 1120, 400)
    ro.fire()
    expect(el.scrollTop).toBe(594)

    wrapper.unmount()
  })

  it('does not re-engage following when ResizeObserver/scroll fires before anchor shiftScroll catches up', async () => {
    mockIOSScrollEnd()
    const ro = createFakeResizeObserver()
    let touch!: ReturnType<typeof useTouchScroll>
    const Host = defineComponent({
      setup() {
        touch = useTouchScroll()
        return () => h(DouChatList, { threshold: 24 }, { default: () => h('p', '消息') })
      },
    })
    const wrapper = mount(Host, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement

    let logicalScrollHeight = 11_454
    const clientHeight = 758
    let top = 10_696
    Object.defineProperty(el, 'scrollHeight', {
      configurable: true,
      get: () => {
        const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
        return Math.max(clientHeight, logicalScrollHeight + Math.min(0, marginTop))
      },
    })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    el.dispatchEvent(new Event('scroll'))

    // User flicks up inside threshold (16px from bottom) and lifts finger; momentum continues
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 516 }]))
    top = 10_680
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))

    // Item above viewport mounts (+245px) and a scroll event arrives BEFORE shiftScroll runs
    logicalScrollHeight += 245 // maxTop = 10941
    top = 10_675 // user momentum moved up another 5px
    el.dispatchEvent(new Event('scroll'))

    // Now useMeasuredSizes shifts scroll by +245 -> deferred via negative margin-top during iOS momentum
    touch.shiftScroll(el, 245)
    expect(touch.pendingShift(el)).toBe(245)
    expect(content.style.marginTop).toBe('-245px')

    // Next momentum scroll event arrives: logicalTop jumps from 10675 to 10920 inside threshold,
    // which is entirely anchor shift (userDelta = 0) and must NOT re-engage following.
    top = 10_675
    el.dispatchEvent(new Event('scroll'))

    // Streaming/spacer ResizeObserver runs -> must NOT snap to bottom!
    logicalScrollHeight += 60
    ro.fire()
    expect(top).toBe(10_675)

    // Scrollend absorbs cleanly to 10920 and stays unfollowed
    el.dispatchEvent(new Event('scrollend'))
    expect(top).toBe(10_920)
    expect(content.style.marginTop).toBe('')
    logicalScrollHeight += 60
    ro.fire()
    expect(top).toBe(10_920)

    wrapper.unmount()
  })

  it('does not re-engage following when absorbShift rounds a fractional shift up', () => {
    mockIOSScrollEnd()
    const ro = createFakeResizeObserver()
    let touch!: ReturnType<typeof useTouchScroll>
    const Host = defineComponent({
      setup() {
        touch = useTouchScroll()
        return () => h(DouChatList, { threshold: 24 }, { default: () => h('p', '消息') })
      },
    })
    const wrapper = mount(Host, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement

    let logicalScrollHeight = 11_454
    const clientHeight = 758
    let top = 10_696
    const scrollHeightOf = () => {
      const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
      return Math.max(clientHeight, logicalScrollHeight + Math.min(0, marginTop))
    }
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: scrollHeightOf })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        const maxTop = Math.max(0, scrollHeightOf() - clientHeight)
        top = Math.min(maxTop, Math.max(0, Math.round(value)))
      },
    })
    el.dispatchEvent(new Event('scroll'))

    // User scrolls up inside threshold (following = false) and lifts finger
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 516 }]))
    top = 10_680
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))

    // Item above grows by a fractional borderBox height -> deferred via negative margin-top
    logicalScrollHeight += 246 // logical maxTop = 10942
    touch.shiftScroll(el, 245.984375)
    expect(touch.pendingShift(el)).toBeCloseTo(245.984375, 6)

    // Momentum scroll event inside threshold with logicalTop = 10675 + 245.984375 = 10920.984375
    top = 10_675
    el.dispatchEvent(new Event('scroll'))

    // Native scrollend absorbs -> 10920.984375 rounds UP to 10921 (+0.015625px)
    el.dispatchEvent(new Event('scrollend'))
    expect(top).toBe(10_921)
    el.dispatchEvent(new Event('scroll'))

    // Must NOT falsely flip following back to true on the +0.015625px quantization diff
    logicalScrollHeight += 80
    ro.fire()
    expect(top).toBe(10_921)

    wrapper.unmount()
  })

  it('keeps following enabled when absorbShift floors a fractional shift down', () => {
    mockIOSScrollEnd()
    const ro = createFakeResizeObserver()
    let touch!: ReturnType<typeof useTouchScroll>
    const Host = defineComponent({
      setup() {
        touch = useTouchScroll()
        return () => h(DouChatList, { threshold: 24 }, { default: () => h('p', '消息') })
      },
    })
    const wrapper = mount(Host, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement

    let logicalScrollHeight = 11_454
    const clientHeight = 758
    let top = 10_696
    const scrollHeightOf = () => {
      const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
      return Math.max(clientHeight, logicalScrollHeight + Math.min(0, marginTop))
    }
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: scrollHeightOf })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        const maxTop = Math.max(0, scrollHeightOf() - clientHeight)
        top = Math.min(maxTop, Math.max(0, Math.floor(value)))
      },
    })
    el.dispatchEvent(new Event('scroll'))

    // User stays at bottom (following = true) while touching/scrolling downward slightly
    document.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    document.dispatchEvent(touchEvent('touchmove', [{ clientY: 480 }]))
    logicalScrollHeight += 246 // logical maxTop = 10942
    touch.shiftScroll(el, 245.984375)
    expect(touch.pendingShift(el)).toBeCloseTo(245.984375, 6)

    // Scroll event observes logicalTop = 10696 + 245.984375 = 10941.984375
    el.dispatchEvent(new Event('scroll'))
    document.dispatchEvent(touchEvent('touchend', []))

    // Absorb on scrollend -> 10941.984375 floors DOWN to 10941 (-0.984375px)
    el.dispatchEvent(new Event('scrollend'))
    expect(top).toBe(10_941)
    el.dispatchEvent(new Event('scroll'))

    // Must NOT falsely turn following off on the -0.984375px quantization diff
    logicalScrollHeight += 80
    ro.fire()
    expect(top).toBe(logicalScrollHeight - clientHeight)

    wrapper.unmount()
  })

  it('keeps following off when a negative shrinkage shift compensates synchronously on iOS', () => {
    mockIOSScrollEnd()
    const ro = createFakeResizeObserver()
    let touch!: ReturnType<typeof useTouchScroll>
    const Host = defineComponent({
      setup() {
        touch = useTouchScroll()
        return () => h(DouChatList, { threshold: 24 }, { default: () => h('p', '消息') })
      },
    })
    const wrapper = mount(Host, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement

    let scrollHeight = 1400
    const clientHeight = 400
    let top = 1000
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    el.dispatchEvent(new Event('scroll'))

    // Quick upward flick and finger lift (following = false, momentum active)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 510 }]))
    el.dispatchEvent(touchEvent('touchend', []))

    top = 990
    el.dispatchEvent(new Event('scroll'))

    // Shorter item mounts above (-70px) while bottom grows (+60px), net scrollHeight = 1390 (maxTop = 990).
    // Negative shrinkage must compensate synchronously (never deferred, no blank hole) and keep following = false.
    scrollHeight = 1390
    touch.shiftScroll(el, -70)
    expect(touch.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(top).toBe(920)
    el.dispatchEvent(new Event('scroll'))

    // Subsequent streaming growth must NOT snap back to bottom
    scrollHeight = 1500
    ro.fire()
    expect(top).toBe(920)

    wrapper.unmount()
  })

  it('detects bottom rubber-band overscroll from native scrollTop rather than pendingShift', () => {
    mockIOSScrollEnd()
    vi.useFakeTimers()
    const ro = createFakeResizeObserver()
    let touch!: ReturnType<typeof useTouchScroll>
    const Host = defineComponent({
      setup() {
        touch = useTouchScroll()
        return () => h(DouChatList, { threshold: 24 }, { default: () => h('p', '消息') })
      },
    })
    const wrapper = mount(Host, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement

    let logicalScrollHeight = 1000
    const clientHeight = 400
    let top = 600
    Object.defineProperty(el, 'scrollHeight', {
      configurable: true,
      get: () => {
        const marginTop = Number.parseFloat(content.style.marginTop || '0') || 0
        return Math.max(clientHeight, logicalScrollHeight + Math.min(0, marginTop))
      },
    })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    el.dispatchEvent(new Event('scroll'))

    // 1. While natively bouncing past bottom, shifts are never deferred into pendingShift,
    // and relaxing the finger downward while still stretched past bottom keeps following = true.
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 460 }]))
    top = 625 // 25px past physical maxTop = 600
    el.dispatchEvent(new Event('scroll'))
    touch.shiftScroll(el, -40)
    expect(touch.pendingShift(el)).toBe(0)
    top = 625 // still natively stretched past bottom during rubber-band pull

    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 472 }]))
    logicalScrollHeight = 1010
    ro.fire()
    // Lifting finger while still natively bouncing must defer follow() until settled
    el.dispatchEvent(touchEvent('touchend', []))
    expect(top).toBe(625)

    // After bounce finishes and touch settles, deferred follow() snaps to bottom
    top = 600
    el.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(200)
    expect(top).toBe(1010)

    // 2. Positive pendingShift after content below collapses must NOT mask a real upward drag
    top = 610
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 495 }]))
    logicalScrollHeight = 1210
    touch.shiftScroll(el, 200)
    expect(touch.pendingShift(el)).toBe(200)
    expect(content.style.marginTop).toBe('-200px')

    // Content below collapses so physical maxTop = 600 while native top = 580 (< maxTop, NOT bouncing)
    logicalScrollHeight = 1200 // physical scrollHeight = 1200 - 200 = 1000 -> physical maxTop = 600
    top = 580
    el.dispatchEvent(new Event('scroll'))
    // Real upward touch drag must turn following = false immediately despite top + pendingShift > maxTop
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 524 }]))
    top = 556
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))
    el.dispatchEvent(new Event('scrollend'))

    const settledTop = top
    logicalScrollHeight = 1360
    ro.fire()
    expect(top).toBe(settledTop)

    wrapper.unmount()
  })

  it('defers follow() when streaming growth arrives during post-touchend bottom rubber-band bounce', () => {
    vi.useFakeTimers()
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement

    let scrollHeight = 1000
    const clientHeight = 400
    let top = 600
    let dropWrites = false
    let writeCount = 0
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        writeCount++
        if (!dropWrites) top = value
      },
    })
    el.dispatchEvent(new Event('scroll'))
    writeCount = 0

    // User stretches past bottom, content grows while touching, then lifts finger
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 450 }]))
    top = 640 // stretched 40px past maxTop = 600
    el.dispatchEvent(new Event('scroll'))
    scrollHeight = 1010
    ro.fire()
    el.dispatchEvent(touchEvent('touchend', []))
    expect(writeCount).toBe(0)

    // While still in post-touchend rubber-band bounce (top = 630 > maxTop + 1 = 626),
    // new streaming output arrives and iOS would drop any immediate scrollTop write.
    dropWrites = true
    top = 630
    el.dispatchEvent(new Event('scroll'))
    scrollHeight = 1025
    ro.fire()
    expect(writeCount).toBe(0)

    // Bounce-back animation lands at 600, then settles -> deferred flushPendingFollow() catches up
    dropWrites = false
    top = 600
    el.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(200)
    expect(writeCount).toBe(1)
    expect(top).toBe(1025)

    wrapper.unmount()
  })

  it('keeps following across multi-frame post-touchend rubber-band bounce and content growing past overscroll', () => {
    vi.useFakeTimers()
    const ro = createFakeResizeObserver()
    const wrapper = mount(DouChatList, {
      slots: { default: '<p>消息</p>' },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement

    let scrollHeight = 1000
    const clientHeight = 400
    let top = 600
    let dropWrites = false
    let writeCount = 0
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        writeCount++
        if (!dropWrites) top = value
      },
    })
    el.dispatchEvent(new Event('scroll'))
    writeCount = 0

    // 1. Multi-frame spring-back (640 -> 630 -> 620 -> 610 -> 600) while maxTop grew 600 -> 625
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 450 }]))
    top = 640
    el.dispatchEvent(new Event('scroll'))
    scrollHeight = 1025 // maxTop = 625
    ro.fire()
    el.dispatchEvent(touchEvent('touchend', []))
    expect(writeCount).toBe(0)

    dropWrites = true
    for (const frameTop of [630, 620, 610, 600]) {
      top = frameTop
      el.dispatchEvent(new Event('scroll'))
    }
    expect(writeCount).toBe(0)

    dropWrites = false
    vi.advanceTimersByTime(200)
    expect(writeCount).toBe(1)
    expect(top).toBe(1025)

    // Subsequent streaming growth keeps auto-following after settle
    top = 625
    el.dispatchEvent(new Event('scroll'))
    scrollHeight = 1060
    ro.fire()
    expect(top).toBe(1060)

    // 2. Content grows past the current overscrolled scrollTop right after touchend
    // (top = 680 > maxTop = 660 at touchend, then streaming grows maxTop to 700 mid-bounce)
    top = 660
    el.dispatchEvent(new Event('scroll'))
    writeCount = 0
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 470 }]))
    top = 680 // stretched 20px past maxTop = 660
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))

    // Streaming adds +40px so maxTop = 700 > top = 680 while iOS bounce animation is still running
    dropWrites = true
    scrollHeight = 1100
    ro.fire()
    expect(writeCount).toBe(0)

    // Multi-frame bounce lands back at pre-bounce origin 660
    for (const frameTop of [670, 660]) {
      top = frameTop
      el.dispatchEvent(new Event('scroll'))
    }
    expect(writeCount).toBe(0)

    // Settle flushes the deferred follow() cleanly
    dropWrites = false
    vi.advanceTimersByTime(200)
    expect(writeCount).toBe(1)
    expect(top).toBe(1100)

    // 3. Genuine upward scroll past the bounce origin (< 699) cancels bounce protection immediately
    top = 700
    el.dispatchEvent(new Event('scroll'))
    writeCount = 0
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 470 }]))
    top = 720
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))
    scrollHeight = 1140 // maxTop = 740
    ro.fire()
    expect(writeCount).toBe(0)

    // Scroll passes below bounce origin 700 to 670 -> must stop following and drop pendingFollow
    top = 670
    el.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(200)
    expect(writeCount).toBe(0)
    expect(top).toBe(670)

    scrollHeight = 1200
    ro.fire()
    expect(top).toBe(670)

    // 4. Downward momentum flick enters bottom bounce after touchend, then content grows past overscroll
    scrollHeight = 1000
    top = 300
    el.dispatchEvent(new Event('scroll'))
    writeCount = 0
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 420 }]))
    top = 360
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))

    // Momentum hits bottom and overshoots into rubber-band bounce (635 > maxTop = 600)
    top = 590
    el.dispatchEvent(new Event('scroll'))
    top = 635
    el.dispatchEvent(new Event('scroll'))

    // Streaming grows maxTop past 635 to 650 while bounce is still settling
    dropWrites = true
    scrollHeight = 1050
    ro.fire()
    expect(writeCount).toBe(0)

    for (const frameTop of [620, 610, 600]) {
      top = frameTop
      el.dispatchEvent(new Event('scroll'))
    }
    expect(writeCount).toBe(0)

    dropWrites = false
    vi.advanceTimersByTime(200)
    expect(writeCount).toBe(1)
    expect(top).toBe(1050)

    wrapper.unmount()
  })

  it('anchors prepended items when virtual DouChatList starts at scrollTop 0 without prior scroll', async () => {
    const items = ref(makeVirtualMsgs(10, 30))
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              DouChatList<VirtualMsg>,
              {
                items: items.value,
                itemKey: 'id',
                estimateSize: 50,
                autoScroll: false,
                onTopReached: () => {
                  items.value = [...makeVirtualMsgs(0, 10), ...items.value]
                },
              },
              {
                item: ({ item }: { item: VirtualMsg }) => h('p', item.text),
              },
            )
        },
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    let top = 0
    Object.defineProperty(el, 'scrollHeight', {
      configurable: true,
      get: () => items.value.length * 50,
    })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => 300 })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, value)
      },
    })
    el.scrollBy = ((options: ScrollToOptions) => {
      top = Math.max(0, top + (options.top ?? 0))
    }) as typeof el.scrollBy

    // No scroll event has ever fired at scrollTop === 0; wheeling up triggers topReached directly
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true }))
    await nextTick()
    await nextTick()

    // Original first item (id 10) stays anchored at +500px instead of jumping to newly prepended id 0
    expect(items.value).toHaveLength(40)
    expect(top).toBe(500)
    wrapper.unmount()
  })

  it('keeps virtual DouChatList anchored at bottom when appending before an async scroll event', async () => {
    const ro = createFakeResizeObserver()
    const items = ref(makeVirtualMsgs(0, 30))
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              DouChatList<VirtualMsg>,
              {
                items: items.value,
                itemKey: 'id',
                estimateSize: 50,
              },
              {
                item: ({ item }: { item: VirtualMsg }) => h('p', item.text),
              },
            )
        },
      }),
      { attachTo: document.body },
    )
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    let top = 0
    const clientHeight = 300
    Object.defineProperty(el, 'scrollHeight', {
      configurable: true,
      get: () => items.value.length * 50,
    })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(Math.max(0, items.value.length * 50 - clientHeight), Math.max(0, value))
      },
    })
    el.scrollBy = ((options: ScrollToOptions) => {
      el.scrollTop = top + (options.top ?? 0)
    }) as typeof el.scrollBy

    // Initial layout resize triggers follow() without firing an async scroll event
    ro.fire()
    expect(top).toBe(1200)

    // Appending a message before any scroll event arrives must NOT snap back to 0
    items.value = [...items.value, { id: 30, text: '最新消息' }]
    await nextTick()
    await nextTick()
    expect(top).toBe(1200)
    ro.fire()
    expect(top).toBe(1250)
    wrapper.unmount()
  })

  it('releases WebKit compositor scroll ownership via absorbShift when follow() runs with pendingShift', () => {
    mockIOSScrollEnd()
    const ro = createFakeResizeObserver()
    let touch!: ReturnType<typeof useTouchScroll>
    const Host = defineComponent({
      setup() {
        touch = useTouchScroll()
        return () => h(DouChatList, { threshold: 24 }, { default: () => h('p', '消息') })
      },
    })
    const wrapper = mount(Host, { attachTo: document.body })
    const el = wrapper.get('.dou-chat-list__viewport').element as HTMLElement
    const content = wrapper.get('.dou-chat-list__content').element as HTMLElement

    let logicalScrollHeight = 1400
    const clientHeight = 400
    let top = 980
    let compositorActive = false
    const overflowDuringScrollBy: Array<{ value: string; priority: string }> = []
    const scrollHeightOf = () => {
      const mt = Number.parseFloat(content.style.marginTop || '0') || 0
      return Math.max(clientHeight, logicalScrollHeight + Math.min(0, mt))
    }
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: scrollHeightOf })
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        if (compositorActive) return
        top = Math.min(Math.max(0, scrollHeightOf() - clientHeight), Math.max(0, value))
      },
    })
    el.scrollBy = ((options: ScrollToOptions) => {
      const value = el.style.getPropertyValue('overflow-y')
      const priority = el.style.getPropertyPriority('overflow-y')
      overflowDuringScrollBy.push({ value, priority })
      if (value === 'hidden' && priority === 'important') compositorActive = false
      if (!compositorActive) {
        top = Math.min(
          Math.max(0, scrollHeightOf() - clientHeight),
          Math.max(0, top + (options.top ?? 0)),
        )
      }
    }) as typeof el.scrollBy
    el.dispatchEvent(new Event('scroll'))

    // Simulate downward momentum flick near bottom while following === true (980 -> 990)
    el.dispatchEvent(touchEvent('touchstart', [{ clientY: 500 }]))
    el.dispatchEvent(touchEvent('touchmove', [{ clientY: 450 }]))
    top = 990
    el.dispatchEvent(new Event('scroll'))
    el.dispatchEvent(touchEvent('touchend', []))
    compositorActive = true

    // Upper item grows during momentum -> deferred into negative margin-top
    logicalScrollHeight += 180
    touch.shiftScroll(el, 180, content)
    expect(touch.pendingShift(el)).toBe(180)
    expect(content.style.marginTop).toBe('-180px')

    // Streaming growth triggers follow(): absorbShift releases WebKit compositor before snapping to bottom
    logicalScrollHeight += 60
    ro.fire()
    expect(overflowDuringScrollBy.at(-1)).toEqual({ value: 'hidden', priority: 'important' })
    expect(compositorActive).toBe(false)
    expect(touch.pendingShift(el)).toBe(0)
    expect(content.style.marginTop).toBe('')
    expect(top).toBe(1240)

    wrapper.unmount()
  })
})

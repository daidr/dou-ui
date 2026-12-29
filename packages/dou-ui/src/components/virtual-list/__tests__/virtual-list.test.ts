import { mount } from '@vue/test-utils'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { createFakeResizeObserver } from '../../../../../../test/resize-observer'
import { DouVirtualList, createOffsets } from '../../../index'

const items = Array.from({ length: 1000 }, (_, index) => ({ id: index, name: `第 ${index} 项` }))

const make = (props: Record<string, unknown> = {}) =>
  mount(DouVirtualList, {
    props: { items, itemSize: 32, itemKey: 'id', height: 320, overscan: 2, ...props },
    slots: { default: ({ item }: { item: { name: string } }) => h('span', item.name) },
    attachTo: document.body,
  })

function measuredList(count = 40, overscan = 0, estimateSize = 100) {
  const ro = createFakeResizeObserver()
  const wrapper = make({
    items: items.slice(0, count),
    itemSize: undefined,
    estimateSize,
    height: 200,
    overscan,
  })
  onTestFinished(() => {
    wrapper.unmount()
    vi.unstubAllGlobals()
  })
  const el = wrapper.element as HTMLElement
  Object.defineProperties(el, {
    // happy-dom otherwise returns a rectangle even for display:none.
    getClientRects: { value: () => (el.hidden ? [] : [el.getBoundingClientRect()]) },
    clientHeight: { get: () => (el.hidden ? 0 : 200) },
    scrollHeight: { get: () => (el.hidden ? 0 : count * 100) },
  })
  const scroll = (top: number) => {
    el.scrollTop = top
    return wrapper.trigger('scroll')
  }
  const resize = (height: number, index?: number) => {
    const rows = wrapper.findAll(index === undefined ? '[data-index]' : `[data-index="${index}"]`)
    expect(rows.length).toBeGreaterThan(0)
    const sizes = new Map(rows.map((row) => [row.element, height]))
    ro.fire(sizes, (target) => sizes.has(target))
  }
  return { wrapper, el, scroll, resize, ro }
}

async function emptyLongList() {
  const list = measuredList(1000, 4, 40)
  const { wrapper, resize } = list
  const seen = new Set<string>()
  for (let pass = 0; pass < 120 && seen.size < 1000; pass++) {
    for (const row of wrapper.findAll('[data-index]')) seen.add(row.attributes('data-index')!)
    resize(0)
    await nextTick()
    expect(wrapper.findAll('[data-index]').length).toBeLessThanOrEqual(13)
  }
  expect(seen.size).toBe(1000)
  return list
}

describe('createOffsets', () => {
  it('sums heights and finds the item at an offset', () => {
    const offsets = createOffsets(4, (index) => [10, 20, 30, 40][index]!)
    expect(offsets.total).toBe(100)
    expect(offsets.start(2)).toBe(30)
    expect(offsets.find(0)).toBe(0)
    expect(offsets.find(29)).toBe(1)
    expect(offsets.find(30)).toBe(2)
    expect(offsets.find(500)).toBe(3)
  })
})

describe('DouVirtualList', () => {
  it('keeps measured heights and the first item when a panel is hidden and shown', async () => {
    const { el, resize } = measuredList(5, 5)
    resize(100)
    el.hidden = true
    resize(0)
    await nextTick()
    el.hidden = false
    resize(100)
    expect(el.scrollTop).toBe(0)
  })

  it('stays at the top when every row temporarily has empty content', async () => {
    const { el, resize } = measuredList(5, 5)
    resize(100)
    resize(0)
    await nextTick()
    expect(el.clientHeight).toBe(200)
    resize(100)
    expect(el.scrollTop).toBe(0)
  })

  it('keeps observing the full mounted window when only the last row recovers', async () => {
    const { wrapper, el, resize } = measuredList(6, 4)
    resize(100)
    resize(0)
    await nextTick()
    expect(wrapper.findAll('[data-index]')).toHaveLength(6)
    resize(100, 5)
    await nextTick()
    expect(wrapper.get('[data-index="5"]').text()).toBe('第 5 项')
    expect(wrapper.find('[data-index="0"]').exists()).toBe(false)
    expect(el.scrollTop).toBe(0)
  })

  it('remeasures a previously unmounted tail when the rows empty in stages', async () => {
    const { wrapper, el, resize, ro } = measuredList(7, 4, 40)
    const rows = wrapper.findAll('[data-index]')
    expect(rows).toHaveLength(7)
    const sizes = new Map(rows.map((row, index) => [row.element, index < 2 ? 100 : 0]))
    ro.fire(sizes, (target) => sizes.has(target))
    await nextTick()
    expect(wrapper.find('[data-index="6"]').exists()).toBe(false)
    resize(0)
    await nextTick()
    expect(wrapper.findAll('[data-index]')).toHaveLength(7)
    resize(100, 6)
    await nextTick()
    expect(wrapper.get('[data-index="6"]').text()).toBe('第 6 项')
    expect(wrapper.find('[data-index="0"]').exists()).toBe(false)
    expect(el.scrollTop).toBe(0)
  })

  it('retains mounted rows between the two probes when only the middle row recovers', async () => {
    const { wrapper, resize, el } = measuredList(11, 4, 20)
    resize(20)
    await nextTick()
    const middle = wrapper.get('[data-index="5"]').element
    resize(0)
    await nextTick()
    expect(wrapper.get('[data-index="5"]').element).toBe(middle)
    resize(20, 5)
    await nextTick()
    expect(wrapper.get('[data-index="5"]').element).toBe(middle)
    expect(wrapper.find('[data-index="0"]').exists()).toBe(false)
    expect(el.scrollTop).toBe(0)
  })

  it('does not mount the entire list for an unmeasured zero estimate', async () => {
    const { wrapper, resize } = measuredList(1000, 4, 0)
    resize(0)
    await nextTick()
    expect(wrapper.findAll('[data-index]')).toHaveLength(5)
  })

  it('keeps a partially emptied window mounted even when the gap exceeds overscan', async () => {
    const { wrapper, resize, ro } = measuredList(7, 4, 40)
    resize(40)
    await nextTick()
    const rows = wrapper.findAll('[data-index]')
    const middle = new Map(rows.slice(1, 6).map((row) => [row.element, 0]))
    ro.fire(middle, (target) => middle.has(target))
    await nextTick()
    expect(wrapper.findAll('[data-index]')).toHaveLength(7)
    expect(wrapper.get('[data-index="5"]').element).toBe(rows[5]!.element)
    resize(40, 5)
    await nextTick()
    expect(wrapper.get('[data-index="5"]').element).toBe(rows[5]!.element)
  })

  it('does not add estimated space below the only row that recovered', async () => {
    const { wrapper, resize } = await emptyLongList()
    resize(200, 0)
    await nextTick()
    expect(wrapper.find('.dou-virtual-list__pad').exists()).toBe(false)
    expect(wrapper.findAll('[data-index]')).toHaveLength(5)
  })

  it('replaces tail probes as the same empty keys return', async () => {
    const { wrapper, resize } = await emptyLongList()
    for (let count = 10; count <= 1000; count += 5) {
      await wrapper.setProps({ items: items.slice(0, count) })
      expect(wrapper.findAll('[data-index]')).toHaveLength(10)
      expect(wrapper.find(`[data-index="${count - 1}"]`).exists()).toBe(true)
    }
    resize(100, 999)
    await nextTick()
    expect(wrapper.find('[data-index="999"]').exists()).toBe(true)
  })

  it('bounds the mounted rows as a long list of positive estimates measures empty', async () => {
    const { wrapper, resize } = await emptyLongList()
    resize(100, 999)
    await nextTick()
    expect(wrapper.get('[data-index="999"]').text()).toBe('第 999 项')
    expect(wrapper.findAll('[data-index]').length).toBeLessThanOrEqual(13)
  })

  it('restores all rows in viewport-sized windows instead of mounting a collapsed gap', async () => {
    const { wrapper, resize, scroll } = await emptyLongList()
    for (let frame = 0; frame < 4; frame++) {
      resize(32)
      await nextTick()
      expect(wrapper.findAll('[data-index]').length).toBeLessThanOrEqual(13)
    }
    expect(wrapper.get('[data-index="6"]').text()).toBe('第 6 项')
    expect(wrapper.find('[data-index="999"]').exists()).toBe(false)
    // The first eleven rows and the five tail probes are now measured.
    // Scrolling to the current bottom must reveal more rows in order.
    await scroll(16 * 32 - 200)
    for (let index = 11; index < 15; index++) {
      expect(wrapper.findAll('[data-index]').length).toBeLessThanOrEqual(16)
      expect(wrapper.find(`[data-index="${index}"]`).exists()).toBe(true)
      resize(32)
      await nextTick()
    }
    await scroll(20000)
    expect(wrapper.findAll('[data-index]').length).toBeLessThanOrEqual(16)
    expect(Number(wrapper.get('[data-index]').attributes('data-index'))).toBeGreaterThan(400)
  })

  it('skips the measured empty gap when only the first and last rows recover', async () => {
    const { wrapper, resize, ro } = await emptyLongList()
    resize(32, 0)
    resize(32, 999)
    await nextTick()
    for (let pass = 0; pass < 120; pass++) {
      const rows = wrapper.findAll('[data-index]')
      expect(rows.length).toBeLessThanOrEqual(15)
      if (wrapper.find('[data-index="999"]').exists()) break
      const empty = new Map(rows.slice(1).map((row) => [row.element, 0]))
      ro.fire(empty, (target) => empty.has(target))
      await nextTick()
    }
    expect(wrapper.get('[data-index="0"]').text()).toBe('第 0 项')
    expect(wrapper.get('[data-index="999"]').text()).toBe('第 999 项')
  })

  it('counts fallback measurements without borderBoxSize on the current mount', async () => {
    const { wrapper, el, scroll, ro } = measuredList(6, 4)
    let height = 100
    for (const row of wrapper.findAll('[data-index]')) {
      Object.defineProperty(row.element, 'offsetHeight', {
        get: () => (row.attributes('data-index') === '1' ? height : 100),
      })
    }
    ro.fire(undefined, (target) => target.hasAttribute('data-index'))
    await scroll(200)
    await scroll(190)
    height = 160
    ro.fire(undefined, (target) => target.getAttribute('data-index') === '1')
    expect(el.scrollTop).toBe(190)
  })

  it.each([20, 100])(
    'checks the remounted row against its cached height (%i px)',
    async (height) => {
      const { wrapper, el, resize, scroll } = measuredList()
      await scroll(900)
      resize(100)
      await scroll(1000)
      expect(wrapper.find('[data-index="9"]').exists()).toBe(false)
      await scroll(990)
      resize(height, 9)
      expect(el.scrollTop).toBe(890 + height)
      resize(height + 60, 9)
      expect(el.scrollTop).toBe(890 + height)
    },
  )

  it('holds the next row while scrolling up into a previously unmeasured item', async () => {
    const { el, scroll, resize } = measuredList()
    await scroll(1000)
    resize(100)
    await scroll(990)
    resize(20, 9)
    expect(el.scrollTop).toBe(910) // Item 10 starts at 920, still 10px below the top.
    resize(80, 9) // Subsequent expansion of the now-visible item.
    expect(el.scrollTop).toBe(910)
  })

  it.each([false, true])(
    'holds the previous row across an append before measuring the leading row (other resize: %s)',
    async (otherResize) => {
      const { wrapper, el, scroll, resize } = measuredList()
      await scroll(1000)
      resize(100)
      await scroll(990)
      await wrapper.setProps({ items: items.slice(0, 41) })
      if (otherResize) resize(120, 11)
      resize(20, 9)
      expect(el.scrollTop).toBe(910)
      resize(80, 9)
      expect(el.scrollTop).toBe(910)
    },
  )

  it('does not replay an estimate change when a later item grows', async () => {
    const { el, wrapper, scroll, resize } = measuredList()
    await scroll(2050)
    resize(100)
    await wrapper.setProps({
      estimateSize: (_: unknown, index: number) => (index === 10 ? 140 : 100),
    })
    resize(140, 21)
    expect(el.scrollTop).toBe(2050)
  })

  it('renders only the items in view plus the overscan', () => {
    const wrapper = make()
    const rendered = wrapper.findAll('.dou-virtual-list__item')
    // 320 / 32 = 10 in view, 2 below
    expect(rendered).toHaveLength(12)
    expect(rendered[0]!.text()).toBe('第 0 项')
    expect(rendered[0]!.attributes('style')).not.toContain('transform')
    const pads = wrapper.findAll('.dou-virtual-list__pad')
    // at scrollTop 0 there is only a trailing pad for the remaining 988 items
    expect(pads).toHaveLength(1)
    expect(pads[0]!.attributes('aria-hidden')).toBe('true')
    expect(pads[0]!.attributes('style')).toContain(`height: ${(1000 - 12) * 32}px`)
    expect(wrapper.attributes('style')).toContain('height: 320px')
    wrapper.unmount()
  })

  it('takes focus so the keyboard can scroll it', () => {
    const wrapper = make()
    expect(wrapper.attributes('tabindex')).toBe('0')
    wrapper.unmount()
  })

  it('follows the scroll position with leading and trailing pads in normal flow', async () => {
    const wrapper = make()
    const el = wrapper.element as HTMLElement
    // happy-dom lays nothing out; a browser reports the total flow height
    Object.defineProperty(el, 'scrollHeight', { get: () => 32_000 })
    el.scrollTop = 3200
    await wrapper.trigger('scroll')
    const rendered = wrapper.findAll('.dou-virtual-list__item')
    // first = 100, last = 109, overscan = 2 -> indices 98..111
    expect(rendered).toHaveLength(14)
    expect(rendered[0]!.text()).toBe('第 98 项')
    expect(rendered[2]!.text()).toBe('第 100 项')
    for (const item of rendered) expect(item.attributes('style')).not.toContain('transform')
    const pads = wrapper.findAll('.dou-virtual-list__pad')
    expect(pads).toHaveLength(2)
    expect(pads[0]!.attributes('style')).toContain(`height: ${98 * 32}px`)
    expect(pads[1]!.attributes('style')).toContain(`height: ${(1000 - 112) * 32}px`)
    expect(wrapper.emitted('scroll')).toHaveLength(1)
    wrapper.unmount()
  })

  it('omits the trailing pad once the last item is rendered', async () => {
    const wrapper = make()
    const vm = wrapper.vm as unknown as { scrollToIndex: (index: number, align?: string) => void }
    vm.scrollToIndex(999, 'end')
    await nextTick()
    const rendered = wrapper.findAll('.dou-virtual-list__item')
    expect(rendered.at(-1)!.text()).toBe('第 999 项')
    const pads = wrapper.findAll('.dou-virtual-list__pad')
    expect(pads).toHaveLength(1)
    const firstIndex = Number(rendered[0]!.attributes('data-index'))
    expect(pads[0]!.attributes('style')).toContain(`height: ${firstIndex * 32}px`)
    wrapper.unmount()
  })

  it('scrolls an item into view', async () => {
    const wrapper = make()
    const vm = wrapper.vm as unknown as { scrollToIndex: (index: number, align?: string) => void }
    vm.scrollToIndex(500, 'start')
    await nextTick()
    expect((wrapper.element as HTMLElement).scrollTop).toBe(16000)
    expect(wrapper.text()).toContain('第 500 项')
    // already visible: nearest does not move
    vm.scrollToIndex(505)
    expect((wrapper.element as HTMLElement).scrollTop).toBe(16000)
    wrapper.unmount()
  })

  it('supports a height per item', () => {
    const wrapper = make({ itemSize: (_: unknown, index: number) => (index % 2 ? 40 : 20) })
    const rendered = wrapper.findAll('.dou-virtual-list__item')
    const second = rendered[1]!
    expect(second.attributes('style')).toContain('height: 40px')
    expect(second.attributes('style')).not.toContain('transform')
    const renderedHeight = rendered.reduce((sum, _, index) => sum + (index % 2 ? 40 : 20), 0)
    const pads = wrapper.findAll('.dou-virtual-list__pad')
    expect(pads).toHaveLength(1)
    expect(pads[0]!.attributes('style')).toContain(`height: ${30000 - renderedHeight}px`)
    wrapper.unmount()
  })

  it('shows the empty slot without items', () => {
    const wrapper = mount(DouVirtualList, {
      props: { items: [], itemSize: 32 },
      slots: { empty: () => '空' },
    })
    expect(wrapper.text()).toBe('空')
  })

  it('respects scroll-padding-block-end when aligning an item to the end', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ id: index }))
    const wrapper = mount(DouVirtualList, {
      props: { items: rows, itemSize: 40, height: 240 },
      slots: { default: ({ item }: { item: { id: number } }) => String(item.id) },
      attachTo: document.body,
    })
    const el = wrapper.get('.dou-virtual-list').element as HTMLElement
    el.style.scrollPaddingBlockEnd = '80px'
    const exposed = wrapper.vm as unknown as {
      scrollToIndex: (index: number, align?: 'start' | 'center' | 'end' | 'nearest') => void
    }
    // item 10 occupies [400, 440]; visible height is 240 - 80 = 160 -> scrollTop = 440 - 160 = 280
    exposed.scrollToIndex(10, 'end')
    expect(el.scrollTop).toBe(280)
    wrapper.unmount()
  })
})

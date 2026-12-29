import { mount, enableAutoUnmount, type VueWrapper } from '@vue/test-utils'
import { nextTick, h, shallowRef, createCommentVNode } from 'vue'
import { DouConfigProvider, en, zhCN, zhTW } from 'dou-ui'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DouMindMap, type MindMapExpose, type MindMapProps } from '../index'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const data = {
  id: 'root',
  label: '知识库',
  children: [
    {
      id: 'a',
      label: '工程',
      children: [
        { id: 'aa', label: 'Review 笔记' },
        { id: 'ab', label: '测试' },
      ],
    },
    { id: 'b', label: '用户', children: [{ id: 'ba', label: '调研笔记' }] },
    { id: 'c', label: '规划' },
  ],
}
function setup(props: Partial<MindMapProps> = {}) {
  return mount(DouMindMap, { props: { data, ...props }, attachTo: document.body })
}

async function openSearch(wrapper: VueWrapper) {
  await wrapper.get('.dou-mind-map__controls [aria-expanded]').trigger('click')
  await nextTick()
  await nextTick()
  return wrapper.get('input')
}

function sizedViewport(width = 375, height = 400) {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('dou-mind-map__toggle') ? 20 : 100
  })
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (!this.classList.contains('dou-mind-map__toggle')) return 0
    return this.parentElement?.classList.contains('is-left') ? -27 : 107
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('dou-mind-map__tools')) return parseFloat(this.style.height) || 44
    if (this.classList.contains('dou-mind-map__footer')) return parseFloat(this.style.height) || 46
    return 36
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height)
  let measure: () => void
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  return async (newWidth: number) => {
    width = newWidth
    measure()
    await nextTick()
  }
}
function bounds(el: HTMLElement) {
  const scene = el.closest<HTMLElement>('[role=tree]')!
  const [dx, dy, scale] = scene.style.transform.match(/-?\d+(?:\.\d+)?/g)!.map(Number) as [
    number,
    number,
    number,
  ]
  const left = dx + parseFloat(el.style.left) * scale
  const top = dy + parseFloat(el.style.top) * scale
  return {
    left,
    top,
    right: left + el.offsetWidth * scale,
    bottom: top + el.offsetHeight * scale,
    scale,
  }
}
function expectVisible(el: HTMLElement) {
  const { left, top, right, bottom } = bounds(el)
  const view = el.closest<HTMLElement>('.dou-mind-map__viewport')!
  expect(left).toBeGreaterThanOrEqual(0)
  expect(top).toBeGreaterThanOrEqual(0)
  expect(right).toBeLessThanOrEqual(view.clientWidth)
  expect(bottom).toBeLessThanOrEqual(view.clientHeight)
}
function chain() {
  let tree: MindMapProps['data'] = { id: 'end', label: '末端' }
  for (let i = 4; i > 0; i--) tree = { id: String(i), label: '中间层', children: [tree] }
  return { id: 'root', label: '根主题', children: [tree] }
}

async function pan(wrapper: ReturnType<typeof setup>, dx: number) {
  const viewport = wrapper.get<HTMLElement>('.dou-mind-map__viewport')
  viewport.element.setPointerCapture = vi.fn<HTMLElement['setPointerCapture']>()
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientY: 100 }
  await viewport.trigger('pointerdown', { ...pointer, clientX: 300 })
  await viewport.trigger('pointermove', { ...pointer, clientX: 300 + dx })
  await viewport.trigger('lostpointercapture', pointer)
}
async function panToEnd(wrapper: ReturnType<typeof setup>) {
  await pan(wrapper, -530)
  expect(bounds(wrapper.get<HTMLElement>('[data-id=root]').element).right).toBeLessThan(0)
  const end = wrapper.get<HTMLElement>('[data-id=end]').element
  expectVisible(end)
  return end
}

describe('DouMindMap', () => {
  it.each(['pointerup', 'pointercancel'])(
    'rebases a pinch when a finger leaves by %s',
    async (type) => {
      sizedViewport()
      const wrapper = setup({ data: { id: 'r', label: '主题' } })
      const root = wrapper.get<HTMLElement>('.dou-mind-map__viewport')
      root.element.setPointerCapture = vi.fn<HTMLElement['setPointerCapture']>()
      const zoom = () => (wrapper.vm as unknown as MindMapExpose).scale
      const touch = (event: string, pointerId: number, clientX: number) =>
        root.trigger(event, {
          pointerType: 'touch',
          pointerId,
          clientX,
          clientY: 100,
          button: 0,
          isPrimary: pointerId === 1,
        })
      await touch('pointerdown', 1, 100)
      await touch('pointerdown', 2, 150)
      await touch('pointermove', 1, 90)
      expect(zoom()).toBeCloseTo(1.2)
      await touch('pointerdown', 3, 300)
      await touch(type, 1, 90)
      await touch('pointermove', 3, 301)
      expect(zoom()).toBeCloseTo((1.2 * 151) / 150, 5)
      wrapper.unmount()
    },
  )
  it('preserves keyboard zoom and reset even without room for focus padding', async () => {
    sizedViewport(110)
    const wrapper = setup({ data: { id: 'root', label: '主题' } })
    const root = wrapper.get<HTMLElement>('[data-id=root]')
    root.element.focus()
    for (const [key, zoom] of [
      ['0', 1],
      ['+', 1.25],
      ['-', 1],
      ['=', 1.25],
      ['0', 1],
    ] as const) {
      await root.trigger('keydown', { key, ctrlKey: true })
      const { left, right, scale } = bounds(root.element)
      expect(scale).toBe(zoom)
      expect((left + right) / 2).toBeCloseTo(55)
      expect(document.activeElement).toBe(root.element)
    }
  })
  it.each(['restore', 'pan', 'navigate'])(
    'restores the keyboard zoom position after a temporary shrink unless overridden: %s',
    async (action) => {
      const resize = sizedViewport(1000)
      const wrapper = setup({ data: chain(), layout: 'right' })
      await wrapper.get('[data-id=root]').trigger('keydown', { key: 'End' })
      await nextTick()
      const leaf = wrapper.get<HTMLElement>('[data-id=end]')
      await leaf.trigger('keydown', { key: '0', ctrlKey: true })
      const positions = () =>
        wrapper.findAll<HTMLElement>('[role=treeitem]').map((item) => bounds(item.element))
      const original = positions()
      await resize(140)
      expectVisible(leaf.element)
      if (action === 'pan') await pan(wrapper, -12)
      if (action === 'navigate') {
        await leaf.trigger('keydown', { key: 'Home' })
        await nextTick()
      }
      const expected = action === 'restore' ? original : positions()
      const focused = action === 'navigate' ? wrapper.get('[data-id=root]').element : leaf.element
      await resize(1000)
      expect(positions()).toEqual(expected)
      expect(document.activeElement).toBe(focused)
    },
  )
  it('keeps an oversized keyboard target in view across resizes until a manual pan', async () => {
    const resize = sizedViewport(800, 140)
    const wrapper = setup({ data: chain(), layout: 'right' })
    await wrapper.get('[data-id=root]').trigger('keydown', { key: 'End' })
    await nextTick()
    const leaf = wrapper.get<HTMLElement>('[data-id=end]')
    for (const key of ['0', '=', '=', '=', '=', '='])
      await leaf.trigger('keydown', { key, ctrlKey: true })
    expect(bounds(leaf.element).scale).toBe(3)
    await resize(440)
    const { left, right, top, bottom, scale } = bounds(leaf.element)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(440)
    expect((top + bottom) / 2).toBeCloseTo((140 - 46) / 2)
    expect(scale).toBe(3)
    expect(document.activeElement).toBe(leaf.element)

    const parent = wrapper.get<HTMLElement>('[data-id="4"]').element
    await pan(wrapper, left - bounds(parent).left)
    expect(bounds(leaf.element).left).toBeGreaterThan(440)
    const panned = bounds(parent)
    await resize(420)
    expect(bounds(parent)).toEqual(panned)
  })
  it('keeps the focused leaf visible through keyboard zoom and reset', async () => {
    sizedViewport(375)
    const wrapper = setup({ data: chain(), layout: 'right' })
    await wrapper.get('[data-id=root]').trigger('keydown', { key: 'End' })
    await nextTick()
    const leaf = wrapper.get<HTMLElement>('[data-id=end]')
    for (const key of ['=', '+', '=', '+', '-', '0']) {
      await leaf.trigger('keydown', { key, ctrlKey: true })
      expect(document.activeElement).toBe(leaf.element)
      expectVisible(leaf.element)
    }
    expect(bounds(leaf.element).scale).toBe(1)
  })
  it('scales with wheel distance and leaves unmodified and horizontal scrolling alone', () => {
    sizedViewport()
    const wrapper = setup({ data: { id: 'r', label: '主题' } })
    const api = wrapper.vm as unknown as MindMapExpose
    const viewport = wrapper.get('.dou-mind-map__viewport').element
    function wheel(options: WheelEventInit) {
      // happy-dom's WheelEvent omits the MouseEvent modifiers.
      const event = new WheelEvent('wheel', { cancelable: true, ...options })
      return viewport.dispatchEvent(
        Object.assign(event, {
          ctrlKey: options.ctrlKey ?? true,
          metaKey: options.metaKey ?? false,
        }),
      )
    }
    expect(wheel({ deltaY: 0, deltaX: 10 })).toBe(true)
    expect(wheel({ deltaY: 40, ctrlKey: false })).toBe(true)
    expect(api.scale).toBe(1)
    for (let i = 0; i < 8; i++) expect(wheel({ deltaY: -1 })).toBe(false)
    expect(api.scale).toBeCloseTo(2 ** (8 / 240), 6)
    wheel({ ctrlKey: false, metaKey: true, deltaMode: 1, deltaY: 0.5 })
    expect(api.scale).toBeCloseTo(1, 6)
    wheel({ deltaMode: 2, deltaY: -1 })
    expect(api.scale).toBeCloseTo(2 ** (100 / 240), 6)
  })
  it.each(['ctrlKey', 'metaKey'])('handles %s shortcuts on topics only', async (mod) => {
    sizedViewport()
    const wrapper = setup({ data: { id: 'r', label: '主题' } })
    const api = wrapper.vm as unknown as MindMapExpose
    const topic = wrapper.get<HTMLElement>('[data-id=r]').element
    const press = (target: Element, key: string) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key, [mod]: true, bubbles: true, cancelable: true }),
      )
    topic.focus()
    expect(press(topic, '=')).toBe(false)
    expect(api.scale).toBe(1.25)
    expect(press(topic, '-')).toBe(false)
    expect(api.scale).toBe(1)
    expect(press(topic, '+')).toBe(false)
    expect(press(topic, '0')).toBe(false)
    expect(api.scale).toBe(1)
    expect(press(topic, 'f')).toBe(false)
    await nextTick()
    await nextTick()
    const input = wrapper.get('input').element
    expect(document.activeElement).toBe(input)
    for (const key of ['f', '+', '-', '0']) {
      expect(press(input, key)).toBe(true)
      expect(press(document.body, key)).toBe(true)
    }
    await wrapper.setProps({ toolbar: { search: false } })
    expect(press(topic, 'f')).toBe(true)
  })
  it('disables zoom at both limits and resets to 100% around the viewport center', async () => {
    sizedViewport()
    const wrapper = setup({ data: { id: 'root', label: '项目' } })
    const root = wrapper.get<HTMLElement>('[data-id=root]').element
    const reset = wrapper.get('.dou-mind-map__percent')
    const minus = wrapper.get<HTMLButtonElement>('[aria-label="缩小"]')
    const plus = wrapper.get<HTMLButtonElement>('[aria-label="放大"]')
    await nextTick()
    const initial = bounds(root)
    for (const [button, limit] of [
      [plus, 3],
      [minus, 0.1],
    ] as const) {
      for (let i = 0; i < 12; i++) await button.trigger('click')
      expect(button.element.disabled).toBe(true)
      expect(bounds(root).scale).toBe(limit)
      expect(reset.attributes('aria-label')).toContain('缩放 ' + limit * 100 + '%')
      await reset.trigger('click')
      expect(button.element.disabled).toBe(false)
      expect(bounds(root).scale).toBe(1)
      expect(bounds(root).left).toBeCloseTo(initial.left)
      expect(bounds(root).top).toBeCloseTo(initial.top)
    }
  })

  it.each(['wrap', 'empty'])(
    'stabilizes fitting when the scale causes a toolbar to %s',
    async (mode) => {
      const resize = sizedViewport(300, 170)
      const disabled = shallowRef(false)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.classList.contains('dou-mind-map__tools'))
          return this.clientWidth === 300 && this.textContent === '100%'
            ? 54
            : this.childElementCount
              ? 30
              : 0
        return 116
      })
      const wrapper = mount(DouMindMap, {
        props: { data: { id: 'root', label: '主题' } },
        slots: {
          toolbar: (api: MindMapExpose) =>
            disabled.value || (mode === 'empty' && api.scale !== 1)
              ? createCommentVNode('v-if')
              : h('span', `${Math.round(api.scale * 100)}%`),
        },
      })
      const api = wrapper.vm as unknown as MindMapExpose
      await nextTick()
      for (const action of ['initial', 'fit']) {
        if (action === 'fit') api.fitView()
        await nextTick()
        for (let i = 0; i < 6; i++) await resize(300)
        const stable = api.scale
        expect(stable).toBeCloseTo(5 / 6)
        await resize(300)
        expect(api.scale).toBe(stable)
      }
      if (mode === 'empty') {
        // Same height, but the control will now stay hidden at full scale.
        disabled.value = true
        await nextTick()
        api.fitView()
      } else {
        await resize(600)
        await resize(600)
      }
      expect(api.scale).toBe(1)
    },
  )
  it('restores fit after independent toolbar height changes', async () => {
    const resize = sizedViewport(300, 170)
    const expanded = shallowRef(false)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('dou-mind-map__tools'))
        return this.childElementCount === 2 ? 104 : 54
      return 116
    })
    const wrapper = mount(DouMindMap, {
      props: { data: { id: 'root', label: '主题' } },
      slots: { toolbar: () => [h('button', '查找'), expanded.value && h('button', '更多')] },
    })
    const api = wrapper.vm as unknown as MindMapExpose
    await nextTick()
    api.fitView()
    expect(api.scale).toBeCloseTo(5 / 6)
    for (const open of [true, false, true, false]) {
      expanded.value = open
      await nextTick()
      await resize(300)
      expect(api.scale).toBeCloseTo(((open ? 66 : 116) * 5) / 6 / 116)
    }
    api.fitView()
    expect(api.scale).toBeCloseTo(5 / 6)
  })
  it('keeps a visible tab stop when the parent collapses a result in the search tick', async () => {
    sizedViewport(900, 400)
    const wrapper = setup({ collapsedKeys: [] })
    const api = wrapper.vm as unknown as MindMapExpose
    await nextTick()
    api.search('Review')
    await wrapper.setProps({ collapsedKeys: ['a'] })
    expect(wrapper.find('[data-id=aa]').exists()).toBe(false)
    expect(wrapper.findAll('[role=treeitem][tabindex="0"]')).toHaveLength(1)
    expectVisible(wrapper.get<HTMLElement>('[tabindex="0"]').element)
    await wrapper.setProps({ collapsedKeys: [] })
    expect(wrapper.get('[tabindex="0"]').attributes('data-id')).toBe('aa')
  })
  it('allows parents to display search counts while passing fresh data objects', async () => {
    const map = shallowRef<MindMapExpose>()
    let renders = 0
    const parent = mount({
      render() {
        // Bound the failure case so recursive renders cannot hang the test.
        if (++renders > 12) return h('output', 'loop')
        return h('div', [
          h(DouMindMap, { data: { ...data }, ref: map }),
          h('output', `${map.value?.currentResult}/${map.value?.resultCount}`),
        ])
      },
    })
    await nextTick()
    map.value!.search('笔记')
    await nextTick()
    expect(parent.get('output').text()).toBe('1/2')
  })
  it('applies consecutive search commands in order before the next render', async () => {
    sizedViewport(900, 400)
    const wrapper = setup()
    const api = wrapper.vm as unknown as MindMapExpose
    api.search('笔记')
    api.nextResult()
    expect([api.currentResult, api.resultCount]).toEqual([2, 2])
    await nextTick()
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('ba')
    api.search('测试')
    expect([api.currentResult, api.resultCount]).toEqual([1, 1])
    await nextTick()
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('ab')
  })
  it('moves tree focus to external search results but keeps external controls focused', async () => {
    sizedViewport()
    const wrapper = setup({ data: chain() })
    const api = wrapper.vm as unknown as MindMapExpose
    await api.focusNode('root')
    api.search('中间层')
    api.previousResult()
    await nextTick()
    await nextTick()
    const last = wrapper.get<HTMLElement>('[data-id="4"]').element
    expect(document.activeElement).toBe(last)
    expect(last.tabIndex).toBe(0)
    expectVisible(last)
    const input = (await openSearch(wrapper)).element
    input.focus()
    api.nextResult()
    await nextTick()
    await nextTick()
    expect(wrapper.get('[tabindex="0"]').attributes('data-id')).toBe('1')
    expect(document.activeElement).toBe(input)
  })
  it('retries a search after a hidden viewport becomes measurable', async () => {
    const resize = sizedViewport(0)
    const wrapper = setup({ data: chain(), toolbar: false })
    const api = wrapper.vm as unknown as MindMapExpose
    await nextTick()
    api.search('末端')
    await nextTick()
    await resize(8)
    await nextTick()
    expect(api.scale).toBeLessThan(0.1)
    await resize(375)
    await nextTick()
    const end = wrapper.get<HTMLElement>('[data-id=end]').element
    expect(end.tabIndex).toBe(0)
    expectVisible(end)
    expect(bounds(end).scale).toBe(1)
  })
  it('lets the user take over during a pending search resize', async () => {
    const resize = sizedViewport(0)
    const wrapper = setup({ data: chain(), toolbar: false })
    const api = wrapper.vm as unknown as MindMapExpose
    api.search('末端')
    await nextTick()
    await resize(80)
    await nextTick()
    await pan(wrapper, 10)
    const end = wrapper.get<HTMLElement>('[data-id=end]').element
    const moved = bounds(end)
    await resize(375)
    expect(bounds(end)).toEqual(moved)
  })
  it('reports failure when the target cannot be shown or focused', async () => {
    const resize = sizedViewport(0)
    const wrapper = setup({ data: chain() })
    const api = wrapper.vm as unknown as MindMapExpose
    expect(await api.focusNode('end')).toBe(false)
    expect(wrapper.get('[tabindex="0"]').attributes('data-id')).toBe('root')
    await resize(375)
    const end = wrapper.get<HTMLElement>('[data-id=end]').element
    const focus = vi.spyOn(end, 'focus').mockImplementationOnce(() => {})
    expect(await api.focusNode('end')).toBe(false)
    expect(focus).toHaveBeenCalled()
    expect(await api.focusNode('end')).toBe(true)
    expect(document.activeElement).toBe(end)
  })
  it('respects an empty conditional toolbar slot instead of restoring built-ins', async () => {
    const enabled = shallowRef(false)
    const wrapper = mount(DouMindMap, {
      props: { data },
      slots: { toolbar: () => (enabled.value ? h('button', '查找') : createCommentVNode('v-if')) },
    })
    for (const value of [false, true, false]) {
      enabled.value = value
      await nextTick()
      expect(wrapper.find('input').exists()).toBe(false)
      expect(wrapper.find('.dou-mind-map__footer').exists()).toBe(false)
      expect(wrapper.findAll('.dou-mind-map__tools button')).toHaveLength(value ? 1 : 0)
    }
  })
  it('switches built-in groups independently without resetting a search', async () => {
    const wrapper = setup({ toolbar: { zoom: false } })
    expect(wrapper.find('[aria-label="放大"]').exists()).toBe(false)
    await (await openSearch(wrapper)).setValue('笔记')
    await wrapper.setProps({ toolbar: { search: false } })
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.find('[aria-label="放大"]').exists()).toBe(true)
    await wrapper.setProps({ toolbar: { zoom: false, search: false } })
    expect(wrapper.find('.dou-mind-map__tools').exists()).toBe(false)
    await wrapper.setProps({ toolbar: true })
    expect(wrapper.get('input').element.value).toBe('笔记')
    expect(wrapper.text()).toContain('1/2')
  })
  it('shares reactive search and zoom controls between a scoped slot and a parent ref', async () => {
    sizedViewport(1200, 600)
    const map = shallowRef<MindMapExpose>()
    const enabled = shallowRef(true)
    const wrapper = mount({
      render: () =>
        h(
          DouMindMap,
          { data, ref: map, toolbar: enabled.value },
          {
            toolbar: (api: MindMapExpose) =>
              h(
                'button',
                { class: 'custom', onClick: api.nextResult },
                `${api.query} ${api.currentResult}/${api.resultCount} ${api.scale}`,
              ),
          },
        ),
    })
    await nextTick()
    expect(wrapper.find('input').exists()).toBe(false)
    const api = map.value!
    api.search('笔记')
    await nextTick()
    await nextTick()
    expect(wrapper.get('.custom').text()).toBe('笔记 1/2 1')
    await wrapper.get('.custom').trigger('click')
    expect(api.currentResult).toBe(2)
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('ba')
    api.zoomIn()
    await nextTick()
    expect(wrapper.get('.custom').text()).toBe('笔记 2/2 1.25')
    enabled.value = false
    await nextTick()
    expect(wrapper.find('.dou-mind-map__tools').exists()).toBe(false)
    api.zoomOut()
    expect(api.scale).toBe(1)
    api.previousResult()
    await nextTick()
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('aa')
    api.search('')
    await nextTick()
    expect([api.query, api.currentResult, api.resultCount]).toEqual(['', 0, 0])
  })
  it('opens the find panel from the controls and restores focus and position on Escape', async () => {
    sizedViewport(320, 340)
    const wrapper = setup()
    const trigger = wrapper.get<HTMLButtonElement>('.dou-mind-map__controls [aria-expanded]')
    expect(trigger.attributes('aria-label')).toBe('搜索主题')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('input').exists()).toBe(false)
    const input = await openSearch(wrapper)
    expect(document.activeElement).toBe(input.element)
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(trigger.attributes('aria-controls')).toBe(wrapper.get('[role=search]').attributes('id'))
    await input.setValue('笔记')
    await wrapper.get('[aria-label="下一个结果"]').trigger('click')
    const target = wrapper.get<HTMLElement>('.is-current').element
    expect(target.dataset.id).toBe('ba')
    const before = bounds(target)
    await input.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(wrapper.find('input').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
    expect(bounds(target)).toEqual(before)
    const reopened = await openSearch(wrapper)
    expect(reopened.element.value).toBe('笔记')
    expect(wrapper.text()).toContain('2/2')
    await wrapper.get('[aria-label="上一个结果"]').trigger('click')
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('aa')
    await reopened.setValue('')
    expect(wrapper.find('.is-match').exists()).toBe(false)
    await wrapper.get('[aria-label="关闭"]').trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(trigger.element)
    expect(trigger.attributes('aria-expanded')).toBe('false')
  })
  it('keeps fitted and located topics clear of floating controls as their height changes', async () => {
    const resize = sizedViewport(750, 340)
    const tree = {
      id: 'top',
      label: '目录',
      children: Array.from({ length: 10 }, (_, i) => ({ id: String(i), label: `主题${i}` })),
    }
    const wrapper = setup({ data: tree, layout: 'right' })
    const first = wrapper.get<HTMLElement>('[data-id="0"]').element
    await openSearch(wrapper)
    const tools = wrapper.get<HTMLElement>('.dou-mind-map__tools').element
    await wrapper.get('[aria-label="适应窗口"]').trigger('click')
    const before = bounds(first)
    expect(before.top).toBeGreaterThanOrEqual(44)
    tools.style.height = '96px'
    await resize(750)
    expect(bounds(first).scale).toBeLessThan(before.scale)
    for (const item of wrapper.findAll<HTMLElement>('[role=treeitem]')) {
      expectVisible(item.element)
      expect(bounds(item.element).top).toBeGreaterThanOrEqual(96)
      expect(bounds(item.element).bottom).toBeLessThanOrEqual(340 - 46)
    }
    await wrapper.get('input').setValue('主题0')
    await nextTick()
    expect(bounds(first).scale).toBe(1)
    expect(bounds(first).top).toBeGreaterThanOrEqual(96)
    tools.style.height = '150px'
    await resize(750)
    expect(bounds(first).top).toBeGreaterThanOrEqual(150)
    const last = wrapper.get<HTMLElement>('[data-id="9"]').element
    await wrapper.get('input').setValue('主题9')
    await nextTick()
    expect(bounds(last).bottom).toBeLessThanOrEqual(340 - 46)
    expect(bounds(last).top).toBeGreaterThanOrEqual(150)
    wrapper.get<HTMLElement>('.dou-mind-map__footer').element.style.height = '80px'
    await resize(750)
    expect(bounds(last).bottom).toBeLessThanOrEqual(340 - 80)
    await wrapper.setProps({ toolbar: false })
    const api = wrapper.vm as unknown as MindMapExpose
    api.fitView()
    await nextTick()
    expect(bounds(first).scale).toBeGreaterThan(before.scale)
  })
  it('renders without measuring during SSR', async () => {
    const html = await renderToString(h(DouMindMap, { data, collapsedKeys: ['a'], toolbar: false }))
    expect(html).toContain('调研笔记')
    expect(html).not.toContain('Review 笔记')
    expect(html).not.toContain('type="search"')
  })
  it('switches decorative SVG toggles without adding glyphs to the topic text', async () => {
    const wrapper = setup()
    const root = wrapper.get('[data-id=root]')
    const toggle = root.get('.dou-mind-map__toggle')
    expect(toggle.attributes('aria-hidden')).toBe('true')
    expect(toggle.getComponent({ name: 'MinusIcon' }).element.tagName).toBe('svg')
    expect(root.text()).toBe(data.label)
    await toggle.get('svg').trigger('click')
    expect(root.attributes('aria-expanded')).toBe('false')
    expect(toggle.getComponent({ name: 'PlusIcon' }).element.tagName).toBe('svg')
    expect(root.text()).toBe(data.label)
  })
  it('extends the curves under plain text but not under search or keyboard highlights', async () => {
    sizedViewport()
    const wrapper = setup()
    const lines = () =>
      wrapper
        .findAll('.dou-mind-map__links path')
        .filter((path) => path.attributes('d')?.includes('h'))
    await nextTick()
    expect(lines()).toHaveLength(3)
    await (await openSearch(wrapper)).setValue('笔记')
    expect(lines()).toHaveLength(1)
    const topic = wrapper.get<HTMLElement>('[data-id=ab]').element
    const matches = topic.matches.bind(topic)
    vi.spyOn(topic, 'matches').mockImplementation(
      (selector) => selector === ':focus-visible' || matches(selector),
    )
    topic.focus()
    await nextTick()
    expect(lines()).toHaveLength(0)
    topic.blur()
    await wrapper.get('input').setValue('')
    expect(lines()).toHaveLength(3)
  })
  it('hides the underline when switching from a mouse collapse to keyboard expansion in place', async () => {
    sizedViewport(1200, 700)
    const wrapper = setup({ data: chain() })
    const topic = wrapper.get<HTMLElement>('[data-id="4"]')
    const matches = topic.element.matches.bind(topic.element)
    let keyboard = false
    vi.spyOn(topic.element, 'matches').mockImplementation((selector) =>
      selector === ':focus-visible' ? keyboard : matches(selector),
    )
    const underlines = () => wrapper.findAll('.dou-mind-map__links path[d*="h"]')
    topic.element.focus()
    await topic.trigger('click')
    expect(topic.attributes('aria-expanded')).toBe('false')
    expect(underlines()).toHaveLength(3)

    keyboard = true
    await topic.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(topic.element)
    expect(topic.attributes('aria-expanded')).toBe('true')
    // The new leaf adds one underline, while the focused topic loses its own.
    expect(underlines()).toHaveLength(3)
    keyboard = false
    await topic.trigger('click')
    expect(underlines()).toHaveLength(3)
  })
  it('pins a nested topic when controlled siblings reflow and data is cloned', async () => {
    sizedViewport(1200, 700)
    const tree = { id: 'top', label: '目录', children: [data] }
    const wrapper = setup({ data: tree, layout: 'right', collapsedKeys: [] })
    await wrapper.get('[aria-label="放大"]').trigger('click')
    const branch = wrapper.get<HTMLElement>('[data-id=b]')
    branch.element.focus()
    const before = bounds(branch.element)
    expect(before.scale).toBe(1.25)
    for (const keys of [['a', 'b'], []]) {
      const oldTop = branch.element.style.top
      await branch.trigger('click')
      // Parent toggles siblings together, so b really moves in layout space.
      await wrapper.setProps({ data: { ...tree }, collapsedKeys: keys })
      expect(branch.attributes('aria-expanded')).toBe(String(!keys.length))
      expect(branch.element.style.top).not.toBe(oldTop)
      expect(bounds(branch.element)).toEqual(before)
      expect(document.activeElement).toBe(branch.element)
    }
    expect(wrapper.emitted('node-click')?.[0]).toEqual([data.children[1]])
  })
  it.each(['right', 'both'] as const)(
    'opens %s at readable scale and still fits the full tree on demand',
    async (layout) => {
      sizedViewport()
      const wrapper = setup({ data: chain(), layout })
      await nextTick()
      const root = wrapper.get<HTMLElement>('[data-id=root]').element
      const initial = bounds(root)
      expect(initial.scale).toBe(0.8)
      expect((initial.left + initial.right) / 2).toBe(375 / 2)
      await wrapper.get('[aria-label="适应窗口"]').trigger('click')
      expect(bounds(root).scale).toBeLessThan(0.8)
      for (const node of wrapper.findAll<HTMLElement>('[role=treeitem]'))
        expectVisible(node.element)
    },
  )
  it('caps fit margins at 32px on a regular canvas and scales them on narrow screens', async () => {
    const resize = sizedViewport(600)
    const wrapper = setup({ data: chain() })
    const root = wrapper.get<HTMLElement>('[data-id=root]').element
    await wrapper.get('[aria-label="适应窗口"]').trigger('click')
    expect(bounds(root).left).toBeCloseTo(32)
    await resize(96)
    expect(bounds(root).left).toBeCloseTo(8)
  })
  it.each([[], [0], [0, 8], [420, 60, 0, 4, 80, 235]].map((frames) => ({ frames })))(
    'keeps a zoomed topic visible after shrinking via $frames',
    async ({ frames }) => {
      const resize = sizedViewport(1000)
      const wrapper = setup({ collapsedKeys: ['root'] })
      await wrapper.get('[aria-label="放大"]').trigger('click')
      const root = wrapper.get<HTMLElement>('[data-id=root]').element
      expect(bounds(root).left).toBeGreaterThan(375)
      for (const width of frames) await resize(width)
      await resize(375)
      expectVisible(root)
      expect(bounds(root).scale).toBe(1.25)
      expect((bounds(root).left + bounds(root).right + 27 * 1.25) / 2).toBeCloseTo(375 / 2)
    },
  )
  it('keeps the focused leaf visible when another topic also fits after reopening', async () => {
    const resize = sizedViewport(1000)
    const wrapper = setup({
      data: { id: 'root', label: '目录', children: [{ id: 'leaf', label: '详情' }] },
    })
    const api = wrapper.vm as unknown as MindMapExpose
    api.zoomIn()
    await api.focusNode('leaf')
    const leaf = wrapper.get<HTMLElement>('[data-id=leaf]').element
    expect(bounds(leaf).left).toBeGreaterThan(500)
    expectVisible(leaf)
    await resize(0)
    await resize(500)
    expect(document.activeElement).toBe(leaf)
    expectVisible(leaf)
    expect(bounds(leaf).scale).toBe(1.25)
  })
  it('restores the panned branch across tiny frames and respects subsequent user input', async () => {
    const resize = sizedViewport()
    const wrapper = setup({ data: chain() })
    const end = await panToEnd(wrapper)
    const before = bounds(end)
    for (const width of [0, 8, 140, 375]) await resize(width)
    expect(bounds(end)).toEqual(before)
    await resize(8)
    await resize(260)
    await pan(wrapper, -50)
    const moved = bounds(wrapper.get<HTMLElement>('[data-id=root]').element)
    await resize(375)
    expect(bounds(wrapper.get<HTMLElement>('[data-id=root]').element)).toEqual(moved)
  })
  it('fits the expanded bounds of a collapsed root and both outer branch toggles', async () => {
    const resize = sizedViewport(124)
    const wrapper = setup({
      data: { ...data, children: data.children.slice(0, 2) },
      collapsedKeys: ['root'],
    })
    const fit = wrapper.get('[aria-label="适应窗口"]')
    function edges(id: string) {
      const node = wrapper.get<HTMLElement>(`[data-id="${id}"]`).element
      const { left, scale } = bounds(node)
      const icon = node.querySelector<HTMLElement>('.dou-mind-map__toggle')!
      const start = left + icon.offsetLeft * scale
      return { left: start, right: start + icon.offsetWidth * scale }
    }
    await fit.trigger('click')
    expect(edges('root').right).toBeCloseTo(124 - 124 / 12)
    expect(bounds(wrapper.get<HTMLElement>('[data-id=root]').element).left).toBeCloseTo(124 / 12)
    await resize(300)
    await wrapper.setProps({ collapsedKeys: ['a', 'b'] })
    await fit.trigger('click')
    expect(edges('b').left).toBeCloseTo(25)
    expect(edges('a').right).toBeCloseTo(275)
  })
  it('recovers a panned view when a controlled collapse hides every on-screen topic', async () => {
    sizedViewport()
    const wrapper = setup({ data: chain(), collapsedKeys: [] })
    await panToEnd(wrapper)
    await wrapper.setProps({ collapsedKeys: ['root'] })
    expectVisible(wrapper.get<HTMLElement>('[data-id=root]').element)
    expect(wrapper.findAll('[role=treeitem]')).toHaveLength(1)
  })
  it('preserves a clipped root on resize but reveals it if collapse leaves only a sliver', async () => {
    const resize = sizedViewport()
    const wrapper = setup({ data: chain(), collapsedKeys: [] })
    await pan(wrapper, -225)
    const root = wrapper.get<HTMLElement>('[data-id=root]').element
    const before = bounds(root)
    expect(before.right).toBeCloseTo(2.5)
    expectVisible(wrapper.get<HTMLElement>('[data-id="1"]').element)
    await resize(376)
    expect(bounds(root)).toEqual(before)
    await resize(375)
    await wrapper.setProps({ collapsedKeys: ['root'] })
    expectVisible(root)
    expect(bounds(root).scale).toBe(0.8)
  })
  it.each(['left', 'right'])(
    'reveals the entire outer %s toggle on search and focus',
    async (side) => {
      sizedViewport()
      const tree = chain()
      if (side === 'left') tree.children.unshift({ id: 'first', label: '首项' })
      const wrapper = setup({ data: tree, collapsedKeys: ['4'] })
      const item = wrapper.get<HTMLElement>('[data-id="4"]').element
      const toggle = item.querySelector<HTMLElement>('.dou-mind-map__toggle')!
      expect(item.classList.contains('is-left')).toBe(side === 'left')
      function clearance() {
        const { left, scale } = bounds(item)
        const start = left + toggle.offsetLeft * scale
        return side === 'left' ? start : 375 - start - toggle.offsetWidth * scale
      }
      const input = await openSearch(wrapper)
      await input.setValue('中间层')
      await input.trigger('keydown', { key: 'Enter', shiftKey: true })
      expect(wrapper.get('.is-current').element).toBe(item)
      expect(bounds(item).scale).toBe(1)
      expect(clearance()).toBeGreaterThanOrEqual(8)
      await wrapper.get('[aria-label="放大"]').trigger('click')
      const map = wrapper.vm as unknown as MindMapExpose
      expect(await map.focusNode('4')).toBe(true)
      expect(bounds(item).scale).toBe(1.25)
      expect(clearance()).toBeGreaterThanOrEqual(8)
      // Pan just the icon out of view. The entire title is still visible.
      await pan(wrapper, (side === 'left' ? -1 : 1) * (clearance() + 5))
      expectVisible(item)
      expect(clearance()).toBeLessThan(0)
      expect(await map.focusNode('4')).toBe(true)
      expect(clearance()).toBeGreaterThanOrEqual(8)
    },
  )
  it('retains a searched title across layouts when zoom clips only its toggle', async () => {
    sizedViewport()
    const tree = chain()
    tree.children.unshift({ id: 'first', label: '首项' })
    const wrapper = setup({ data: tree, collapsedKeys: ['4'] })
    const input = await openSearch(wrapper)
    await input.setValue('中间层')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    const item = wrapper.get<HTMLElement>('[data-id="4"]').element
    const toggle = item.querySelector<HTMLElement>('.dou-mind-map__toggle')!
    const zoom = wrapper.get<HTMLButtonElement>('[aria-label="放大"]')
    zoom.element.focus()
    await zoom.trigger('click')
    const before = bounds(item)
    expect(before.scale).toBe(1.25)
    expectVisible(item)
    expect(before.left + toggle.offsetLeft * before.scale).toBeLessThan(0)

    await wrapper.setProps({ layout: 'right' })
    expect(wrapper.get('.is-current').element).toBe(item)
    expect(document.activeElement).toBe(zoom.element)
    expectVisible(item)
    const after = bounds(item)
    expect(after.left + (toggle.offsetLeft + toggle.offsetWidth) * after.scale).toBeLessThan(375)
    expect(wrapper.emitted('update:collapsedKeys')).toBeUndefined()
  })
  it('preserves the panned reading position across a small resize and equivalent refresh', async () => {
    const resize = sizedViewport()
    const wrapper = setup({ data: chain() })
    const end = await panToEnd(wrapper)
    const before = bounds(end)
    await resize(376)
    expect(bounds(end)).toEqual(before)
    await wrapper.setProps({ data: chain() })
    expect(bounds(end)).toEqual(before)
  })
  it('keeps an open search result in view across layouts without reopening a closed path', async () => {
    sizedViewport()
    const tree = chain()
    const wrapper = setup({
      data: { ...tree, children: [{ id: 'first', label: '首项' }, ...tree.children] },
      collapsedKeys: [],
    })
    const input = await openSearch(wrapper)
    input.element.focus()
    await input.setValue('末端')
    const end = wrapper.get<HTMLElement>('[data-id=end]').element
    expectVisible(end)
    expect(end.classList.contains('is-left')).toBe(true)
    await wrapper.setProps({ layout: 'right' })
    expect(end.classList.contains('is-left')).toBe(false)
    expectVisible(end)
    expect(document.activeElement).toBe(input.element)
    await wrapper.setProps({ collapsedKeys: ['root'] })
    await wrapper.setProps({ layout: 'both' })
    expect(wrapper.find('[data-id=end]').exists()).toBe(false)
    expect(wrapper.emitted('update:collapsedKeys')).toBeUndefined()
  })
  it('keeps the focused topic visible when the parent switches layouts', async () => {
    sizedViewport()
    const wrapper = setup({ data: chain() })
    await wrapper.get('[data-id=root]').trigger('keydown', { key: 'End' })
    await nextTick()
    const end = wrapper.get<HTMLElement>('[data-id=end]').element
    expect(document.activeElement).toBe(end)
    await wrapper.setProps({ layout: 'right' })
    expect(document.activeElement).toBe(end)
    expectVisible(end)
  })
  it('cancels delayed search navigation on Tab entry into the tree', async () => {
    sizedViewport()
    const wrapper = setup({ data: chain(), collapsedKeys: ['root'] })
    const input = await openSearch(wrapper)
    input.element.focus()
    await input.setValue('末端')
    expect(wrapper.emitted('update:collapsedKeys')).toEqual([[[]]])
    const stop = wrapper.get<HTMLElement>('[tabindex="0"]').element
    stop.focus()
    await wrapper.setProps({ collapsedKeys: [] })
    await nextTick()
    expect(document.activeElement).toBe(stop)
    expect(wrapper.findAll('[tabindex="0"]').map((el) => el.element)).toEqual([stop])
    expectVisible(stop)
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('end')
  })
  it('waits for controlled expansion, then reveals the fallback without taking search focus', async () => {
    sizedViewport()
    const tree = chain()
    const wrapper = setup({ data: tree, collapsedKeys: ['root'] })
    const input = await openSearch(wrapper)
    input.element.focus()
    await wrapper.get('[aria-label="放大"]').trigger('click')
    await input.setValue('末端')
    await nextTick()
    expect(wrapper.find('[data-id=end]').exists()).toBe(false)
    await wrapper.setProps({ data: { ...tree }, collapsedKeys: ['root'] })
    expect(wrapper.emitted('update:collapsedKeys')).toEqual([[[]]])
    await wrapper.setProps({ data: { ...tree }, collapsedKeys: [] })
    await nextTick()
    expectVisible(wrapper.get<HTMLElement>('[data-id=end]').element)
    const root = wrapper.get<HTMLElement>('[data-id=root]').element
    expect(bounds(root).right).toBeLessThan(0)
    await wrapper.setProps({ data: { ...tree }, collapsedKeys: ['root'] })
    await nextTick()
    expectVisible(root)
    expect(root.tabIndex).toBe(0)
    expect(document.activeElement).toBe(input.element)
    expect(wrapper.emitted('update:collapsedKeys')).toHaveLength(1)
  })
  it('cancels delayed location when the search changes', async () => {
    sizedViewport()
    const wrapper = setup({ data: chain(), collapsedKeys: ['root'] })
    const input = await openSearch(wrapper)
    await input.setValue('末端')
    await input.setValue('根主题')
    await wrapper.setProps({ collapsedKeys: [] })
    await nextTick()
    expectVisible(wrapper.get<HTMLElement>('[data-id=root]').element)
    expect(wrapper.get('[tabindex="0"]').attributes('data-id')).toBe('root')
  })
  it('preserves the current ID across a refresh and never reopens a collapsed match', async () => {
    const wrapper = setup({ collapsedKeys: [] })
    const input = await openSearch(wrapper)
    await input.setValue('笔记')
    await input.trigger('keydown', { key: 'Enter' })
    const tree = { ...data, children: [{ id: 'more', label: '补充笔记' }, ...data.children] }
    await wrapper.setProps({ data: tree })
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('ba')
    expect(wrapper.text()).toContain('3/3')
    await wrapper.get('[data-id=b]').trigger('click')
    await wrapper.setProps({ data: { ...tree }, collapsedKeys: ['b'] })
    expect(wrapper.emitted('update:collapsedKeys')).toEqual([[['b']]])
    expect(wrapper.text()).toContain('3/3')
  })
  it('switches built-in locales at runtime and retains message overrides', async () => {
    const locale = shallowRef(zhCN)
    const wrapper = mount({
      render: () =>
        h(DouConfigProvider, { locale: locale.value }, () =>
          h(DouMindMap, { data, messages: { zoomIn: '+' } }),
        ),
    })
    await openSearch(wrapper)
    for (const [lang, search, collapse, fit] of [
      [zhCN, '搜索主题', '折叠', '适应窗口'],
      [zhTW, '搜尋主題', '摺疊', '適應視窗'],
      [en, 'Search topics', 'Collapse', 'Fit to view'],
    ] as const) {
      locale.value = lang
      await nextTick()
      expect(wrapper.get('input').attributes('aria-label')).toBe(search)
      expect(wrapper.get('[data-id=root]').attributes('title')).toBe(collapse)
      expect(wrapper.find(`[aria-label="${fit}"]`).exists()).toBe(true)
      expect(wrapper.find('[aria-label="+"]').exists()).toBe(true)
    }
  })
  it('searches collapsed descendants, preserves other branches, cycles both ways', async () => {
    const wrapper = setup()
    await wrapper.get('[data-id=a]').trigger('click')
    await wrapper.get('[data-id=b]').trigger('click')
    const input = await openSearch(wrapper)
    ;(input.element as HTMLInputElement).focus()
    await input.setValue('REVIEW')
    await nextTick()
    expect(wrapper.get('.is-current').attributes('data-id')).toBe('aa')
    expect(wrapper.get('[data-id=b]').attributes('aria-expanded')).toBe('false')
    await input.setValue('笔记')
    for (const shiftKey of [false, true]) {
      await input.trigger('keydown', { key: 'Enter', shiftKey })
      await nextTick()
      expect(wrapper.get('.is-current').attributes('data-id')).toBe(shiftKey ? 'aa' : 'ba')
    }
    expect(document.activeElement).toBe(input.element)
    await input.setValue('不存在')
    expect(wrapper.text()).toContain('无结果')
    expect(wrapper.find('.is-current').exists()).toBe(false)
  })
  it('respects controlled keys and focuses a previously hidden topic', async () => {
    sizedViewport()
    const wrapper = setup({ collapsedKeys: ['root', 'a', 'b'] })
    const map = wrapper.vm as unknown as MindMapExpose
    expect(await map.focusNode('aa')).toBe(false)
    expect(wrapper.emitted('update:collapsedKeys')?.[0]).toEqual([['b']])
    expect(await map.focusNode('missing')).toBe(false)
    await wrapper.setProps({ collapsedKeys: ['b'] })
    expect(await map.focusNode('aa')).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('[data-id=aa]').element)
    await wrapper.setProps({ collapsedKeys: ['a', 'b'] })
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('[data-id=a]').element)
  })
  it('navigates visible items with a single tab stop', async () => {
    const wrapper = setup()
    for (const [key, id] of [
      ['ArrowRight', 'a'],
      ['ArrowLeft', 'a'],
      ['ArrowDown', 'b'],
      ['End', 'c'],
      ['Home', 'root'],
    ]) {
      await wrapper.get('[tabindex="0"]').trigger('keydown', { key })
      await nextTick()
      expect(wrapper.findAll('[tabindex="0"]')).toHaveLength(1)
      expect(wrapper.get('[tabindex="0"]').attributes('data-id')).toBe(id)
    }
  })
})

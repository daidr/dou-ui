import { mount, enableAutoUnmount } from '@vue/test-utils'
import { nextTick, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DouMindMap, type MindMapExpose, type MindMapProps } from '../index'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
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

describe('DouMindMap', () => {
  it('renders without measuring during SSR', async () => {
    const html = await renderToString(h(DouMindMap, { data, collapsedKeys: ['a'], toolbar: false }))
    expect(html).toContain('调研笔记')
    expect(html).not.toContain('Review 笔记')
    expect(html).not.toContain('type="search"')
  })
  it('pins the clicked topic through collapse and expand', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(36)
    const wrapper = setup({ layout: 'right' })
    await nextTick()
    const branch = wrapper.get('[data-id="a"]')
    const scene = wrapper.get('[role=tree]')
    function screenY() {
      const y = parseFloat((branch.element as HTMLElement).style.top)
      const translate = (scene.element as HTMLElement).style.transform.match(/, ([-\d.]+)px/)
      return y + Number(translate?.[1])
    }
    const before = screenY()
    for (const expanded of ['false', 'true']) {
      await branch.trigger('click')
      await nextTick()
      expect(branch.attributes('aria-expanded')).toBe(expanded)
      expect(branch.attributes('tabindex')).toBe('0')
      expect(screenY()).toBe(before)
    }
    expect(wrapper.emitted('node-click')?.[0]).toEqual([data.children[0]])
  })
  it('searches collapsed descendants, preserves other branches, cycles both ways', async () => {
    const wrapper = setup()
    await wrapper.get('[data-id=a]').trigger('click')
    await wrapper.get('[data-id=b]').trigger('click')
    const input = wrapper.get('input')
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
    expect(wrapper.text()).toContain('0/0')
    expect(wrapper.find('.is-current').exists()).toBe(false)
  })
  it('respects controlled keys and focuses a previously hidden topic', async () => {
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

import { enableAutoUnmount, mount } from '@vue/test-utils'
import { h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DouEllipsis } from '../../../index'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

/** Two lines fit in the 40px collapsed box. */
function fakeText(full: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('dou-ellipsis__text') ? full : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (!this.classList.contains('dou-ellipsis__text')) return 0
    return this.closest('.is-expanded') && !this.hasAttribute('data-measuring') ? full : 40
  })
}

describe('DouEllipsis', () => {
  it('clamps to `lines` and shows a toggle only when the text is cut off', async () => {
    fakeText(100)
    const wrapper = mount(DouEllipsis, {
      props: { lines: 2, expandable: true },
      slots: { default: () => '很长的一段说明文字' },
    })
    await nextTick()
    expect(wrapper.get('.dou-ellipsis').attributes('style')).toContain('--dou-ellipsis-lines: 2')
    const toggle = wrapper.get('.dou-ellipsis__toggle')
    expect(toggle.text()).toBe('展开')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    expect(wrapper.get('.dou-ellipsis').classes()).toContain('is-expanded')
    expect(wrapper.get('.dou-ellipsis__toggle').text()).toBe('收起')
    expect(wrapper.emitted('update:expanded')).toEqual([[true]])
  })

  it('tracks current slot text without the toggle or duplicate selectable content', async () => {
    fakeText(100)
    const text = ref('Политика')
    const wrapper = mount(DouEllipsis, {
      props: { lines: 2, expandable: true },
      slots: { default: () => h('em', text.value) },
    })
    await nextTick()
    const probe = wrapper.get('.dou-ellipsis__probe')
    expect(probe.attributes('aria-hidden')).toBe('true')
    expect(probe.get('span').attributes('data-text')).toBe(text.value)
    text.value = 'Политика конфиденциальности'
    await nextTick()
    expect(probe.get('span').attributes('data-text')).toBe(text.value)
    expect(wrapper.text()).toBe(`展开${text.value}`)
  })

  it('has no toggle when the text fits', async () => {
    fakeText(40)
    const wrapper = mount(DouEllipsis, {
      props: { lines: 2, expandable: true },
      slots: { default: () => '短' },
    })
    await nextTick()
    expect(wrapper.find('.dou-ellipsis__toggle').exists()).toBe(false)
    expect(wrapper.get('.dou-ellipsis').classes()).not.toContain('is-truncated')
  })

  it('shares font notifications, batches reads and cancels pending work on unmount', async () => {
    const fonts = new EventTarget()
    const add = vi.spyOn(fonts, 'addEventListener')
    const remove = vi.spyOn(fonts, 'removeEventListener')
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(42)
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    try {
      fakeText(40)
      const first = mount(DouEllipsis, { props: { lines: 2, expandable: true } })
      const second = mount(DouEllipsis, { props: { lines: 2, tooltip: true } })
      await nextTick()
      expect(add).toHaveBeenCalledTimes(1)
      expect(first.vm.truncated).toBe(false)
      expect(second.get('.dou-ellipsis').attributes('tabindex')).toBeUndefined()

      const height = vi.fn<() => number>(() => 60)
      for (const wrapper of [first, second]) {
        Object.defineProperty(wrapper.get('.dou-ellipsis__text').element, 'scrollHeight', {
          get: height,
        })
      }
      fonts.dispatchEvent(new Event('loadingdone'))
      fonts.dispatchEvent(new Event('loadingdone'))
      expect(frame).toHaveBeenCalledTimes(1)
      frame.mock.calls[0]![0](0)
      await nextTick()
      expect(height).toHaveBeenCalledTimes(2)
      expect(first.vm.truncated).toBe(true)
      expect(first.find('button').exists()).toBe(true)
      expect(second.get('.dou-ellipsis').attributes('tabindex')).toBe('0')

      first.unmount()
      expect(remove).not.toHaveBeenCalled()
      fonts.dispatchEvent(new Event('loadingdone'))
      second.unmount()
      expect(remove).toHaveBeenCalledWith('loadingdone', add.mock.calls[0]![1])
      expect(cancel).toHaveBeenCalledWith(42)
    } finally {
      Reflect.deleteProperty(document, 'fonts')
    }
  })

  it('only sets up a tooltip when `tooltip` is on', () => {
    fakeText(100)
    const plain = mount(DouEllipsis, { slots: { default: '上海' } })
    expect(plain.findComponent({ name: 'DouTooltip' }).exists()).toBe(false)
    const root = plain.get('.dou-ellipsis')
    expect(root.attributes('disabled')).toBeUndefined()
    expect(root.attributes('placement')).toBeUndefined()
    const tipped = mount(DouEllipsis, { props: { tooltip: true }, slots: { default: '上海' } })
    expect(tipped.findComponent({ name: 'DouTooltip' }).exists()).toBe(true)
  })
})

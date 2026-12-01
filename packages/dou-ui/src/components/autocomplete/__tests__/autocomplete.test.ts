import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DouAutocomplete } from '../../../index'

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent?.trim())

describe('DouAutocomplete', () => {
  it('is a combobox on the native input', () => {
    const wrapper = mount(DouAutocomplete, { props: { options: ['Vue'] }, attachTo: document.body })
    const input = wrapper.get('input')
    expect(input.attributes('role')).toBe('combobox')
    expect(input.attributes('aria-autocomplete')).toBe('list')
    expect(input.attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it('filters the options by the text and marks the match', async () => {
    const wrapper = mount(DouAutocomplete, {
      props: {
        options: ['Vue', 'Vite', 'VitePress', 'Bun'],
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('vi')
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(options()).toEqual(['Vite', 'VitePress'])
    expect(document.querySelector('.dou-autocomplete__match')!.textContent).toBe('Vi')

    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-activedescendant')).toBe(
      document.querySelectorAll('[role="option"]')[1]!.id,
    )
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')![0]).toEqual([{ value: 'VitePress' }])
    expect(wrapper.props('modelValue')).toBe('VitePress')
    expect(input.attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it('leaves Enter to the form while nothing is highlighted', async () => {
    const wrapper = mount(DouAutocomplete, { props: { options: ['Vue'] }, attachTo: document.body })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })

  it('fetches suggestions after a pause and drops stale answers', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn<(query: string) => Promise<string[]>>(async (query) => [
      `${query}-1`,
      `${query}-2`,
    ])
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        debounce: 100,
        minLength: 1,
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('a')
    await input.setValue('ab')
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('ab')
    expect(options()).toEqual(['ab-1', 'ab-2'])
    wrapper.unmount()
  })
  it('fetches for the chosen value before the list opens again', async () => {
    const fetch = vi.fn<(query: string) => string[]>((query) => [`${query}/a`, `${query}/b`])
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        modelValue: '/home',
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(options()).toEqual(['/home/a', '/home/b'])
    ;(document.querySelectorAll('[role="option"]')[0] as HTMLElement).click()
    await flushPromises()
    expect(input.attributes('aria-expanded')).toBe('false')
    // focus leaves and comes back: the suggestions are for `/home/a`, not `/home`
    await input.trigger('blur')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenLastCalledWith('/home/a')
    expect(options()).toEqual(['/home/a/a', '/home/a/b'])
    wrapper.unmount()
  })

  it('keeps the old list while it closes, and shows loading when it opens for a new value', async () => {
    let answer: ((list: string[]) => void) | undefined
    const fetch = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => (answer = resolve)),
    )
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        modelValue: '/home',
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
      global: { stubs: { transition: false } },
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    answer!(['/home/a', '/home/b'])
    await flushPromises()
    ;(document.querySelectorAll('[role="option"]')[0] as HTMLElement).click()
    await wrapper.vm.$nextTick()
    // fading out: still the list it was, not an empty box
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(options()).toEqual(['/home/a', '/home/b'])
    // the value was set from outside meanwhile: the old list isn't shown again
    await wrapper.setProps({ modelValue: '/srv' })
    await input.trigger('blur')
    await input.trigger('focus')
    await wrapper.vm.$nextTick()
    expect(fetch).toHaveBeenLastCalledWith('/srv')
    expect(options()).toEqual([])
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')
    answer!(['/srv/www'])
    await flushPromises()
    expect(options()).toEqual(['/srv/www'])
    wrapper.unmount()
  })

  it('tries again on focus after a fetch failed', async () => {
    let fail = true
    const fetch = vi.fn<(query: string) => Promise<string[]>>(async (query) => {
      if (fail) throw new Error('offline')
      return [`${query}/a`]
    })
    const wrapper = mount(DouAutocomplete, {
      props: { fetch, modelValue: '/home' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    fail = false
    await input.trigger('blur')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(options()).toEqual(['/home/a'])
    wrapper.unmount()
  })

  it('drops a pending fetch for the typed text when an option is chosen', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn<(query: string) => Promise<string[]>>(async (query) => [`${query}-1`])
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        debounce: 200,
        minLength: 1,
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('a')
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    // typed again, and an option of the old list picked before the pause is over
    await input.setValue('ab')
    ;(document.querySelectorAll('[role="option"]')[0] as HTMLElement).click()
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(wrapper.props('modelValue')).toBe('a-1')
    wrapper.unmount()
  })

  it('keeps the list open after a choice with `hideOnSelect` off, to step further in', async () => {
    let answer: ((list: string[]) => void) | undefined
    const fetch = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => (answer = resolve)),
    )
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        hideOnSelect: false,
        modelValue: '/home',
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    answer!(['/home/a', '/home/b'])
    await flushPromises()
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.props('modelValue')).toBe('/home/a')
    // the old suggestions are gone while the new ones load
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(options()).toEqual([])
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')
    expect(fetch).toHaveBeenLastCalledWith('/home/a')
    answer!(['/home/a/x'])
    await flushPromises()
    expect(options()).toEqual(['/home/a/x'])
    expect(input.attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })
})

describe('DouAutocomplete fetch cache invalidation & refresh', () => {
  it('invalidates the cache when `fetch` changes while closed and reloads on next focus', async () => {
    const fetchA = vi.fn<(query: string) => Promise<string[]>>(async () => ['model-a1', 'model-a2'])
    const fetchB = vi.fn<(query: string) => Promise<string[]>>(async () => ['model-b1', 'model-b2'])
    const wrapper = mount(DouAutocomplete, {
      props: { fetch: fetchA, modelValue: 'model' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(fetchA).toHaveBeenCalledTimes(1)
    expect(options()).toEqual(['model-a1', 'model-a2'])

    await input.trigger('blur')
    await wrapper.setProps({ fetch: fetchB })
    await flushPromises()
    expect(fetchB).not.toHaveBeenCalled()

    await input.trigger('focus')
    await flushPromises()
    expect(fetchB).toHaveBeenCalledTimes(1)
    expect(fetchB).toHaveBeenCalledWith('model')
    expect(options()).toEqual(['model-b1', 'model-b2'])
    wrapper.unmount()
  })

  it('reloads immediately when `fetch` changes while open and drops stale in-flight answers', async () => {
    let resolveA: ((list: string[]) => void) | undefined
    let resolveB: ((list: string[]) => void) | undefined
    const fetchA = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => (resolveA = resolve)),
    )
    const fetchB = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => (resolveB = resolve)),
    )
    const wrapper = mount(DouAutocomplete, {
      props: { fetch: fetchA, modelValue: 'gpt' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    expect(fetchA).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')

    // switch fetch while fetchA is still in flight
    await wrapper.setProps({ fetch: fetchB })
    expect(fetchB).toHaveBeenCalledTimes(1)
    expect(fetchB).toHaveBeenCalledWith('gpt')
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(options()).toEqual([])

    // fetchB settles first, then stale fetchA resolves later
    resolveB!(['claude-1', 'claude-2'])
    await flushPromises()
    expect(options()).toEqual(['claude-1', 'claude-2'])

    resolveA!(['gpt-stale'])
    await flushPromises()
    expect(options()).toEqual(['claude-1', 'claude-2'])
    wrapper.unmount()
  })

  it('reloads when `fetch` changes while focused even if the previous source returned empty', async () => {
    const fetchEmpty = vi.fn<(query: string) => Promise<string[]>>(async () => [])
    const fetchFull = vi.fn<(query: string) => Promise<string[]>>(async () => ['fresh-1'])
    const wrapper = mount(DouAutocomplete, {
      props: { fetch: fetchEmpty, modelValue: '' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(input.attributes('aria-expanded')).toBe('false')

    await wrapper.setProps({ fetch: fetchFull })
    await flushPromises()
    expect(fetchFull).toHaveBeenCalledTimes(1)
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(options()).toEqual(['fresh-1'])
    wrapper.unmount()
  })

  it('does not reload on `fetch` change after Escape, but fetches again on ArrowDown', async () => {
    const fetchA = vi.fn<(query: string) => Promise<string[]>>(async () => ['a-1'])
    const fetchB = vi.fn<(query: string) => Promise<string[]>>(async () => ['b-1'])
    const wrapper = mount(DouAutocomplete, {
      props: { fetch: fetchA, modelValue: '' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    await input.trigger('keydown', { key: 'Escape' })
    expect(input.attributes('aria-expanded')).toBe('false')

    await wrapper.setProps({ fetch: fetchB })
    await flushPromises()
    expect(fetchB).not.toHaveBeenCalled()

    await input.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(fetchB).toHaveBeenCalledTimes(1)
    expect(options()).toEqual(['b-1'])
    wrapper.unmount()
  })

  it('cleans up async state when `fetch` is removed in favor of static `options`', async () => {
    let resolveA: ((list: string[]) => void) | undefined
    const fetchA = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => (resolveA = resolve)),
    )
    const wrapper = mount(DouAutocomplete, {
      props: { fetch: fetchA, options: ['Vue', 'Vite'], modelValue: '' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')

    await wrapper.setProps({ fetch: undefined })
    await flushPromises()
    expect(document.querySelector('.dou-autocomplete__status')).toBeNull()
    expect(options()).toEqual(['Vue', 'Vite'])

    // late resolution from the removed fetch is ignored
    resolveA!(['stale-async'])
    await flushPromises()
    expect(options()).toEqual(['Vue', 'Vite'])
    wrapper.unmount()
  })

  it('exposes `invalidate()` to clear cache for the next open and drop pending requests', async () => {
    vi.useFakeTimers()
    let data = ['gpt-4']
    let resolveInFlight: ((list: string[]) => void) | undefined
    const fetch = vi.fn<(query: string) => Promise<string[]>>(async () => [...data])
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        debounce: 200,
        modelValue: '',
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      slots: { empty: () => '无匹配项' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(options()).toEqual(['gpt-4'])

    // cache hit without invalidate
    await input.trigger('blur')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)

    // invalidate while closed: does not fetch immediately, fetches on next focus
    await input.trigger('blur')
    data = ['claude-4', 'claude-4-mini']
    wrapper.vm.invalidate()
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)

    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(options()).toEqual(['claude-4', 'claude-4-mini'])

    // cancels a pending debounced fetch
    await input.setValue('c')
    wrapper.vm.invalidate()
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)

    // drops an in-flight request without flashing `#empty`
    const slowFetch = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => (resolveInFlight = resolve)),
    )
    await wrapper.setProps({ fetch: slowFetch })
    await input.trigger('blur')
    await input.trigger('focus')
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')
    wrapper.vm.invalidate()
    await wrapper.vm.$nextTick()
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(document.querySelector('.dou-autocomplete__status')).toBeNull()

    resolveInFlight!(['stale-model'])
    await flushPromises()
    expect(options()).toEqual([])
    wrapper.unmount()
  })

  it('exposes `refresh()` to reload immediately when closed or open, avoiding duplicate fetch on mid-flight focus', async () => {
    let data = ['v1-a']
    let resolveDeferred: ((list: string[]) => void) | undefined
    let deferred = false
    const fetch = vi.fn<(query: string) => Promise<string[]>>(() => {
      if (deferred) return new Promise((resolve) => (resolveDeferred = resolve))
      return Promise.resolve([...data])
    })
    const wrapper = mount(DouAutocomplete, {
      props: { fetch, modelValue: 'v' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(options()).toEqual(['v1-a'])

    // refresh while closed: fetches immediately, stays closed, and next focus hits fresh cache
    await input.trigger('blur')
    data = ['v2-a', 'v2-b']
    await wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(input.attributes('aria-expanded')).toBe('false')

    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(options()).toEqual(['v2-a', 'v2-b'])

    // refresh while open: clears old list, shows loading, then updates in place
    deferred = true
    const pendingOpen = wrapper.vm.refresh()
    await wrapper.vm.$nextTick()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(options()).toEqual([])
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')
    resolveDeferred!(['v3-a'])
    await pendingOpen
    await flushPromises()
    expect(options()).toEqual(['v3-a'])

    // focus while a refresh is in flight: shows loading without issuing a duplicate fetch
    await input.trigger('blur')
    const pendingClosed = wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(4)
    await input.trigger('focus')
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')
    resolveDeferred!(['v4-a'])
    await pendingClosed
    await flushPromises()
    expect(options()).toEqual(['v4-a'])
    wrapper.unmount()
  })

  it('handles concurrent `refresh()` calls and cancels pending debounce timers', async () => {
    vi.useFakeTimers()
    const resolvers: ((list: string[]) => void)[] = []
    const fetch = vi.fn<(query: string) => Promise<string[]>>(
      () => new Promise((resolve) => resolvers.push(resolve)),
    )
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        debounce: 200,
        modelValue: 'a',
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    expect(fetch).toHaveBeenCalledTimes(1)
    resolvers.shift()!(['a-0'])
    await flushPromises()

    // type to start a debounce timer, then call refresh() before debounce fires
    await input.setValue('ab')
    const p1 = wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenLastCalledWith('ab')

    // concurrent second refresh supersedes the first
    const p2 = wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(3)

    // first resolves early -> ignored, still loading
    resolvers[0]!(['stale-1'])
    await p1
    await wrapper.vm.$nextTick()
    expect(options()).toEqual([])
    expect(document.querySelector('.dou-autocomplete__status')!.textContent).toContain('加载中')

    // second resolves -> applied
    resolvers[1]!(['fresh-2'])
    await p2
    await flushPromises()
    expect(options()).toEqual(['fresh-2'])

    // advancing timers does not trigger the cancelled debounce timer
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })

  it('respects disabled, readonly, minLength, and static options in `refresh()` and `invalidate()`', async () => {
    // static options mode (no fetch): safe no-op
    const staticWrapper = mount(DouAutocomplete, {
      props: { options: ['Vue', 'Vite'] },
      attachTo: document.body,
    })
    const staticInput = staticWrapper.get('input')
    await staticInput.trigger('focus')
    staticWrapper.vm.invalidate()
    await staticWrapper.vm.refresh()
    expect(options()).toEqual(['Vue', 'Vite'])
    staticWrapper.unmount()

    // disabled & readonly: clears cache without fetching while locked
    let data = ['m1']
    const fetch = vi.fn<(query: string) => Promise<string[]>>(async () => [...data])
    const wrapper = mount(DouAutocomplete, {
      props: { fetch, modelValue: 'm', minLength: 1 },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(options()).toEqual(['m1'])
    await input.trigger('blur')

    data = ['m2']
    await wrapper.setProps({ disabled: true })
    await wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ disabled: false, readonly: true })
    await input.trigger('focus')
    await wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(1)
    await input.trigger('blur')

    // unlocking and focusing fetches fresh data because refresh() invalidated the stale cache
    await wrapper.setProps({ readonly: false })
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(options()).toEqual(['m2'])

    // below minLength: refresh() does not call fetch
    await wrapper.setProps({ modelValue: '' })
    await wrapper.vm.refresh()
    expect(fetch).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('recovers cleanly when `refresh()` fails and clears cache when `fetch` changes while locked', async () => {
    let fail = false
    const fetchA = vi.fn<(query: string) => Promise<string[]>>(async () => {
      if (fail) throw new Error('network error')
      return ['a-1']
    })
    const fetchB = vi.fn<(query: string) => Promise<string[]>>(async () => ['b-1'])
    const wrapper = mount(DouAutocomplete, {
      props: { fetch: fetchA, modelValue: 'm' },
      slots: { empty: () => '无匹配项' },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(options()).toEqual(['a-1'])

    // refresh failure resolves safely without unhandled rejection and does not cache the failure
    fail = true
    await expect(wrapper.vm.refresh()).resolves.toBeUndefined()
    await flushPromises()
    expect(options()).toEqual([])
    expect(input.attributes('aria-expanded')).toBe('false')

    fail = false
    await input.trigger('blur')
    await input.trigger('focus')
    await flushPromises()
    expect(fetchA).toHaveBeenCalledTimes(3)
    expect(options()).toEqual(['a-1'])

    // switching `fetch` while disabled invalidates stale cache without calling `fetchB` until unlocked
    await input.trigger('blur')
    await wrapper.setProps({ disabled: true, fetch: fetchB })
    await flushPromises()
    expect(fetchB).not.toHaveBeenCalled()

    await wrapper.setProps({ disabled: false })
    await input.trigger('focus')
    await flushPromises()
    expect(fetchB).toHaveBeenCalledTimes(1)
    expect(options()).toEqual(['b-1'])

    // invalidate() followed immediately by refresh() while open keeps the popup open and reloads
    await wrapper.vm.refresh()
    wrapper.vm.invalidate()
    const pending = wrapper.vm.refresh()
    await pending
    await flushPromises()
    expect(input.attributes('aria-expanded')).toBe('true')
    expect(options()).toEqual(['b-1'])
    wrapper.unmount()
  })

  it('clears the previous `fetchedFor` key when a later query fails, so reverting to it fetches again', async () => {
    const fetch = vi.fn<(query: string) => Promise<string[]>>(async (query) => {
      if (query === 'ab') throw new Error('offline')
      return [`${query}-1`]
    })
    const wrapper = mount(DouAutocomplete, {
      props: {
        fetch,
        debounce: 0,
        modelValue: 'a',
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(options()).toEqual(['a-1'])

    // a new query fails and clears `fetched`, which must also clear `fetchedFor`
    await input.setValue('ab')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(options()).toEqual([])

    // reverting to the earlier cached query must fetch again instead of hitting an empty cache
    await input.trigger('blur')
    await wrapper.setProps({ modelValue: 'a' })
    await input.trigger('focus')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch).toHaveBeenLastCalledWith('a')
    expect(options()).toEqual(['a-1'])
    wrapper.unmount()
  })
})

describe('DouAutocomplete highlight', () => {
  it('keeps the highlight when the parent passes an equal list again', async () => {
    const wrapper = mount(DouAutocomplete, {
      props: {
        modelValue: '',
        options: ['Vue', 'Vite', 'VitePress'],
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('vi')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    const second = document.querySelectorAll('[role="option"]')[1]!.id
    expect(input.attributes('aria-activedescendant')).toBe(second)
    await wrapper.setProps({ options: ['Vue', 'Vite', 'VitePress'] })
    expect(input.attributes('aria-activedescendant')).toBe(second)
    wrapper.unmount()
  })

  it('leaves Enter to the input method while composing', async () => {
    const wrapper = mount(DouAutocomplete, {
      props: {
        options: ['上海', '上海虹桥'],
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const input = wrapper.get('input')
    await input.trigger('focus')
    await input.setValue('上')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    await input.trigger('keydown', { key: 'Enter', keyCode: 229 })
    expect(wrapper.props('modelValue')).toBe('上')
    wrapper.unmount()
  })

  it('runs over several lines when multiline', async () => {
    const wrapper = mount(DouAutocomplete, {
      props: {
        options: ['Vue', 'Vite'],
        multiline: true,
        'onUpdate:modelValue': (v: string) => wrapper.setProps({ modelValue: v }),
      },
      attachTo: document.body,
    })
    const area = wrapper.get('textarea')
    expect(area.attributes('role')).toBe('combobox')
    await area.trigger('focus')
    await area.trigger('keydown', { key: 'Escape' })
    expect(area.attributes('aria-expanded')).toBe('false')
    // With the list closed the arrows are left to the caret.
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    area.element.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    expect(area.attributes('aria-expanded')).toBe('false')
    await area.setValue('v')
    expect(area.attributes('aria-expanded')).toBe('true')
    await area.trigger('keydown', { key: 'ArrowDown' })
    await area.trigger('keydown', { key: 'Enter' })
    expect(wrapper.props('modelValue')).toBe('Vue')
    wrapper.unmount()
  })
})

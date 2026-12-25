import { effectScope, nextTick, ref, shallowRef, watch } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { observeText } from '../../components/ellipsis/measure'
import { useAutosize } from '../../components/textarea/autosize'
import { useTextMeasure } from '../../composables/use-text-measure'
import { onFontsLoaded, watchFontHost } from '../font-loading'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'fonts')
})

it('keeps font events and cleanups local to the owner document', () => {
  const first = new EventTarget()
  const second = new EventTarget()
  const other = document.implementation.createHTMLDocument()
  Object.defineProperty(document, 'fonts', { configurable: true, value: first })
  Object.defineProperty(other, 'fonts', { value: second })
  const refresh = vi.fn<() => void>()
  const stop = onFontsLoaded(document, refresh)
  const stopOther = onFontsLoaded(other, refresh)
  first.dispatchEvent(new Event('loadingdone'))
  expect(refresh).toHaveBeenCalledTimes(1)
  stop()
  first.dispatchEvent(new Event('loadingdone'))
  expect(refresh).toHaveBeenCalledTimes(1)
  second.dispatchEvent(new Event('loadingdone'))
  expect(refresh).toHaveBeenCalledTimes(2)
  stopOther()
})

it('isolates errors without silencing subsequent font subscribers', () => {
  const fonts = new EventTarget()
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  const error = new Error('watcher failed')
  const report = vi.fn<(error: unknown) => void>()
  vi.stubGlobal('reportError', report)
  const next = vi.fn<() => void>()
  const stop = onFontsLoaded(document, () => {
    throw error
  })
  const stopNext = onFontsLoaded(document, next)
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(report).toHaveBeenCalledWith(error)
  expect(next).toHaveBeenCalledOnce()
  stop()
  stopNext()
})

it('shares first-layout observation until the last detached target is disposed', () => {
  const create = vi.fn<() => void>()
  const observe = vi.fn<() => void>()
  const unobserve = vi.fn<() => void>()
  const disconnect = vi.fn<() => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor() {
        create()
      }
      observe = observe
      unobserve = unobserve
      disconnect = disconnect
    },
  )
  const stops = Array.from({ length: 100 }, () =>
    watchFontHost(document.createElement('div'), () => undefined),
  )
  expect(create).toHaveBeenCalledOnce()
  expect(observe).toHaveBeenCalledTimes(100)
  stops.slice(1).forEach((stop) => stop())
  expect(disconnect).not.toHaveBeenCalled()
  // Simulate a navigation while the previous document still has a pending target.
  const other = document.implementation.createHTMLDocument()
  Object.defineProperty(other, 'defaultView', { value: window })
  const stopOther = watchFontHost(other.createElement('div'), () => undefined)
  expect(create).toHaveBeenCalledTimes(2)
  stops[0]!()
  expect(unobserve).toHaveBeenCalledTimes(100)
  expect(disconnect).toHaveBeenCalledOnce()
  const stop = watchFontHost(document.createElement('div'), () => undefined)
  expect(create).toHaveBeenCalledTimes(3)
  stop()
  stopOther()
  expect(disconnect).toHaveBeenCalledTimes(3)
})

it('shares and releases the fallback observer without ResizeObserver', () => {
  vi.stubGlobal('ResizeObserver', undefined)
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
  const stops = Array.from({ length: 100 }, () =>
    watchFontHost(document.createElement('div'), () => undefined),
  )
  expect(observe).toHaveBeenCalledExactlyOnceWith(document, { childList: true, subtree: true })
  stops.forEach((stop) => stop())
  expect(disconnect).toHaveBeenCalledOnce()
})

it.each(['disconnect', 'connect'])(
  'does not retain a new subscription on synchronous disposal during %s',
  async (phase) => {
    const host = document.createElement('div')
    document.body.append(host)
    const released = vi.fn<() => void>()
    const release = vi.fn<() => void>()
    const stop = watchFontHost(host, (_, moving) => {
      if (!moving)
        return {
          stop: () => {
            released()
            if (phase === 'disconnect') stop()
          },
        }
      stop()
      return { stop: release }
    })
    // Simulate adoption independently of happy-dom's iframe implementation.
    const other = document.implementation.createHTMLDocument()
    Object.defineProperty(other, 'defaultView', { value: window })
    Object.defineProperty(host, 'ownerDocument', { value: other })
    host.remove()
    await vi.waitFor(() => expect(released).toHaveBeenCalledOnce())
    expect(release).toHaveBeenCalledTimes(phase === 'connect' ? 1 : 0)
  },
)

it('keeps the replacement Canvas measurement when a synchronous watcher switches targets during adoption', async () => {
  vi.stubGlobal('ResizeObserver', undefined)
  let created = 0
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const width = ++created
    return { measureText: () => ({ width }) } as unknown as CanvasRenderingContext2D
  })
  const first = document.createElement('div')
  const replacement = document.createElement('div')
  document.body.append(first, replacement)
  const target = shallowRef(first)
  const scope = effectScope()
  const width = scope.run(() => useTextMeasure(target))!
  expect(width.value?.('x')).toBe(1)
  const stop = watch(
    width,
    (fn) => {
      if (fn?.('x') === 2) target.value = replacement
    },
    { flush: 'sync' },
  )
  const other = document.implementation.createHTMLDocument()
  Object.defineProperty(other, 'defaultView', { value: window })
  Object.defineProperty(first, 'ownerDocument', { value: other })
  first.remove()
  await vi.waitFor(() => expect(target.value).toBe(replacement))
  expect(width.value?.('x')).toBe(3)
  expect(first.childElementCount).toBe(0)
  expect(replacement.childElementCount).toBe(1)
  stop()
  scope.stop()
  expect(width.value).toBeUndefined()
  replacement.remove()
})

it('observes each shared ancestor once and releases it with the last host', () => {
  const host = document.createElement('div')
  const sibling = document.createElement('div')
  const parent = document.createElement('section')
  parent.append(host, sibling)
  document.body.append(parent)
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
  const connect = vi.fn<() => { check: () => void; stop: () => void }>(() => ({
    check: () => {},
    stop: () => {},
  }))
  const normal = watchFontHost(host, connect)
  const bold = watchFontHost(host, connect)
  const other = watchFontHost(sibling, connect)
  expect(observe.mock.calls.map(([target]) => target)).toEqual([
    host,
    parent,
    document.body,
    document.documentElement,
    sibling,
  ])
  normal()
  expect(disconnect).not.toHaveBeenCalled()
  bold()
  expect(disconnect).toHaveBeenCalledOnce()
  other()
  expect(disconnect).toHaveBeenCalledTimes(5)
  parent.remove()
})

it('shares one listener across Canvas, clamped text and fallback fields without merging their queues', async () => {
  const fonts = new EventTarget()
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  const add = vi.spyOn(fonts, 'addEventListener')
  const remove = vi.spyOn(fonts, 'removeEventListener')
  vi.stubGlobal('CSS', { supports: () => false })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D,
  )
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  const canvas = effectScope()
  const fields = effectScope()
  const width = canvas.run(() => useTextMeasure(document.createElement('div')))!
  const el = document.createElement('span')
  const update = vi.fn<(truncated: boolean) => void>()
  const text = observeText({
    el,
    sample: document.createElement('span'),
    metrics: document.createElement('span'),
    toggle: () => undefined,
    update,
  })!
  const field = shallowRef<HTMLTextAreaElement | null>(null)
  fields.run(() => useAutosize(field, ref('')))
  field.value = document.createElement('textarea')
  await nextTick()
  expect(add).toHaveBeenCalledTimes(1)
  const before = width.value
  fonts.dispatchEvent(new Event('loadingdone'))
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(width.value).not.toBe(before)
  expect(update).toHaveBeenCalledTimes(1)
  expect(frame).toHaveBeenCalledTimes(2)
  for (const [flush] of frame.mock.calls) flush(0)
  expect(update).toHaveBeenCalledTimes(2)
  fields.stop()
  canvas.stop()
  expect(remove).not.toHaveBeenCalled()
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(frame).toHaveBeenCalledTimes(3)
  text.stop()
  expect(remove).toHaveBeenCalledExactlyOnceWith('loadingdone', add.mock.calls[0]![1])
})

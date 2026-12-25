import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { observeText } from '../../components/ellipsis/measure'
import { useAutosize } from '../../components/textarea/autosize'
import { useTextMeasure } from '../../composables/use-text-measure'
import { onFontsLoaded, watchFontStyles } from '../font-loading'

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

it('observes the inheritance chain once per host and releases it with the last style', () => {
  const host = document.createElement('div')
  const parent = document.createElement('section')
  parent.append(host)
  document.body.append(parent)
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
  const normal = watchFontStyles(host, document.createElement('span'), null, vi.fn())!
  const bold = watchFontStyles(host, document.createElement('span'), null, vi.fn())!
  expect(observe.mock.calls).toEqual([
    [host, { attributes: true, childList: false }],
    [parent, { attributes: true, childList: true }],
    [document.body, { attributes: true, childList: true }],
    [document.documentElement, { attributes: true, childList: true }],
  ])
  disconnect.mockClear()
  normal.stop()
  expect(disconnect).not.toHaveBeenCalled()
  bold.stop()
  expect(disconnect).toHaveBeenCalledOnce()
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

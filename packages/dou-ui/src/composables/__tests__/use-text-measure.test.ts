import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useTextMeasure } from '../use-text-measure'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'fonts')
})

it('shares font and resize notifications across styles and removes detached probes', async () => {
  const fonts = new EventTarget()
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })
  const listen = vi.spyOn(fonts, 'addEventListener')
  const remove = vi.spyOn(fonts, 'removeEventListener')
  const observe = vi.fn<(el: Element) => void>()
  const unobserve = vi.fn<(el: Element) => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = observe
      unobserve = unobserve
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        measureText: (text: string) => ({ width: text.length * 8 }),
      }) as unknown as CanvasRenderingContext2D,
  )
  const host = document.createElement('div')
  document.body.append(host)
  const target = shallowRef<HTMLElement>()
  const scope = effectScope()
  const [normal, bold] = scope.run(
    () => [useTextMeasure(target), useTextMeasure(target, { fontWeight: '600' })] as const,
  )!
  expect(normal.value).toBeUndefined()
  target.value = host
  expect(normal.value?.('123')).toBe(24)
  await nextTick()
  expect(listen).toHaveBeenCalledTimes(1)
  expect(observe).toHaveBeenCalledTimes(2)
  fonts.dispatchEvent(new Event('loadingdone'))
  const first = normal.value
  expect(first?.('123')).toBe(24)
  expect(bold.value?.('123')).toBe(24)
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(normal.value).not.toBe(first)
  target.value = document.body.appendChild(document.createElement('div'))
  await nextTick()
  expect(host.childElementCount).toBe(0)
  scope.stop()
  expect(unobserve).toHaveBeenCalledTimes(4)
  expect(remove).toHaveBeenCalledTimes(1)
  expect(normal.value).toBeUndefined()
  expect(target.value.childElementCount).toBe(0)
  target.value.remove()
  host.remove()
})

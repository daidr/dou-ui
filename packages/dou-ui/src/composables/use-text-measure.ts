import { shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'

// One observer and one font subscription per document, including for grids
// with several text styles. Neither depends on the number of rows or cells.
const observers = new WeakMap<Document, ReturnType<typeof createObserver>>()

function createObserver(doc: Document) {
  const probes = new Map<Element, () => void>()
  const Resize = doc.defaultView?.ResizeObserver
  const observer =
    Resize &&
    new Resize((entries) => {
      for (const entry of entries) probes.get(entry.target)?.()
    })
  // A unicode-range face can load without changing the sample's width.
  const refresh = () => probes.forEach((update) => update())
  doc.fonts?.addEventListener('loadingdone', refresh)
  return (probe: HTMLElement, update: () => void) => {
    probes.set(probe, update)
    // The initial notification runs after all styles and probes are in place.
    if (observer) observer.observe(probe)
    else update()
    return () => {
      observer?.unobserve(probe)
      probes.delete(probe)
      if (!probes.size) {
        doc.fonts?.removeEventListener('loadingdone', refresh)
        observers.delete(doc)
      }
    }
  }
}

/** Width in CSS pixels, refreshed when the inherited font changes. Undefined before mount or without Canvas. */
export function useTextMeasure(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  style: Partial<Pick<CSSStyleDeclaration, 'fontSize' | 'fontStyle' | 'fontWeight'>> = {},
) {
  const measure = shallowRef<(text: string) => number>()
  watch(
    () => toValue(target),
    (el, _, cleanup) => {
      if (!el) return
      const doc = el.ownerDocument
      let context: CanvasRenderingContext2D | null
      try {
        context = doc.createElement('canvas').getContext('2d')
      } catch {
        return
      }
      if (!context) return
      // Never contribute to scroll extents, even in a very narrow viewport.
      const box = doc.createElement('span')
      box.setAttribute('aria-hidden', 'true')
      box.style.cssText =
        'position:absolute;inset:0 auto auto 0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none'
      const probe = doc.createElement('span')
      probe.style.cssText = 'display:block;width:max-content;white-space:pre;line-height:1'
      Object.assign(probe.style, style)
      probe.textContent = '0123456789.-+EeWi发布'
      box.append(probe)
      el.append(box)
      const update = () => {
        const font = doc.defaultView?.getComputedStyle(probe)
        if (!font) return
        // `font` can be empty with e.g. font-variant-numeric: tabular-nums.
        context.font = `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`
        context.letterSpacing = font.letterSpacing === 'normal' ? '0px' : font.letterSpacing
        measure.value = (text) => context.measureText(text).width
      }
      let observe = observers.get(doc)
      if (!observe) observers.set(doc, (observe = createObserver(doc)))
      const stop = observe(probe, update)
      cleanup(() => {
        stop()
        box.remove()
        measure.value = undefined
      })
    },
    { immediate: true, flush: 'post' },
  )
  return measure
}

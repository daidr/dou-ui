import { shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { onFontsLoaded, watchFontHost } from '../utils/font-loading'

// One resize observer and one font subscription per document, including for grids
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
  const stopFonts = onFontsLoaded(doc, refresh)
  return (probe: HTMLElement, update: (force?: boolean) => void) => {
    probes.set(probe, () => update(true))
    observer?.observe(probe)
    // Parent onMounted callbacks can export a sheet before the first resize.
    update()
    return () => {
      observer?.unobserve(probe)
      probes.delete(probe)
      if (!probes.size) {
        stopFonts()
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
      cleanup(
        watchFontHost(el, (doc) => {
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
          let previous = ''
          let published: ((text: string) => number) | undefined
          const update = (force = false) => {
            const font = doc.defaultView?.getComputedStyle(probe)
            if (!font) return
            // `font` can be empty with e.g. font-variant-numeric: tabular-nums.
            const shorthand = `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`
            const spacing = font.letterSpacing === 'normal' ? '0px' : font.letterSpacing
            const key = `${shorthand} ${spacing}`
            if (!force && previous === key) return
            previous = key
            context.font = shorthand
            context.letterSpacing = spacing
            published = (text) => context.measureText(text).width
            measure.value = published
          }
          let observe = observers.get(doc)
          if (!observe) observers.set(doc, (observe = createObserver(doc)))
          const stop = observe(probe, update)
          return {
            probe,
            check: () => update(),
            stop() {
              stop()
              box.remove()
              // Publishing above can synchronously switch the target again.
              if (measure.value === published) measure.value = undefined
            },
          }
        }),
      )
    },
    { immediate: true, flush: 'sync' },
  )
  return measure
}

import { computed, watch, type Ref } from 'vue'
import { onFontsLoaded, watchFontHost } from '../../utils/font-loading'
import type { TextareaAutosize } from './textarea'

type Measure = () => { el: HTMLTextAreaElement; min: number; max: number; border: number } | null
const px = (v: string) => Number.parseFloat(v) || 0
const fitted = new WeakMap<HTMLTextAreaElement, string>()

// Read the metrics, collapse all fields, then read all scroll heights before
// writing any heights. In particular, a panel of fields opens in one pass.
function fit(measures: Iterable<Measure>) {
  const fields = Array.from(measures, (measure) => measure()).filter((field) => field !== null)
  for (const { el } of fields) {
    el.style.overflowY = 'hidden'
    el.style.height = 'auto'
  }
  const contents = fields.map(({ el }) => el.scrollHeight)
  fields.forEach(({ el, min, max, border }, index) => {
    const content = contents[index]!
    el.style.height = `${Math.min(Math.max(content, min), max) + border}px`
    // An editor without a row limit can still have a CSS max-height.
    el.style.overflowY = content > max || max === Infinity ? 'auto' : 'hidden'
    fitted.set(el, el.style.cssText)
  })
}

const queue = new Set<Measure>()
function fitLater(measure: Measure) {
  if (!queue.size)
    queueMicrotask(() => {
      fit(queue)
      queue.clear()
    })
  queue.add(measure)
}

// Layout changes and late fonts share a frame across all fallback fields in
// the same document. Input still fits before paint, including IME pre-edit.
function createLayoutQueue(doc: Document) {
  const view = doc.defaultView!
  const fields = new Set<Measure>()
  const pending = new Set<Measure>()
  let frame: number | undefined
  function schedule(measure: Measure) {
    pending.add(measure)
    frame ??= view.requestAnimationFrame(() => {
      frame = undefined
      fit(pending)
      pending.clear()
    })
  }
  const stopFonts = onFontsLoaded(doc, () => fields.forEach(schedule))
  return {
    schedule,
    add(measure: Measure) {
      fields.add(measure)
    },
    remove(measure: Measure) {
      fields.delete(measure)
      pending.delete(measure)
      if (!fields.size) {
        stopFonts()
        layouts.delete(doc)
      }
      if (!pending.size && frame !== undefined) {
        view.cancelAnimationFrame(frame)
        frame = undefined
      }
    },
  }
}
const layouts = new WeakMap<Document, ReturnType<typeof createLayoutQueue>>()

function fontKey(font: CSSStyleDeclaration) {
  return `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily} ${font.letterSpacing} ${font.wordSpacing}`
}

function observe(el: HTMLTextAreaElement, measure: Measure, fontChanged: () => boolean) {
  const doc = el.ownerDocument
  const layout = layouts.get(doc) ?? createLayoutQueue(doc)
  layouts.set(doc, layout)
  layout.add(measure)
  const input = (event: Event) => {
    // v-model defers only the composition updates.
    if ((event as InputEvent).isComposing) fitLater(measure)
  }
  el.addEventListener('input', input)

  // The textarea can stay the same size when the theme switches to another
  // already-loaded font or changes only the line height. The theme gives the
  // sample the same line height as the field. Keep it clipped and draft-free.
  const clip = doc.createElement('span')
  clip.dataset.douAutosize = ''
  clip.ariaHidden = 'true'
  clip.style.cssText = 'position:absolute;overflow:hidden;visibility:hidden;width:0;height:0'
  const sample = doc.createElement('span')
  sample.style.cssText =
    'display:inline-block;white-space:nowrap;font-size:max(var(--dou-font-size-input-min, 0px), 1em)'
  sample.textContent = 'Wi0中'
  clip.append(sample)
  el.after(clip)
  let width: number | undefined
  let insets: number | undefined
  const observer =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.target === el) {
              // Padding and borders change the available area even when the
              // width is fixed. A height written by fit changes both boxes by
              // the same amount and must not schedule another measurement.
              const outer = entry.borderBoxSize?.[0]
              const inner = entry.contentBoxSize?.[0]
              const nextInsets = outer && inner ? outer.blockSize - inner.blockSize : undefined
              if (entry.contentRect.width === width && insets === nextInsets) continue
              width = entry.contentRect.width
              insets = nextInsets
            }
            layout.schedule(measure)
          }
        })
  // A font switch can affect only characters outside the sample. Keep the
  // draft out of the probe and ignore our own height and overflow writes.
  if (observer) {
    observer.observe(el)
    observer.observe(sample)
  }
  return {
    check(styleTarget?: HTMLElement) {
      if (styleTarget === el && fitted.get(el) === el.style.cssText) return
      if (!observer || fontChanged()) layout.schedule(measure)
    },
    stop(moving = false) {
      observer?.disconnect()
      fitted.delete(el)
      clip.remove()
      el.removeEventListener('input', input)
      layout.remove(measure)
      queue.delete(measure)
      if (!moving) {
        el.style.height = ''
        el.style.overflowY = ''
      }
    },
  }
}

/** Native `field-sizing` follows wrapping, fonts and composition directly.
 * Only observe mounted, growing textareas where it isn't available. */
export function useAutosize(
  field: Readonly<Ref<HTMLInputElement | HTMLTextAreaElement | null>>,
  value: Ref<string>,
  range: () => TextareaAutosize | null = () => ({}),
) {
  if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return () => {}
  const active = computed(() => {
    const el = field.value
    return range() && el?.tagName === 'TEXTAREA' ? (el as HTMLTextAreaElement) : null
  })
  let measuredFont = ''
  const measure: Measure = () => {
    const el = active.value
    const rows = range()
    if (!el?.isConnected || !rows) return null
    const style = getComputedStyle(el)
    measuredFont = fontKey(style)
    const line = Number.parseFloat(style.lineHeight) || 20
    const padding = px(style.paddingTop) + px(style.paddingBottom)
    const border = px(style.borderTopWidth) + px(style.borderBottomWidth)
    const min = (rows.minRows ?? 1) * line + padding
    const max = rows.maxRows ? Math.max(min, rows.maxRows * line + padding) : Infinity
    return { el, min, max, border }
  }
  watch(
    active,
    (el, _, cleanup) => {
      if (el)
        cleanup(
          watchFontHost(el, (_doc, moving) => {
            const binding = observe(
              el,
              measure,
              () => fontKey(getComputedStyle(el)) !== measuredFont,
            )
            if (moving) fitLater(measure)
            return binding
          }),
        )
    },
    { flush: 'post' },
  )
  watch(
    [active, value, () => range()?.minRows, () => range()?.maxRows],
    () => {
      if (active.value) fitLater(measure)
    },
    { flush: 'post' },
  )
  return () => fit([measure])
}

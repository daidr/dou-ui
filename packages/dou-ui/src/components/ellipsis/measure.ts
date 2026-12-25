interface Measurement {
  el: HTMLElement
  sample: HTMLElement
  toggle: () => 'expanded' | 'collapsed' | undefined
  update: (truncated: boolean) => void
}

// A font change or column resize can invalidate every row together. Take
// all toggles out of flow first, then read the actual collapsed slot once.
function measure(items: Measurement[] | Set<Measurement>) {
  const toggled: HTMLElement[] = []
  const expanded = new Map<HTMLElement, number>()
  for (const { el, toggle } of items) {
    const state = toggle()
    if (!state) continue
    toggled.push(el)
    if (state === 'expanded' && el.parentElement) expanded.set(el.parentElement, el.offsetHeight)
  }
  // Keep expanded articles in flow. Even a synchronous collapse + restore
  // can reset scrollTop when the browser computes the shorter layout.
  for (const [root, height] of expanded)
    root.style.setProperty('--dou-ellipsis-measured-height', `${height}px`)
  for (const el of toggled) el.setAttribute('data-measuring', '')
  try {
    for (const { el, update } of items) update(el.scrollHeight > el.clientHeight + 1)
  } finally {
    for (const el of toggled) el.removeAttribute('data-measuring')
    for (const root of expanded.keys()) root.style.removeProperty('--dou-ellipsis-measured-height')
  }
}

const queues = new WeakMap<Document, ReturnType<typeof createQueue>>()

function createQueue(doc: Document) {
  const view = doc.defaultView!
  const targets = new Map<Element, Measurement>()
  const pending = new Set<Measurement>()
  let frame: number | undefined

  function flush() {
    frame = undefined
    measure(pending)
    pending.clear()
  }
  function schedule(item: Measurement) {
    pending.add(item)
    frame ??= view.requestAnimationFrame(flush)
  }
  function onFonts() {
    for (const [target, item] of targets) if (target === item.el) schedule(item)
  }

  // A clamped box can keep its size while its scrollHeight changes. Observe
  // an inherited sample for cached fonts, and listen for late glyphs that
  // aren't in the sample. Share both observers within the owner document.
  const observer =
    view.ResizeObserver &&
    new view.ResizeObserver((entries) => {
      for (const entry of entries) {
        const item = targets.get(entry.target)
        if (item) schedule(item)
      }
    })
  doc.fonts?.addEventListener?.('loadingdone', onFonts)
  if (doc.fonts?.status === 'loading') void doc.fonts.ready.then(onFonts)

  return (item: Measurement) => {
    for (const target of [item.el, item.sample]) {
      targets.set(target, item)
      observer?.observe(target)
    }
    return {
      schedule: () => schedule(item),
      stop() {
        pending.delete(item)
        for (const target of [item.el, item.sample]) {
          targets.delete(target)
          observer?.unobserve(target)
        }
        if (targets.size) return
        if (frame !== undefined) view.cancelAnimationFrame(frame)
        observer?.disconnect()
        doc.fonts?.removeEventListener?.('loadingdone', onFonts)
        queues.delete(doc)
      },
    }
  }
}

export function observeText(item: Measurement) {
  measure([item])
  const doc = item.el.ownerDocument
  if (!doc.defaultView) return
  let observe = queues.get(doc)
  if (!observe) {
    observe = createQueue(doc)
    queues.set(doc, observe)
  }
  return observe(item)
}

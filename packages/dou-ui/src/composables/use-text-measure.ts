import { shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'

// One resize observer and one font subscription per document, including for grids
// with several text styles. Neither depends on the number of rows or cells.
const observers = new WeakMap<Document, ReturnType<typeof createObserver>>()

function createObserver(doc: Document) {
  const probes = new Map<Element, () => void>()
  const hosts = new Map<
    HTMLElement,
    { changes: MutationObserver; checks: Map<HTMLElement, () => void>; reconnect: () => void }
  >()
  const Mutation = doc.defaultView?.MutationObserver
  const Resize = doc.defaultView?.ResizeObserver
  const observer =
    Resize &&
    new Resize((entries) => {
      for (const entry of entries) probes.get(entry.target)?.()
    })
  // A unicode-range face can load without changing the sample's width.
  const refresh = () => probes.forEach((update) => update())
  doc.fonts?.addEventListener('loadingdone', refresh)
  return (host: HTMLElement, probe: HTMLElement, update: (force?: boolean) => void) => {
    // A cached font covering only some characters can leave the probe unchanged.
    // Watch attributes on the inheritance chain, never a grid's subtree.
    let group = hosts.get(host)
    if (!group && Mutation) {
      const checks = new Map<HTMLElement, () => void>()
      const chain = new Set<Node>()
      let detached = false
      const changes = new Mutation((records) => {
        if (detached && !host.isConnected) return
        const moved = records.some((record) => {
          for (const node of record.removedNodes) if (chain.has(node)) return true
          return false
        })
        if (detached || moved) bind()
        else if (!records.some((record) => record.type === 'attributes')) return
        checks.forEach((check) => check())
      })
      // A Teleport can move any ancestor without changing the host ref.
      function bind() {
        changes.disconnect()
        chain.clear()
        // Re-arm resize detection while detached (e.g. KeepAlive), so the
        // first nonzero layout restores the chain even at the same width.
        detached = !host.isConnected
        if (detached) {
          if (observer) {
            for (const node of checks.keys()) {
              observer.unobserve(node)
              observer.observe(node)
            }
          } else changes.observe(doc, { childList: true, subtree: true })
          return
        }
        for (let el: HTMLElement | null = host; el; el = el.parentElement) {
          chain.add(el)
          changes.observe(el, { attributes: true, childList: el !== host })
        }
      }
      bind()
      group = {
        changes,
        checks,
        reconnect: () => {
          if (detached && host.isConnected) bind()
        },
      }
      hosts.set(host, group)
    }
    group?.checks.set(probe, update)
    probes.set(probe, () => {
      group?.reconnect()
      update(true)
    })
    observer?.observe(probe)
    // Parent onMounted callbacks can export a sheet before the first resize.
    update()
    return () => {
      group?.checks.delete(probe)
      if (group && !group.checks.size) {
        group.changes.disconnect()
        hosts.delete(host)
      }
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
      let previous = ''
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
        measure.value = (text) => context.measureText(text).width
      }
      let observe = observers.get(doc)
      if (!observe) observers.set(doc, (observe = createObserver(doc)))
      const stop = observe(el, probe, update)
      cleanup(() => {
        stop()
        box.remove()
        measure.value = undefined
      })
    },
    { immediate: true, flush: 'sync' },
  )
  return measure
}

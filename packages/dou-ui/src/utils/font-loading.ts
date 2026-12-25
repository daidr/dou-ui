type Refresh = () => void
type Check = (styleTarget?: HTMLElement) => void

// Keep the isolation of separate DOM listeners: a failing synchronous
// watcher must not prevent the other components from receiving the event.
function notify(callbacks: Set<Check>, styleTarget?: HTMLElement) {
  // Snapshot before invoking user code, which may replace subscriptions.
  const current = Array.from(callbacks)
  for (const refresh of current) {
    if (!callbacks.has(refresh)) continue
    try {
      refresh(styleTarget)
    } catch (error) {
      if (typeof reportError === 'function') reportError(error)
      else
        queueMicrotask(() => {
          throw error
        })
    }
  }
}

function sharedEvent<T extends EventTarget>(type: string) {
  const listeners = new WeakMap<T, { callbacks: Set<Refresh>; fire: Refresh }>()
  return (target: T | undefined, refresh: Refresh) => {
    if (!target?.addEventListener) return () => {}
    let group = listeners.get(target)
    if (!group) {
      const callbacks = new Set<Refresh>()
      const fire = () => notify(callbacks)
      target.addEventListener(type, fire)
      listeners.set(target, (group = { callbacks, fire }))
    }
    const { callbacks, fire } = group
    callbacks.add(refresh)
    return () => {
      if (!callbacks.delete(refresh) || callbacks.size) return
      target.removeEventListener(type, fire)
      listeners.delete(target)
    }
  }
}

const loaded = sharedEvent<FontFaceSet>('loadingdone')
const resized = sharedEvent<Window>('resize')

export function onFontsLoaded(doc: Document, refresh: Refresh) {
  return loaded(doc.fonts, refresh)
}

// One observer per ancestor, never the entire grid subtree. Index removals
// by direct child so a batch of unrelated sibling inserts is scanned once.
function observeNode(el: HTMLElement, Mutation: typeof MutationObserver) {
  const children = new Map<Node, Set<Refresh>>()
  const attributes = new Set<Check>()
  const observer = new Mutation((records) => {
    let changed = false
    let styleOnly = true
    const moved = new Set<Refresh>()
    for (const record of records) {
      if (record.type === 'attributes') {
        changed = true
        if (record.attributeName !== 'style') styleOnly = false
      } else
        for (const node of record.removedNodes) children.get(node)?.forEach((fn) => moved.add(fn))
    }
    if (moved.size) notify(moved)
    if (changed) notify(attributes, styleOnly ? el : undefined)
  })
  observer.observe(el, { attributes: true, childList: true })
  return { observer, children, attributes }
}
const nodes = new WeakMap<HTMLElement, ReturnType<typeof observeNode>>()

interface Binding {
  stop: Refresh
  check?: Check
}

/** Follow the same element through Teleport and KeepAlive. Recreate only
 * document-bound resources on adoption, keeping the consumer's scheduler. */
export function watchFontHost(host: HTMLElement, connect: (doc: Document) => Binding | undefined) {
  let doc = host.ownerDocument
  let binding = connect(doc)
  const stops: Refresh[] = []
  let stopped = false
  let wasConnected = false
  function clear() {
    for (const stop of stops) stop()
    stops.length = 0
  }
  function move() {
    if (stopped) return
    clear()
    if (host.ownerDocument !== doc) {
      binding?.stop()
      doc = host.ownerDocument
      binding = connect(doc)
    }
    bind()
    binding?.check?.()
  }
  function bind() {
    const view = doc.defaultView
    const Mutation = view?.MutationObserver
    if (!Mutation) return
    if (!host.isConnected) {
      // A detached ancestor no longer reports insertions into its old parent.
      if (wasConnected && view.ResizeObserver) {
        const waiting = new view.ResizeObserver(() => {
          if (host.isConnected) move()
        })
        waiting.observe(host)
        stops.push(() => waiting.disconnect())
        return
      }
      const waiting = new Mutation(() => {
        if (host.isConnected) move()
      })
      waiting.observe(doc, { childList: true, subtree: true })
      stops.push(() => waiting.disconnect())
      return
    }
    wasConnected = true
    const check = binding?.check
    if (check) stops.push(resized(view, check))
    let child: HTMLElement | undefined
    for (let el: HTMLElement | null = host; el; el = el.parentElement) {
      const parent = el
      const key = child
      child = el
      if (!key && !check) continue
      let group = nodes.get(parent)
      if (!group) nodes.set(parent, (group = observeNode(parent, Mutation)))
      const { children, attributes, observer } = group
      if (check) attributes.add(check)
      if (key) {
        if (!children.has(key)) children.set(key, new Set())
        children.get(key)!.add(move)
      }
      stops.push(() => {
        if (check) attributes.delete(check)
        if (key) {
          const callbacks = children.get(key)!
          callbacks.delete(move)
          if (!callbacks.size) children.delete(key)
        }
        if (children.size || attributes.size) return
        observer.disconnect()
        nodes.delete(parent)
      })
    }
  }
  bind()
  return () => {
    stopped = true
    clear()
    binding?.stop()
  }
}

type Refresh = () => void
type Check = (styleTarget?: Node) => void

// Keep the isolation of separate DOM listeners: a failing synchronous
// watcher must not prevent the other components from receiving the event.
function notify(callbacks: Set<Check>, styleTarget?: Node) {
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

function share<T extends object>(subscribe: (target: T, fire: Refresh) => Refresh) {
  const listeners = new WeakMap<T, { callbacks: Set<Refresh>; unsubscribe: Refresh }>()
  return (target: T | undefined, refresh: Refresh) => {
    if (!target) return () => {}
    let group = listeners.get(target)
    if (!group) {
      const callbacks = new Set<Refresh>()
      const fire = () => notify(callbacks)
      const unsubscribe = subscribe(target, fire)
      listeners.set(target, (group = { callbacks, unsubscribe }))
    }
    const { callbacks, unsubscribe } = group
    callbacks.add(refresh)
    return () => {
      if (!callbacks.delete(refresh) || callbacks.size) return
      unsubscribe()
      listeners.delete(target)
    }
  }
}

function sharedEvent<T extends EventTarget>(type: string) {
  return share<T>((target, fire) => {
    target.addEventListener?.(type, fire)
    return () => target.removeEventListener?.(type, fire)
  })
}

// A detached tree may be prepared before the first mount. Share the fallback
// observer until the last waiting host is inserted or disposed.
const inserted = share<Document>((doc, fire) => {
  const observer = new doc.defaultView!.MutationObserver(fire)
  observer.observe(doc, { childList: true, subtree: true })
  return () => observer.disconnect()
})
// Insertion into another document leaves no mutation in the source tree.
// A WindowProxy survives iframe navigation, but its observer does not.
const waiting = new WeakMap<
  Document,
  { observer: ResizeObserver; targets: Map<Element, Refresh> }
>()
const laidOut = share<Element>((target, fire) => {
  const doc = target.ownerDocument
  let group = waiting.get(doc)
  if (!group) {
    const view = doc.defaultView ?? window
    const targets = new Map<Element, Refresh>()
    const observer = new view.ResizeObserver((entries) => {
      for (const entry of entries) targets.get(entry.target)?.()
    })
    waiting.set(doc, (group = { observer, targets }))
  }
  const { observer, targets } = group
  // Replacing the probe during resize delivery would queue another
  // observation at the same depth. Adopt it before the next layout instead.
  let cancel: Refresh | undefined
  targets.set(target, () => {
    const view = target.ownerDocument.defaultView
    if (!view || target.ownerDocument === doc) return fire()
    if (cancel) return
    const frame = view.requestAnimationFrame(() => {
      cancel = undefined
      fire()
    })
    cancel = () => view.cancelAnimationFrame(frame)
  })
  observer.observe(target)
  return () => {
    cancel?.()
    observer.unobserve(target)
    targets.delete(target)
    if (!targets.size) {
      observer.disconnect()
      waiting.delete(doc)
    }
  }
})
const loaded = sharedEvent<FontFaceSet>('loadingdone')
const resized = sharedEvent<Window>('resize')

export function onFontsLoaded(doc: Document, refresh: Refresh) {
  return loaded(doc.fonts, refresh)
}

type Ancestor = Element | ShadowRoot

// Include the shadow boundary itself: removal of its direct child isn't
// visible on the host. Avoid instanceof across same-origin windows.
function ancestorOf(el: Ancestor): Ancestor | null {
  if (el.nodeType === Node.DOCUMENT_FRAGMENT_NODE) return (el as ShadowRoot).host
  const parent = el.parentNode
  return parent?.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in parent
    ? (parent as ShadowRoot)
    : el.parentElement
}

// One observer per ancestor, never the entire grid subtree. Index removals
// by direct child so a batch of unrelated sibling inserts is scanned once.
function observeNode(el: Ancestor, Mutation: typeof MutationObserver) {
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
const nodes = new WeakMap<Ancestor, ReturnType<typeof observeNode>>()

interface Binding {
  stop: (moving?: boolean) => void
  check?: Check
  probe?: HTMLElement
}

/** Follow the same element through Teleport and KeepAlive. Recreate only
 * document-bound resources on adoption, keeping the consumer's scheduler. */
export function watchFontHost(
  host: HTMLElement,
  connect: (doc: Document, moving: boolean) => Binding | undefined,
) {
  let doc = host.ownerDocument
  let binding = doc.defaultView ? connect(doc, false) : undefined
  const stops: Refresh[] = []
  let stopped = false
  function clear() {
    for (const stop of stops) stop()
    stops.length = 0
  }
  function move() {
    if (stopped) return
    clear()
    // Inert template contents have their own document but no layout. Wait
    // for an actual window before exchanging queues and font subscriptions.
    const target = host.ownerDocument
    if (target !== doc && target.defaultView) {
      const previous = binding
      binding = undefined
      previous?.stop(true)
      // Publishing a new measurement can dispose a synchronous Vue scope.
      if (stopped) return
      doc = target
      const next = connect(doc, true)
      if (stopped) return next?.stop()
      binding = next
    }
    bind()
    if (host.isConnected && host.ownerDocument === doc) binding?.check?.()
  }
  function bind() {
    const view = doc.defaultView ?? (typeof window !== 'undefined' ? window : null)
    const Mutation = view?.MutationObserver
    if (!Mutation) return
    if (!host.isConnected || !host.ownerDocument.defaultView) {
      // A detached ancestor no longer reports insertions into its old parent.
      const resume = () => {
        if (host.isConnected && host.ownerDocument.defaultView) move()
      }
      // A non-replaced inline host has no observable size of its own.
      stops.push(
        view.ResizeObserver
          ? laidOut(binding?.probe ?? host, resume)
          : inserted(view.document, resume),
      )
      return
    }
    const check = binding?.check
    if (check) stops.push(resized(view, check))
    let child: Ancestor | undefined
    for (let el: Ancestor | null = host; el; el = ancestorOf(el)) {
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

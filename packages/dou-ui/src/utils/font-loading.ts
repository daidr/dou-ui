// Share only the notification. Each consumer decides when to measure and
// whether a pending document.fonts.ready also needs an initial pass.
function listen(fonts: FontFaceSet) {
  const subscribers = new Set<() => void>()
  const notify = () => subscribers.forEach((refresh) => refresh())
  fonts.addEventListener('loadingdone', notify)
  return { subscribers, notify }
}

const listeners = new WeakMap<FontFaceSet, ReturnType<typeof listen>>()

export function onFontsLoaded(doc: Document, refresh: () => void) {
  const fonts = doc.fonts
  if (!fonts?.addEventListener) return () => {}
  let listener = listeners.get(fonts)
  if (!listener) listeners.set(fonts, (listener = listen(fonts)))
  const { subscribers, notify } = listener
  subscribers.add(refresh)
  return () => {
    if (!subscribers.delete(refresh) || subscribers.size) return
    fonts.removeEventListener('loadingdone', notify)
    listeners.delete(fonts)
  }
}

// A cached unicode-range face can affect the text but not a fixed sample.
// Check attributes along the inheritance chain, never the grid's subtree.
function observeHost(
  host: HTMLElement,
  Mutation: typeof MutationObserver,
  resize?: ResizeObserver | null,
) {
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
  // A Teleport can move an ancestor without changing the template ref.
  function bind() {
    changes.disconnect()
    chain.clear()
    detached = !host.isConnected
    if (detached) {
      // A KeepAlive restore at the same size still needs a resize callback.
      if (resize) {
        for (const node of checks.keys()) {
          resize.unobserve(node)
          resize.observe(node)
        }
      } else changes.observe(host.ownerDocument, { childList: true, subtree: true })
      return
    }
    for (let el: HTMLElement | null = host; el; el = el.parentElement) {
      chain.add(el)
      changes.observe(el, { attributes: true, childList: el !== host })
    }
  }
  bind()
  return {
    changes,
    checks,
    reconnect() {
      if (detached && host.isConnected) bind()
    },
  }
}

const hosts = new WeakMap<HTMLElement, ReturnType<typeof observeHost>>()

export function watchFontStyles(
  host: HTMLElement,
  probe: HTMLElement,
  resize: ResizeObserver | null | undefined,
  check: () => void,
) {
  const Mutation = host.ownerDocument.defaultView?.MutationObserver
  if (!Mutation) return
  let group = hosts.get(host)
  if (!group) hosts.set(host, (group = observeHost(host, Mutation, resize)))
  const { changes, checks, reconnect } = group
  checks.set(probe, check)
  return {
    reconnect,
    stop() {
      if (!checks.delete(probe) || checks.size) return
      changes.disconnect()
      hosts.delete(host)
    },
  }
}

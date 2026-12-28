import { vi } from 'vitest'

export function createFakeResizeObserver() {
  const observers: {
    elements: Set<Element>
    callback: ResizeObserverCallback
  }[] = []
  class FakeResizeObserver {
    elements = new Set<Element>()
    constructor(public callback: ResizeObserverCallback) {
      observers.push(this)
    }
    observe(element: Element) {
      this.elements.add(element)
    }
    unobserve(element: Element) {
      this.elements.delete(element)
    }
    disconnect() {
      this.elements.clear()
    }
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  return {
    observers,
    fire(sizes?: Map<Element, number>, filter?: (target: Element) => boolean) {
      for (const observer of observers) {
        const entries = [...observer.elements]
          .filter((target) => !filter || filter(target))
          .map((target) => {
            const block = sizes?.get(target)
            return (block !== undefined
              ? { target, borderBoxSize: [{ inlineSize: 390, blockSize: block }] }
              : { target }) as unknown as ResizeObserverEntry
          })
        if (entries.length) observer.callback(entries, observer as unknown as ResizeObserver)
      }
    },
  }
}

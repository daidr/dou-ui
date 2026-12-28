import { ref, watchPostEffect } from 'vue'
import type { Ref } from 'vue'

/** Let Tab reach wide content even when it contains no focusable controls. */
export function useHorizontalTabIndex(target: Ref<HTMLElement | null>, enabled: () => boolean) {
  const tabIndex = ref<0>()
  watchPostEffect((onCleanup) => {
    const el = target.value
    if (!el || !enabled()) {
      tabIndex.value = undefined
      return
    }
    const measure = () => {
      tabIndex.value = el.clientWidth > 0 && el.scrollWidth > el.clientWidth ? 0 : undefined
    }
    // A table can change width or be replaced without resizing the dialog.
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
    const observe = () => {
      resize?.disconnect()
      resize?.observe(el)
      for (const child of el.children) resize?.observe(child)
      measure()
    }
    observe()
    const mutations = new MutationObserver(observe)
    mutations.observe(el, { childList: true })
    onCleanup(() => {
      resize?.disconnect()
      mutations.disconnect()
    })
  })
  return tabIndex
}

import { defineComponent, h, inject, nextTick, onBeforeUpdate, onUpdated, shallowRef } from 'vue'
import type { PropType, VNode } from 'vue'
import { useResizeObserver } from '../../composables/use-element-size'
import { useNamespace } from '../../utils/namespace'
import { rendersSomething } from '../../utils/slot'
import { menuKey } from './menu'
import type { MenuItemOption } from './menu'

// Reading the reactive ref while clearing it schedules a second update
// on older Vue versions, losing the row saved for focus restoration.
function clearWidth({ el }: VNode) {
  if (el instanceof HTMLElement) el.parentElement?.style.removeProperty('--dou-menu-actions-width')
}

export default defineComponent({
  name: 'DouMenuActions',
  props: {
    item: { type: Object as PropType<MenuItemOption>, required: true },
    selected: { type: Boolean, default: false },
  },
  setup(props) {
    const ns = useNamespace('menu')
    const menu = inject(menuKey)!

    const el = shallowRef<HTMLElement | null>(null)
    const setEl = (value: unknown) => (el.value = value instanceof HTMLElement ? value : null)

    // The whole item or a line in its label keeps clear of this width.
    useResizeObserver(el, ([entry]) => {
      const li = el.value?.parentElement
      if (!li || !entry) return
      const { width } = entry.contentRect
      li.style.setProperty('--dou-menu-actions-width', `${width}px`)
      // A mounted slot can still measure zero, for instance with v-show.
      entry.target.toggleAttribute('data-has-width', width > 0)
    })

    // A button that goes away once pressed ("done") would leave the focus on
    // the page: hand it back to the item of the same row.
    let row: HTMLElement | null = null
    onBeforeUpdate(() => {
      row = el.value?.contains(document.activeElement) ? el.value.parentElement : null
    })
    onUpdated(() => {
      const li = row
      row = null
      if (!li) return
      void nextTick(() => {
        if (li.contains(document.activeElement)) return
        li.querySelector<HTMLElement>(':scope > .dou-menu__item')?.focus()
      })
    })

    // The slot is called once a render; nothing is drawn for an item it leaves
    // alone. Beside the item, never in it: a button may not hold another one.
    return () => {
      const nodes = menu.actionsSlot()?.({ item: props.item, selected: props.selected }) as
        VNode[] | undefined
      return rendersSomething(nodes)
        ? h('span', { ref: setEl, class: ns.e('actions'), onVnodeBeforeUnmount: clearWidth }, nodes)
        : null
    }
  },
})

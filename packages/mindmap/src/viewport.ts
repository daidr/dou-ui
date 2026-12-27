import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { arrange, type Box, type Topic } from './layout'

function center(box: Box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

export function useViewport(visible: Ref<Topic[]>, active: Ref<string>) {
  const viewport = ref<HTMLElement>()
  const scene = ref<HTMLElement>()
  const drawing = shallowRef<ReturnType<typeof arrange>>()
  const scale = ref(1)
  const x = ref(0)
  const y = ref(0)
  const transform = computed(() => `translate(${x.value}px, ${y.value}px) scale(${scale.value})`)
  let fitted = true
  let observer: ResizeObserver | undefined

  function fitView() {
    const el = viewport.value
    const map = drawing.value
    if (!el || !map || !el.clientWidth || !el.clientHeight) return
    scale.value = Math.min(
      1,
      Math.max(1, el.clientWidth - 64) / map.width,
      Math.max(1, el.clientHeight - 64) / map.height,
    )
    x.value = el.clientWidth / 2 - (map.left + map.width / 2) * scale.value
    y.value = el.clientHeight / 2 - (map.top + map.height / 2) * scale.value
    fitted = true
  }

  function measure() {
    if (!scene.value) return
    const sizes = new Map<string, { width: number; height: number }>()
    for (const el of scene.value.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
      sizes.set(el.dataset.id!, { width: el.offsetWidth, height: el.offsetHeight })
    }
    const before = drawing.value?.boxes.get(active.value)
    drawing.value = arrange(visible.value, sizes)
    const after = drawing.value.boxes.get(active.value)
    if (fitted || !before || !after) fitView()
    else {
      // Pin the operated topic, not the root or the bounds of its subtree.
      x.value += (center(before).x - center(after).x) * scale.value
      y.value += (center(before).y - center(after).y) * scale.value
    }
  }

  function refresh() {
    if (!viewport.value || !scene.value) return
    observer?.disconnect()
    observer?.observe(viewport.value)
    for (const el of scene.value.querySelectorAll('[role="treeitem"]')) observer?.observe(el)
    measure()
  }
  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(measure)
    refresh()
  })
  watch(visible, refresh, { flush: 'post' })
  onBeforeUnmount(() => observer?.disconnect())

  function reveal(id: string, readable: boolean) {
    const map = drawing.value
    const box = map?.boxes.get(id)
    const el = viewport.value
    if (!map || !box || !el) return
    const { clientWidth: w, clientHeight: h } = el
    const z = scale.value
    if (
      (!readable || z >= 0.85) &&
      x.value + box.x * z >= 8 &&
      x.value + (box.x + box.width) * z <= w - 8 &&
      y.value + box.y * z >= 8 &&
      y.value + (box.y + box.height) * z <= h - 8
    )
      return
    scale.value = Math.min(
      Math.max(1, z),
      Math.max(1, w - 40) / box.width,
      Math.max(1, h - 40) / box.height,
    )
    // Center the result only as far as the drawing allows. At an outer
    // leaf keep the parent branches in view instead of half a blank page.
    function offset(size: number, edge: number, span: number, target: number) {
      const padding = Math.min(20, size / 4)
      const space = size - span * scale.value
      const ideal = size / 2 - (target - edge) * scale.value
      const shift =
        space >= 2 * padding ? space / 2 : Math.min(padding, Math.max(space - padding, ideal))
      return shift - edge * scale.value
    }
    x.value = offset(w, map.left, map.width, center(box).x)
    y.value = offset(h, map.top, map.height, center(box).y)
    fitted = false
  }

  function zoom(
    factor: number,
    px = viewport.value!.clientWidth / 2,
    py = viewport.value!.clientHeight / 2,
  ) {
    const z = Math.max(Math.min(0.1, scale.value), Math.min(3, scale.value * factor))
    x.value = px - ((px - x.value) * z) / scale.value
    y.value = py - ((py - y.value) * z) / scale.value
    scale.value = z
    fitted = false
  }
  function wheel(event: WheelEvent) {
    if (!(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    const rect = viewport.value!.getBoundingClientRect()
    zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX - rect.left, event.clientY - rect.top)
  }
  const drag = shallowRef<{ id: number; x: number; y: number }>()
  function start(event: PointerEvent) {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      (event.target as Element).closest('[role="treeitem"]')
    )
      return
    viewport.value!.setPointerCapture(event.pointerId)
    drag.value = { id: event.pointerId, x: event.clientX - x.value, y: event.clientY - y.value }
  }
  function move(event: PointerEvent) {
    if (drag.value?.id !== event.pointerId) return
    fitted = false
    x.value = event.clientX - drag.value.x
    y.value = event.clientY - drag.value.y
  }
  return {
    viewport,
    scene,
    drawing,
    transform,
    scale,
    fitView,
    reveal,
    zoom,
    wheel,
    drag,
    start,
    move,
    pin: () => {
      fitted = false
    },
    reset: () => {
      fitted = true
    },
  }
}

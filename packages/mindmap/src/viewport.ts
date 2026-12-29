import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type Ref,
} from 'vue'
import { canvasWheelFactor, createCanvasPinch } from 'dou-ui'
import { arrange, type Box, type Topic } from './layout'

export const minZoom = 0.1
export const maxZoom = 3

function center(box: Box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

// Leave at least five sixths of each available dimension for the drawing.
function viewPadding(size: number, limit: number) {
  return Math.min(limit, size / 12)
}

function layoutChanged(previous: Map<string, Box>, current: Map<string, Box>) {
  if (previous.size !== current.size) return true
  for (const [id, box] of current) {
    const old = previous.get(id)
    if (
      !old ||
      old.x !== box.x ||
      old.y !== box.y ||
      old.width !== box.width ||
      old.height !== box.height
    )
      return true
  }
  return false
}

export function useViewport(visible: Ref<Topic[]>, active: Ref<string>) {
  const tools = ref<HTMLElement>()
  const controls = ref<HTMLElement>()
  const viewport = ref<HTMLElement>()
  const scene = ref<HTMLElement>()
  const drawing = shallowRef<ReturnType<typeof arrange>>()
  let measuredTopics: Topic[] | undefined
  const scale = ref(1)
  const x = ref(0)
  const y = ref(0)
  const transform = computed(() => `translate(${x.value}px, ${y.value}px) scale(${scale.value})`)
  let mode: 'initial' | 'fit' | 'manual' = 'initial'
  let keyboardTarget: string | undefined
  let width = 0
  let height = 0
  let bottom = 0
  // A sidebar can pass through many unusably small sizes. Project each frame
  // from the user's last view, not the temporary scale of the previous frame.
  let resizeOrigin:
    { id: string; visible: boolean; scale: number; x: number; y: number } | undefined

  // Panning uses the whole canvas. Fitting and navigation keep titles below
  // the floating controls, including a wrapped or custom toolbar.
  let inset = 0
  let shrink: { from: number; before: number; after?: number } | undefined
  // Signed horizontal overhang, measured before scene scaling. Focus can
  // show the toggle even when an expanded parent isn't hovered yet.
  const toggles = new Map<string, number>()
  let observer: ResizeObserver | undefined

  function setMode(next: typeof mode) {
    resizeOrigin = undefined
    keyboardTarget = undefined
    mode = next
  }

  function fit(initial: boolean) {
    const el = viewport.value
    const map = drawing.value
    if (!el || !map || !el.clientWidth || !el.clientHeight) return
    const w = el.clientWidth
    const h = bottom - inset
    // A collapsed branch can end at a toggle beyond the last title.
    let left = map.left
    let right = map.left + map.width
    for (const id of toggles.keys()) {
      const box = targetBox(id)!
      left = Math.min(left, box.x)
      right = Math.max(right, box.x + box.width)
    }
    const fullScale = Math.min(
      1,
      Math.max(1, w - 2 * viewPadding(w, 32)) / (right - left),
      Math.max(1, h - 2 * viewPadding(h, 32)) / map.height,
    )
    const next = initial ? Math.max(0.8, fullScale) : fullScale
    // A scale-dependent slot can unwrap or disappear after a shrink. Only
    // suppress a reversal if that very render shortened the toolbar.
    if (shrink?.after !== undefined && shrink.after !== inset) shrink = undefined
    const wrapsAgain = next === shrink?.from && inset < shrink.before
    if (next !== scale.value && !wrapsAgain) {
      const change = next < scale.value ? { from: scale.value, before: inset } : undefined
      shrink = change
      scale.value = next
      if (change)
        nextTick(() => {
          if (shrink !== change) return
          shrink.after = tools.value?.offsetHeight ?? 0
          if (shrink.after >= shrink.before) shrink = undefined
        })
    }
    const target =
      initial && fullScale < 0.8
        ? center(map.boxes.get(visible.value[0]!.node.id)!)
        : { x: (left + right) / 2, y: map.top + map.height / 2 }
    x.value = el.clientWidth / 2 - target.x * scale.value
    y.value = (bottom + inset) / 2 - target.y * scale.value
  }

  function fitView() {
    shrink = undefined
    setMode('fit')
    fit(false)
  }

  function targetBox(id: string) {
    const box = drawing.value?.boxes.get(id)
    const extra = toggles.get(id)
    if (!box || !extra) return box
    return { ...box, x: box.x + Math.min(0, extra), width: box.width + Math.abs(extra) }
  }

  function contains(box: Box, margin = 0) {
    const z = scale.value
    const left = x.value + box.x * z
    const top = y.value + box.y * z
    return (
      left >= margin &&
      left + box.width * z <= width - margin &&
      top >= inset + margin &&
      top + box.height * z <= bottom - margin
    )
  }

  function hasReadableTopic() {
    // A sliver of padding or an icon isn't a readable title. Allow partial
    // views of oversized topics without snapping back during free panning.
    const z = scale.value
    for (const box of drawing.value!.boxes.values()) {
      const left = x.value + box.x * z
      const top = y.value + box.y * z
      const visibleWidth = Math.min(width, left + box.width * z) - Math.max(0, left)
      const visibleHeight = Math.min(bottom, top + box.height * z) - Math.max(inset, top)
      if (
        visibleWidth >= Math.min(width, box.width * z) / 2 &&
        visibleHeight >= Math.min(bottom - inset, box.height * z) / 2
      )
        return true
    }
    return false
  }

  function isTitleInView(id: string) {
    const box = drawing.value?.boxes.get(id)
    return !!box && contains(box)
  }

  function measure() {
    if (!scene.value || !viewport.value) return
    const previous = drawing.value?.boxes
    const before = previous?.get(active.value)
    // Panning can leave the keyboard tab stop outside the area being read.
    const target = targetBox(active.value)
    const { clientWidth, clientHeight } = viewport.value
    const resized = width !== clientWidth || height !== clientHeight
    const origin = resized && resizeOrigin?.id === active.value ? resizeOrigin : undefined
    const wasVisible = origin?.visible ?? (!!target && contains(target))
    const nextInset = tools.value?.offsetHeight ?? 0
    const nextBottom = clientHeight - (controls.value?.offsetHeight ?? 0)
    // A hidden viewport could not recover its position during the last resize.
    const wasHidden = !width || bottom <= inset
    const narrowed = clientWidth < width || nextInset > inset || nextBottom < bottom
    if (width !== clientWidth || bottom !== nextBottom || !tools.value) shrink = undefined
    inset = nextInset
    width = clientWidth
    height = clientHeight
    bottom = nextBottom
    const sizes = new Map<string, { width: number; height: number }>()
    toggles.clear()
    for (const el of scene.value.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
      const id = el.dataset.id!
      const size = { width: el.offsetWidth, height: el.offsetHeight }
      sizes.set(id, size)
      const toggle = el.querySelector<HTMLElement>('.dou-mind-map__toggle')
      if (toggle) {
        const left = toggle.offsetLeft
        toggles.set(id, left < 0 ? left : Math.max(0, left + toggle.offsetWidth - size.width))
      }
    }
    measuredTopics = visible.value
    const layout = arrange(measuredTopics, sizes)
    if (drawing.value?.width !== layout.width || drawing.value.height !== layout.height)
      shrink = undefined
    drawing.value = layout
    const after = drawing.value.boxes.get(active.value)
    if (mode !== 'manual') fit(mode === 'initial')
    else if (!previous || !before || !after) fitView()
    else {
      // Pin the operated topic in screen coordinates, even if hidden DOM
      // elements briefly measured zero during the resize.
      const anchor = origin ?? {
        id: active.value,
        visible: wasVisible,
        scale: scale.value,
        x: x.value + center(before).x * scale.value,
        y: y.value + center(before).y * scale.value,
      }
      scale.value = anchor.scale
      x.value = anchor.x - center(after).x * anchor.scale
      y.value = anchor.y - center(after).y * anchor.scale
      // Keyboard zoom may deliberately leave a title taller than the view.
      // Keep following it at that scale until the user pans or navigates.
      if (keyboardTarget === active.value) {
        // A narrow sidebar may need a temporary pan. Project subsequent
        // sizes from the pre-pan position until the next user action.
        if (resized) resizeOrigin = anchor
        panToFocus(active.value)
        return
      }
      // Closing a panel can raise the readability threshold without hiding
      // any content. Keep that partial view unless the old area was unusable.
      const current = targetBox(active.value)!
      const recover =
        (wasVisible && !contains(current)) ||
        (!hasReadableTopic() &&
          (origin !== undefined || wasHidden || narrowed || layoutChanged(previous, layout.boxes)))
      if (recover) reveal(active.value, false)
      if (resized) resizeOrigin = recover || !width || bottom <= inset ? anchor : undefined
    }
  }

  function refresh() {
    if (!viewport.value || !scene.value) return
    observer?.disconnect()
    observer?.observe(viewport.value)
    if (tools.value) observer?.observe(tools.value)
    if (controls.value) observer?.observe(controls.value)
    for (const el of scene.value.querySelectorAll('[role="treeitem"]')) observer?.observe(el)
    measure()
  }
  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(measure)
    refresh()
  })
  watch([visible, tools, controls], refresh, { flush: 'post' })
  onBeforeUnmount(() => observer?.disconnect())

  function reveal(id: string, readable: boolean) {
    // A search can be queued before a controlled collapse in the same tick.
    // Only navigate using boxes measured for the current visible list.
    if (measuredTopics !== visible.value) return false
    const map = drawing.value
    const box = targetBox(id)
    const el = viewport.value
    if (!map || !box || !el || !box.width || !box.height) return false
    const w = el.clientWidth
    const h = bottom - inset
    if (!w || !el.clientHeight || h <= 0 || !width) return false
    const z = scale.value
    // A focus event following navigation must not discard the requested scale.
    if (!readable && resizeOrigin?.id === id && contains(box)) return true
    setMode('manual')
    if ((!readable || z >= 0.85) && contains(box, 8)) return true
    // Leave room for the focus ring without spending a short canvas on padding.
    const padX = viewPadding(w, 20)
    const padY = viewPadding(h, 20)
    const desired = readable ? Math.max(1, z) : z
    scale.value = Math.min(desired, (w - 2 * padX) / box.width, (h - 2 * padY) / box.height)
    // Center the result only as far as the drawing allows. At an outer
    // leaf keep the parent branches in view instead of half a blank page.
    function offset(size: number, edge: number, span: number, target: number, padding: number) {
      const space = size - span * scale.value
      const ideal = size / 2 - (target - edge) * scale.value
      const shift =
        space >= 2 * padding ? space / 2 : Math.min(padding, Math.max(space - padding, ideal))
      return shift - edge * scale.value
    }
    const left = Math.min(map.left, box.x)
    const right = Math.max(map.left + map.width, box.x + box.width)
    x.value = offset(w, left, right - left, center(box).x, padX)
    y.value = inset + offset(h, map.top, map.height, center(box).y, padY)
    // A search issued while hidden may first succeed on a frame just a
    // few pixels wide. Project the next frame from the requested zoom, not
    // this temporary fit. Pan, zoom and other navigation clear the anchor.
    if (readable && scale.value < desired) {
      const topic = center(map.boxes.get(id)!)
      resizeOrigin = {
        id,
        visible: true,
        scale: desired,
        x: x.value + topic.x * scale.value,
        y: y.value + topic.y * scale.value,
      }
    }
    return true
  }

  function clampZoom(target: number) {
    return Math.max(Math.min(minZoom, scale.value), Math.min(maxZoom, target))
  }
  function zoomTo(target: number, px = width / 2, py = (bottom + inset) / 2) {
    if (!viewport.value) return
    const z = clampZoom(target)
    x.value = px - ((px - x.value) * z) / scale.value
    y.value = py - ((py - y.value) * z) / scale.value
    scale.value = z
    setMode('manual')
  }
  // Keyboard zoom owns the scale. Pan only as far as necessary, centering
  // the title itself when the topic and its toggle cannot fit together.
  function panToFocus(id: string) {
    keyboardTarget = id
    const box = targetBox(id)
    const title = drawing.value?.boxes.get(id)
    if (!box || !title || !width || bottom <= inset) return
    const z = scale.value
    function shift(offset: number, length: number, available: number) {
      const room = available - length * z
      const pad = Math.min(8, room / 2)
      return Math.max(pad - offset, Math.min(0, room - pad - offset))
    }
    const horizontal = box.width * z > width ? title : box
    x.value += shift(x.value + horizontal.x * z, horizontal.width, width)
    y.value += shift(y.value + box.y * z - inset, box.height, bottom - inset)
  }
  function wheel(event: WheelEvent) {
    if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return
    event.preventDefault()
    const rect = viewport.value!.getBoundingClientRect()
    zoomTo(
      scale.value * canvasWheelFactor(event, viewport.value!.clientHeight),
      event.clientX - rect.left,
      event.clientY - rect.top,
    )
  }
  const drag = shallowRef<{ id: number; x: number; y: number }>()
  const touches = new Map<number, { x: number; y: number }>()
  let pinch: ReturnType<typeof createCanvasPinch> | undefined
  function local(clientX: number, clientY: number) {
    const rect = viewport.value!.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }
  const beginPinch = () =>
    createCanvasPinch(touches, local, { x: x.value, y: y.value, zoom: scale.value }, clampZoom)
  function start(event: PointerEvent) {
    if (event.button !== 0) return
    if (event.pointerType === 'touch') {
      if (event.isPrimary) {
        touches.clear()
        pinch = undefined
        drag.value = undefined
      }
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touches.size === 2) {
        drag.value = undefined
        for (const id of touches.keys()) viewport.value!.setPointerCapture(id)
        pinch = beginPinch()
        return
      }
    }
    if (!event.isPrimary || (event.target as Element).closest('[role="treeitem"]')) return
    viewport.value!.setPointerCapture(event.pointerId)
    drag.value = { id: event.pointerId, x: event.clientX - x.value, y: event.clientY - y.value }
  }
  function move(event: PointerEvent) {
    if (touches.has(event.pointerId)) {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (pinch) {
        const next = pinch()
        setMode('manual')
        x.value = next.x
        y.value = next.y
        scale.value = next.zoom
        return
      }
    }
    if (drag.value?.id !== event.pointerId) return
    setMode('manual')
    x.value = event.clientX - drag.value.x
    y.value = event.clientY - drag.value.y
  }
  function end(event: PointerEvent) {
    // Implicit capture on a topic transfers to the viewport at pinch start.
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return
    if (drag.value?.id === event.pointerId) drag.value = undefined
    if (touches.delete(event.pointerId) && pinch) {
      // Rebase on the remaining pair before either finger moves again.
      pinch = touches.size >= 2 ? beginPinch() : undefined
    }
  }
  return {
    tools,
    controls,
    viewport,
    scene,
    drawing,
    transform,
    scale,
    fitView,
    isTitleInView,
    reveal,
    zoomTo,
    panToFocus,
    wheel,
    drag,
    start,
    move,
    end,
    pin: () => setMode('manual'),
    reset: () => setMode('initial'),
  }
}

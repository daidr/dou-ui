<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { scrollPositionOf } from './scroll'

const props = defineProps<{ label: string; activeTool?: string }>()

const strip = useTemplateRef<HTMLElement>('strip')
const row = useTemplateRef<HTMLElement>('row')
const moreLeft = ref(false)
const moreRight = ref(false)
let observer: ResizeObserver | undefined

function updateEdges() {
  const el = strip.value
  if (!el) return
  const range = el.scrollWidth - el.clientWidth
  const rtl = getComputedStyle(el).direction === 'rtl'
  const offset = scrollPositionOf(el, rtl).left
  const left = rtl ? range + offset : offset
  moreLeft.value = left > 1
  moreRight.value = range - left > 1
}

function reveal(selector: string) {
  const el = strip.value
  const button = el?.querySelector<HTMLButtonElement>(selector)
  if (el && button && el.scrollWidth > el.clientWidth) {
    // Stay clear of the fades without scrolling the document or the canvas.
    const margin = Math.min(32, Math.max(0, (el.clientWidth - button.offsetWidth) / 2))
    const start = button.offsetLeft - margin
    const end = button.offsetLeft + button.offsetWidth + margin - el.clientWidth
    if (el.scrollLeft > start) el.scrollLeft = start
    else if (el.scrollLeft < end) el.scrollLeft = end
  }
  updateEdges()
}

// Moving a pointer-focused button before pointerup can cancel the click.
const revealFocus = () => reveal('button:focus-visible')
// A whiteboard shortcut can change the selected tool while focus stays on the canvas.
watch(
  () => props.activeTool,
  () => reveal('button[aria-pressed="true"]'),
  { flush: 'post' },
)

onMounted(() => {
  revealFocus()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(revealFocus)
  observer.observe(strip.value!)
  observer.observe(row.value!)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="dou-canvas-toolbar" role="toolbar" :aria-label="label">
    <div
      ref="strip"
      class="dou-canvas-toolbar__scroll"
      :class="{ 'has-more-left': moreLeft, 'has-more-right': moreRight }"
      @scroll.passive="updateEdges"
      @focusin="revealFocus"
    >
      <div ref="row" class="dou-canvas-toolbar__row"><slot /></div>
    </div>
  </div>
</template>

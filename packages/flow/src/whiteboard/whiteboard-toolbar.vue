<script setup lang="ts">
import {
  CircleIcon,
  CursorIcon,
  DiamondIcon,
  EraserIcon,
  HandGrabIcon,
  HandIcon,
  ImageIcon,
  MessagePlusIcon,
  PencilIcon,
  SquareIcon,
  StickyNoteIcon,
  TypeIcon,
} from '@dou-ui/icons'
import { DouTooltip, ToolbarScroll } from 'dou-ui'
import { computed, useTemplateRef, watch, type Component } from 'vue'
import { useFlowEditor } from '../context'
import { pickImages } from './image'
import { imageKey, whiteboardKeys, type WhiteboardTool } from './model'
import { boardState, usable } from './state'

defineOptions({ name: 'DouWhiteboardToolbar' })

const ctx = useFlowEditor()
const state = boardState(ctx)
const t = computed(() => ctx.messages.value.board)

const all: { tool: WhiteboardTool; icon: Component }[][] = [
  [
    { tool: 'select', icon: CursorIcon },
    { tool: 'hand', icon: HandIcon },
  ],
  [
    { tool: 'rect', icon: SquareIcon },
    { tool: 'ellipse', icon: CircleIcon },
    { tool: 'diamond', icon: DiamondIcon },
  ],
  [
    { tool: 'sticky', icon: StickyNoteIcon },
    { tool: 'text', icon: TypeIcon },
  ],
  [
    { tool: 'pen', icon: PencilIcon },
    { tool: 'eraser', icon: EraserIcon },
  ],
  [{ tool: 'comment', icon: MessagePlusIcon }],
]

/** The tools that can be used now: while read-only, select, hand and comment; comment while threads can be started. */
const groups = computed(() =>
  all
    .map((group) => group.filter((item) => usable(ctx, item.tool)))
    .filter((group) => group.length),
)

/** Tools that go back to select after one use, unless kept with a double click. */
const once = new Set<WhiteboardTool>(['rect', 'ellipse', 'diamond', 'sticky', 'text'])

// Follow shortcuts and external changes, but keep the clicked tool under
// the pointer for the second click of a double click.
const toolbar = useTemplateRef<InstanceType<typeof ToolbarScroll>>('toolbar')
let picked: WhiteboardTool | undefined
watch(
  state.tool,
  (tool) => {
    if (tool !== picked) toolbar.value?.revealSelected()
    picked = undefined
  },
  { flush: 'post' },
)

// A click picks the tool for one use; a double click keeps it. Focus goes
// back to the canvas, where the tool is used and its keys work.
function pick(tool: WhiteboardTool, keep: boolean) {
  picked = tool
  state.tool.value = tool
  state.locked.value = keep && once.has(tool)
  ctx.root.value?.focus({ preventScroll: true })
}

function insertImage() {
  pickImages(ctx)
}
</script>

<template>
  <ToolbarScroll
    v-if="!ctx.readonly.value || ctx.canComment.value"
    class="dou-whiteboard-toolbar"
    data-flow-overlay
    :label="t.tools"
    ref="toolbar"
  >
    <template v-for="(group, i) in groups" :key="i">
      <span v-if="i" class="dou-canvas-toolbar__divider dou-whiteboard-toolbar__divider" />
      <DouTooltip
        v-for="item in group"
        :key="item.tool"
        :content="t[item.tool]"
        :shortcut="whiteboardKeys[item.tool]"
        placement="bottom"
      >
        <button
          type="button"
          class="dou-whiteboard-toolbar__button"
          :class="{ 'is-locked': state.tool.value === item.tool && state.locked.value }"
          :aria-pressed="state.tool.value === item.tool"
          :aria-label="t[item.tool]"
          @click="pick(item.tool, false)"
          @dblclick="pick(item.tool, true)"
        >
          <component :is="item.tool === 'hand' && state.panning.value ? HandGrabIcon : item.icon" />
        </button>
      </DouTooltip>
    </template>
    <DouTooltip
      v-if="!ctx.readonly.value"
      :content="t.image"
      :shortcut="imageKey"
      placement="bottom"
    >
      <button
        type="button"
        class="dou-whiteboard-toolbar__button"
        :class="{ 'is-busy': state.uploading.value > 0 }"
        :aria-label="t.image"
        :aria-busy="state.uploading.value > 0 || undefined"
        @click="insertImage"
      >
        <ImageIcon />
      </button>
    </DouTooltip>
  </ToolbarScroll>
</template>

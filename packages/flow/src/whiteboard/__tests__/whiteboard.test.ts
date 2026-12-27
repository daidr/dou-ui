import { mount } from '@vue/test-utils'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, markRaw, nextTick, ref } from 'vue'
import { DouColorPanel, toast } from 'dou-ui'
import {
  connectorEdge,
  insertImages,
  whiteboardKit,
  type WhiteboardTool,
  type WhiteboardUploadErrorHandler,
} from '..'
import { turn } from '../../core/geometry'
import { fitInk, inkHit, inkOutline, strokeNode, unpack } from '../ink'
import { resizeBox, snapAngle } from '../transform'
import {
  defineFlowExtension,
  defineNodeType,
  DouFlowEditor,
  flowKit,
  useFlowEditor,
} from '../../index'
import type { FlowEditorContext } from '../../index'
import type {
  FlowDocument,
  FlowEditorExpose,
  FlowExtension,
  FlowSelection,
  FlowViewport,
} from '../../index'

// jsdom lays nothing out: an element is as large as its style says, or 200 × 60.
const descriptors = new Map<string, PropertyDescriptor | undefined>()
const sizes: Record<string, (el: HTMLElement) => number> = {
  offsetWidth: (el) => parseFloat(el.style.width) || 200,
  offsetHeight: (el) => parseFloat(el.style.height) || 60,
  clientWidth: () => 1200,
  clientHeight: () => 800,
}
beforeAll(() => {
  for (const [key, size] of Object.entries(sizes)) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key))
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get(this: HTMLElement) {
        return size(this)
      },
    })
  }
})
afterAll(() => {
  for (const [key, descriptor] of descriptors)
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor)
})
const mounted: { unmount: () => void }[] = []
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
})

const ticks = async () => {
  for (let i = 0; i < 4; i++) await nextTick()
}

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    pointerId: 3,
    ...init,
  })

function setup(
  doc: FlowDocument = { version: 1, nodes: [], edges: [] },
  extra: FlowExtension[] = [],
) {
  const flow = ref(doc)
  const selection = ref<FlowSelection>({ nodes: [], edges: [] })
  const viewport = ref<FlowViewport>({ x: 0, y: 0, zoom: 1 })
  const tool = ref<WhiteboardTool>('select')
  const editor = ref<FlowEditorExpose | null>(null)
  const extensions = [flowKit(), whiteboardKit({ tool }), ...extra]
  const wrapper = mount(
    defineComponent(
      () => () =>
        h(DouFlowEditor, {
          ref: editor,
          modelValue: flow.value,
          'onUpdate:modelValue': (value: FlowDocument) => (flow.value = value),
          selection: selection.value,
          'onUpdate:selection': (value: FlowSelection) => (selection.value = value),
          viewport: viewport.value,
          'onUpdate:viewport': (value: FlowViewport) => (viewport.value = value),
          extensions,
        }),
    ),
    { attachTo: document.body },
  )
  mounted.push(wrapper)
  const root = wrapper.find('.dou-flow-editor')
  const key = (name: string) =>
    root.element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  /** Presses at `from`, moves through `path` and lets go at its last point. */
  const drag = async (from: [number, number], ...path: [number, number][]) => {
    root.element.dispatchEvent(pointer('pointerdown', ...from))
    for (const at of path) root.element.dispatchEvent(pointer('pointermove', ...at))
    const end = path[path.length - 1] ?? from
    root.element.dispatchEvent(pointer('pointerup', ...end))
    await ticks()
  }
  return { wrapper, root, flow, selection, viewport, tool, editor, key, drag }
}

describe('whiteboard tools', () => {
  it('restores the original kit’s default when switching back from another whiteboard kit', async () => {
    const base = flowKit()
    const browse = markRaw([base, whiteboardKit({ defaultTool: 'hand' })])
    const erase = markRaw([base, whiteboardKit({ defaultTool: 'eraser' })])
    const wrapper = mount(DouFlowEditor, {
      props: { modelValue: { version: 1, nodes: [], edges: [] }, extensions: browse },
    })
    mounted.push(wrapper)
    await ticks()
    expect(wrapper.attributes('data-board-tool')).toBe('hand')
    await wrapper.setProps({ extensions: erase })
    expect(wrapper.attributes('data-board-tool')).toBe('eraser')
    await wrapper.setProps({ extensions: browse })
    expect(wrapper.attributes('data-board-tool')).toBe('hand')
  })

  it('keeps the chosen tool when another extension causes setup to run again', async () => {
    const extensions = markRaw([flowKit(), whiteboardKit({ defaultTool: 'hand' })])
    const wrapper = mount(DouFlowEditor, {
      props: { modelValue: { version: 1, nodes: [], edges: [] }, extensions },
    })
    mounted.push(wrapper)
    await ticks()
    expect(wrapper.attributes('data-board-tool')).toBe('hand')
    await wrapper.trigger('keydown', { key: 'v' })
    expect(wrapper.attributes('data-board-tool')).toBe('select')
    const setupOther = vi.fn<() => void>()
    const other = defineFlowExtension({ name: 'other', setup: setupOther })
    await wrapper.setProps({ extensions: markRaw([...extensions, other]) })
    expect(setupOther).toHaveBeenCalledOnce()
    expect(wrapper.attributes('data-board-tool')).toBe('select')
  })

  it('prefers a shared tool over the default and falls back when a tool is unavailable', async () => {
    const tool = ref<WhiteboardTool>('hand')
    const wrapper = mount(DouFlowEditor, {
      props: {
        modelValue: { version: 1, nodes: [], edges: [] },
        extensions: markRaw([flowKit(), whiteboardKit({ tool, defaultTool: 'pen' })]),
      },
    })
    mounted.push(wrapper)
    await ticks()
    expect(wrapper.attributes('data-board-tool')).toBe('hand')
    await wrapper.setProps({
      readonly: true,
      extensions: markRaw([flowKit(), whiteboardKit({ defaultTool: 'pen' })]),
    })
    expect(wrapper.attributes('data-board-tool')).toBe('select')
    expect(tool.value).toBe('hand')
  })

  it('draws a shape the size of the dragged box, then goes back to select', async () => {
    const { flow, tool, drag, selection, root } = setup()
    await ticks()
    tool.value = 'ellipse'
    await ticks()
    expect(root.attributes('data-board-tool')).toBe('ellipse')
    await drag([100, 100], [200, 150], [260, 220])
    expect(flow.value.nodes).toHaveLength(1)
    expect(flow.value.nodes[0]).toMatchObject({
      type: 'shape',
      x: 100,
      y: 100,
      width: 160,
      height: 120,
      data: { shape: 'ellipse' },
    })
    expect(selection.value.nodes).toEqual([flow.value.nodes[0]!.id])
    expect(tool.value).toBe('select')
  })

  it('shows the box while drawing, and Escape draws nothing', async () => {
    const { flow, tool, root, key } = setup()
    await ticks()
    tool.value = 'rect'
    await ticks()
    root.element.dispatchEvent(pointer('pointerdown', 50, 50))
    root.element.dispatchEvent(pointer('pointermove', 150, 120))
    await ticks()
    const draft = root.find('.dou-whiteboard-draft')
    expect(draft.attributes('style')).toContain('width: 100px')
    key('Escape')
    root.element.dispatchEvent(pointer('pointerup', 150, 120))
    await ticks()
    expect(root.find('.dou-whiteboard-draft').exists()).toBe(false)
    expect(flow.value.nodes).toHaveLength(0)
  })

  it('puts a note down at its default size on a click, ready to write in', async () => {
    const { flow, tool, drag, root } = setup()
    await ticks()
    tool.value = 'sticky'
    await ticks()
    await drag([300, 300])
    expect(flow.value.nodes[0]).toMatchObject({ type: 'sticky', x: 220, y: 220, width: 160 })
    const field = root.find<HTMLTextAreaElement>('textarea')
    expect(field.exists()).toBe(true)
    await field.setValue('顺路吃生煎\n')
    await field.trigger('keydown', { key: 'Escape' })
    await ticks()
    // trailing space is dropped
    expect(flow.value.nodes[0]!.data).toEqual({ text: '顺路吃生煎' })
    expect(root.find('textarea').exists()).toBe(false)
  })

  it('picks tools with their keys, and Escape goes back to select', async () => {
    const { tool, key } = setup()
    await ticks()
    key('r')
    await ticks()
    expect(tool.value).toBe('rect')
    key('s')
    await ticks()
    expect(tool.value).toBe('sticky')
    key('Escape')
    await ticks()
    expect(tool.value).toBe('select')
  })

  it('moves the view with the hand', async () => {
    const { root, tool, viewport, flow } = setup()
    await ticks()
    tool.value = 'hand'
    await ticks()
    const button = () => root.findAll('.dou-whiteboard-toolbar__button')[1]!
    const handOpen = button().html()
    root.element.dispatchEvent(pointer('pointerdown', 100, 100))
    root.element.dispatchEvent(pointer('pointermove', 130, 120))
    await ticks()
    // the hand closes while it holds the view
    expect(root.attributes('data-board-panning')).toBeDefined()
    expect(button().html()).not.toBe(handOpen)
    root.element.dispatchEvent(pointer('pointermove', 160, 140))
    root.element.dispatchEvent(pointer('pointerup', 160, 140))
    await ticks()
    expect(root.attributes('data-board-panning')).toBeUndefined()
    expect(button().html()).toBe(handOpen)
    expect(viewport.value).toMatchObject({ x: 60, y: 40 })
    expect(flow.value.nodes).toHaveLength(0)
  })

  it('writes in the selected shape with Enter or a double click', async () => {
    const { root, flow, selection, key } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 160, height: 100, data: { shape: 'diamond' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    key('Enter')
    await ticks()
    const field = root.find<HTMLTextAreaElement>('textarea')
    await field.setValue('周六有空？')
    await field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await ticks()
    expect(flow.value.nodes[0]!.data).toEqual({ shape: 'diamond', text: '周六有空？' })
    await root.find('.dou-whiteboard-node').trigger('dblclick')
    await ticks()
    expect(root.find<HTMLTextAreaElement>('textarea').element.value).toBe('周六有空？')
  })

  it('keeps a tool picked with a double click', async () => {
    const { root, tool, drag, flow } = setup()
    await ticks()
    const button = root.findAll('.dou-whiteboard-toolbar__button')[2]!
    await button.trigger('click')
    await button.trigger('dblclick')
    expect(tool.value).toBe('rect')
    await drag([0, 0])
    await drag([400, 0])
    expect(flow.value.nodes).toHaveLength(2)
    expect(tool.value).toBe('rect')
  })
})

describe('keyboard and names', () => {
  it('puts a shape down with Enter while a drawing tool is picked', async () => {
    const { root, key, flow, selection, tool } = setup()
    await ticks()
    key('o')
    await ticks()
    key('Enter')
    await ticks()
    expect(flow.value.nodes).toHaveLength(1)
    expect(flow.value.nodes[0]).toMatchObject({
      type: 'shape',
      width: 140,
      height: 100,
      data: { shape: 'ellipse' },
    })
    expect(selection.value.nodes).toEqual([flow.value.nodes[0]!.id])
    expect(tool.value).toBe('select')
    expect(root.find('[aria-live]').text()).toBe('已添加椭圆')
  })

  it('puts the next one after the selected node, joined to it', async () => {
    const { key, flow } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 160, height: 100, data: { shape: 'rect' } },
      ],
      edges: [],
    })
    await ticks()
    key('Tab')
    await ticks()
    key('r')
    await ticks()
    key('Enter')
    await ticks()
    expect(flow.value.nodes).toHaveLength(2)
    expect(flow.value.nodes[1]!.x).toBeGreaterThan(160)
    expect(flow.value.edges[0]).toMatchObject({
      source: { node: 'a', port: 'right' },
      target: { node: flow.value.nodes[1]!.id, port: 'left-in' },
    })
  })

  it('opens a note put down with Enter for writing', async () => {
    const { root, key } = setup()
    await ticks()
    key('s')
    await ticks()
    key('Enter')
    await ticks()
    expect(root.find('textarea').exists()).toBe(true)
  })

  it('names nodes in the editor language', async () => {
    const { root, drag, tool } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'diamond' } },
        { id: 'b', type: 'sticky', x: 300, y: 0, width: 100, height: 100, data: { text: '买票' } },
      ],
      edges: [],
    })
    await ticks()
    expect(root.find('[data-node-id="a"]').attributes('aria-label')).toContain('菱形')
    expect(root.find('[data-node-id="b"]').attributes('aria-label')).toContain('便签：买票')
    tool.value = 'rect'
    await ticks()
    await drag([600, 300], [700, 380])
    expect(root.find('[aria-live]').text()).toBe('已添加矩形')
  })

  it('gives focus back to the canvas after a toolbar button is used', async () => {
    const { root, key, tool } = setup()
    await ticks()
    const button = root.findAll('.dou-whiteboard-toolbar__button')[2]!
    ;(button.element as HTMLElement).focus()
    await button.trigger('click')
    expect(document.activeElement).toBe(root.element)
    key('Escape')
    await ticks()
    expect(tool.value).toBe('select')
  })

  it('names each tool, with its key apart, in our own tooltip', async () => {
    const { root } = setup()
    await ticks()
    const rect = root.findAll('.dou-whiteboard-toolbar__button')[2]!
    expect(rect.attributes('aria-label')).toBe('矩形')
    expect(rect.attributes('aria-keyshortcuts')).toBe('R')
    expect(rect.attributes('title')).toBeUndefined()
    await rect.trigger('focusin')
    await ticks()
    const tip = document.querySelector('[role="tooltip"]')!
    expect(tip.textContent).toBe('矩形R')
    // the tip says what the name already does, so it is not read a second time
    expect(rect.attributes('aria-describedby')).toBeUndefined()
  })

  it('draws connectors without an edge-type prop', async () => {
    const { root } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        { id: 'b', type: 'text', x: 300, y: 0, width: 100, data: { text: '注' } },
      ],
      edges: [
        { id: 'e', source: { node: 'a', port: 'right' }, target: { node: 'b', port: 'left-in' } },
      ],
    })
    await ticks()
    expect(root.find('[data-edge-type]').attributes('data-edge-type')).toBe('connector')
  })
})

const checked = () =>
  [...document.body.querySelectorAll('[role="menuitemradio"][aria-checked="true"]')].map((el) =>
    el.textContent!.trim(),
  )

const edge = (data: Record<string, unknown>) => ({
  id: 'e',
  type: 'connector',
  source: { node: 'a' },
  target: { node: 'b' },
  data,
})

const rectOf = (x: number, y: number, width: number, height: number): DOMRect =>
  ({
    x,
    y,
    left: x,
    top: y,
    width,
    height,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({}),
  }) as DOMRect

describe('connector', () => {
  it('runs straight from anchor to anchor and ends in an arrow', () => {
    const route = connectorEdge.route({ x: 0, y: 0, side: 'right' }, { x: 100, y: 0, side: 'left' })
    expect(route.path).toBe('M0 0L100 0')
    // the arrow's two wings meet at the end, drawn apart so dashes leave it whole
    expect(route.marks).toMatch(/^M[\d.]+ -?[\d.]+L100 0L[\d.]+ -?[\d.]+$/)
    expect(route.label).toEqual({ x: 50, y: 0 })
  })

  it('takes a route, a dash and arrows from its data', () => {
    const s = { x: 0, y: 0, side: 'right' } as const
    const t = { x: 100, y: 60, side: 'left' } as const
    const elbow = connectorEdge.route(s, t, edge({ route: 'elbow' }))
    expect(elbow.path).not.toContain('C')
    expect(elbow.handle?.axis).toBe('x')
    // into the left side: the arrow points right, whatever the last run's slant
    expect(elbow.marks).toBe('M91 55.65L100 60L91 64.35')
    expect(connectorEdge.route(s, t, edge({ route: 'curve' })).path).toContain('C')
    const both = connectorEdge.route(s, t, edge({ arrow: 'both' }))
    expect(both.marks?.match(/M/g)).toHaveLength(2)
    expect(connectorEdge.route(s, t, edge({ arrow: 'none' })).marks).toBeUndefined()
    expect(connectorEdge.style!(edge({ dash: 'dotted' }))).toEqual({ strokeDasharray: '0 4' })
    expect(connectorEdge.style!(edge({}))).toBeUndefined()
  })

  it('runs through the points tidying lays, its arrow along the last run', () => {
    const s = { x: 0, y: 0, side: 'bottom' } as const
    const t = { x: 200, y: 300, side: 'top' } as const
    const through = {
      ...edge({}),
      points: [
        { x: 200, y: 100 },
        { x: 200, y: 200 },
      ],
    }
    const route = connectorEdge.route(s, t, through)
    expect(route.path).toBe('M0 0L200 100L200 200L200 300')
    // straight down into the top, not along the slant from the source
    expect(route.marks).toBe('M204.35 291L200 300L195.65 291')
  })

  it('offers route, dash and arrows over the selected connectors', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        { id: 'b', type: 'shape', x: 300, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
      ],
      edges: [
        { id: 'e', source: { node: 'a', port: 'right' }, target: { node: 'b', port: 'left-in' } },
      ],
    })
    await ticks()
    selection.value = { nodes: [], edges: ['e'] }
    await ticks()
    const buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons.map((b) => b.attributes('aria-label'))).toEqual([
      '走向：直线',
      '线型：实线',
      '箭头：终点箭头',
      '线条颜色：默认',
      '删除',
    ])
    await buttons[1]!.trigger('click')
    await ticks()
    const items = [...document.body.querySelectorAll<HTMLElement>('.dou-dropdown__item')]
    expect(items.map((el) => [el.textContent!.trim(), el.getAttribute('aria-checked')])).toEqual([
      ['实线', 'true'],
      ['虚线', 'false'],
      ['点线', 'false'],
      ['点划线', 'false'],
    ])
    items[1]!.click()
    await ticks()
    expect(flow.value.edges[0]!.data).toEqual({ dash: 'dashed' })
    expect(root.find('.dou-flow-editor__edge:not(.is-mark)').attributes('style')).toContain(
      'stroke-dasharray: 6 5',
    )
    expect(root.find('.dou-flow-editor__edge.is-mark').exists()).toBe(true)
  })

  it('says when the selected connectors differ, and opens one menu after another', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        { id: 'b', type: 'shape', x: 300, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
      ],
      edges: [
        { id: 'e', source: { node: 'a', port: 'right' }, target: { node: 'b', port: 'left-in' } },
        {
          id: 'f',
          source: { node: 'a', port: 'bottom' },
          target: { node: 'b', port: 'bottom-in' },
          data: { dash: 'dotted' },
        },
      ],
    })
    await ticks()
    selection.value = { nodes: [], edges: ['e', 'f'] }
    await ticks()
    const buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[1]!.attributes('aria-label')).toBe('线型：多种')
    expect(buttons[1]!.attributes('aria-haspopup')).toBe('menu')
    expect(buttons[1]!.attributes('aria-expanded')).toBe('false')
    await buttons[0]!.trigger('click')
    await ticks()
    expect(buttons[0]!.attributes('aria-expanded')).toBe('true')
    expect(checked()).toEqual(['直线'])
    // pressing the next button closes this menu and opens that one at once
    buttons[1]!.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await ticks()
    await buttons[1]!.trigger('click')
    await ticks()
    expect(buttons[0]!.attributes('aria-expanded')).toBe('false')
    expect(buttons[1]!.attributes('aria-expanded')).toBe('true')
    expect(checked()).toEqual([])
    // and pressing it again closes it
    buttons[1]!.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await ticks()
    await buttons[1]!.trigger('click')
    await ticks()
    expect(buttons[1]!.attributes('aria-expanded')).toBe('false')
  })

  it('joins any two anchors, in either direction', async () => {
    const { root, flow } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        { id: 'b', type: 'sticky', x: 300, y: 0, width: 100, height: 100, data: {} },
      ],
      edges: [],
    })
    await ticks()
    const port = root.find('[data-node-id="b"] .dou-flow-port.is-output.is-left')
    document.elementFromPoint = () => root.find('[data-node-id="a"]').element
    port.element.dispatchEvent(pointer('pointerdown', 300, 50))
    root.element.dispatchEvent(pointer('pointermove', 200, 50))
    root.element.dispatchEvent(pointer('pointermove', 60, 50))
    root.element.dispatchEvent(pointer('pointerup', 60, 50))
    await ticks()
    expect(flow.value.edges).toHaveLength(1)
    expect(flow.value.edges[0]).toMatchObject({
      source: { node: 'b', port: 'left' },
      target: { node: 'a' },
    })
  })

  it('says so when a connector is let go over a node it can not join', async () => {
    const plain = defineFlowExtension({
      name: 'plain',
      nodeTypes: [defineNodeType({ type: 'plain' })],
    })
    const { root, flow } = setup(
      {
        version: 1,
        nodes: [
          { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
          { id: 'b', type: 'plain', x: 300, y: 0, width: 100, height: 100, data: {} },
        ],
        edges: [],
      },
      [plain],
    )
    await ticks()
    const port = root.find('[data-node-id="a"] .dou-flow-port.is-output.is-right')
    document.elementFromPoint = () => root.find('[data-node-id="b"]').element
    port.element.dispatchEvent(pointer('pointerdown', 100, 50))
    root.element.dispatchEvent(pointer('pointermove', 200, 50))
    root.element.dispatchEvent(pointer('pointermove', 350, 50))
    root.element.dispatchEvent(pointer('pointerup', 350, 50))
    await ticks()
    expect(flow.value.edges).toHaveLength(0)
    expect(root.find('[aria-live]').text()).toBe('没有可以连接的端口')
  })

  it('adjusts connector anchor side, reconnects to another shape, and detaches on empty canvas', async () => {
    const boxMap: Record<string, { x: number; y: number; w: number; h: number }> = {
      a: { x: 0, y: 0, w: 100, h: 100 },
      b: { x: 300, y: 0, w: 100, h: 100 },
      c: { x: 300, y: 220, w: 100, h: 100 },
    }
    const origRect = HTMLElement.prototype.getBoundingClientRect
    const origPoint = document.elementFromPoint
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const nodeEl = this.closest<HTMLElement>('[data-node-id]')
      const box = nodeEl && boxMap[nodeEl.dataset.nodeId!]
      if (this.classList.contains('dou-flow-port') && box) {
        if (this.classList.contains('is-right'))
          return rectOf(box.x + box.w, box.y + box.h / 2, 0, 0)
        if (this.classList.contains('is-left')) return rectOf(box.x, box.y + box.h / 2, 0, 0)
        if (this.classList.contains('is-top')) return rectOf(box.x + box.w / 2, box.y, 0, 0)
        if (this.classList.contains('is-bottom'))
          return rectOf(box.x + box.w / 2, box.y + box.h, 0, 0)
      }
      if (this.dataset.nodeId && box) return rectOf(box.x, box.y, box.w, box.h)
      return origRect.call(this)
    }
    try {
      const { root, flow, selection } = setup({
        version: 1,
        nodes: [
          { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
          {
            id: 'b',
            type: 'shape',
            x: 300,
            y: 0,
            width: 100,
            height: 100,
            data: { shape: 'rect' },
          },
          {
            id: 'c',
            type: 'shape',
            x: 300,
            y: 220,
            width: 100,
            height: 100,
            data: { shape: 'rect' },
          },
        ],
        edges: [
          {
            id: 'e1',
            type: 'connector',
            source: { node: 'a', port: 'right' },
            target: { node: 'b', port: 'left-in' },
            data: { route: 'elbow', dash: 'dashed', arrow: 'both' },
          },
        ],
      })
      await ticks()
      document.elementFromPoint = () => root.element
      selection.value = { nodes: [], edges: ['e1'] }
      await ticks()

      // 1. Move source anchor on node a from right (100, 50) to bottom (50, 100).
      const sourceHandle = root.find('.dou-flow-editor__edge-end[data-edge-end="source"]')
      expect(sourceHandle.exists()).toBe(true)
      sourceHandle.element.dispatchEvent(pointer('pointerdown', 100, 50))
      root.element.dispatchEvent(pointer('pointermove', 50, 100))
      await ticks()
      // Preview renders connector arrowheads too.
      expect(root.find('.dou-flow-editor__edge.is-preview.is-mark').exists()).toBe(true)
      root.element.dispatchEvent(pointer('pointerup', 50, 100))
      await ticks()
      expect(flow.value.edges[0]).toEqual({
        id: 'e1',
        type: 'connector',
        source: { node: 'a', port: 'bottom' },
        target: { node: 'b', port: 'left-in' },
        data: { route: 'elbow', dash: 'dashed', arrow: 'both' },
      })
      expect(selection.value).toEqual({ nodes: [], edges: ['e1'] })

      // 2. Move target anchor from b.left-in (300, 50) to c.top-in (350, 220).
      const targetHandle = root.find('.dou-flow-editor__edge-end[data-edge-end="target"]')
      targetHandle.element.dispatchEvent(pointer('pointerdown', 300, 50))
      root.element.dispatchEvent(pointer('pointermove', 350, 220))
      root.element.dispatchEvent(pointer('pointerup', 350, 220))
      await ticks()
      expect(flow.value.edges[0]).toMatchObject({
        id: 'e1',
        source: { node: 'a', port: 'bottom' },
        target: { node: 'c', port: 'top-in' },
        data: { route: 'elbow', dash: 'dashed', arrow: 'both' },
      })

      // 3. Drag target anchor to empty canvas (560, 140) to cancel the connection, then undo.
      const nextTarget = root.find('.dou-flow-editor__edge-end[data-edge-end="target"]')
      nextTarget.element.dispatchEvent(pointer('pointerdown', 350, 220))
      root.element.dispatchEvent(pointer('pointermove', 560, 140))
      await ticks()
      expect(root.find('.dou-flow-editor__edge.is-preview.is-detaching').exists()).toBe(true)
      root.element.dispatchEvent(pointer('pointerup', 560, 140))
      await ticks()
      expect(flow.value.edges).toHaveLength(0)

      root.element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
      )
      await ticks()
      expect(flow.value.edges).toHaveLength(1)
      expect(flow.value.edges[0]!.target).toEqual({ node: 'c', port: 'top-in' })
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect
      document.elementFromPoint = origPoint
    }
  })
})

const stroke = (id: string, y: number) =>
  strokeNode(id, [
    { x: 0, y, pressure: 0.5 },
    { x: 100, y, pressure: 0.5 },
  ])

const card = (id: string, x: number, z?: number) => ({
  id,
  type: 'sticky',
  x,
  y: 0,
  width: 100,
  height: 100,
  data: {},
  ...(z === undefined ? {} : { z }),
})

const order = (root: {
  findAll: (s: string) => { attributes: (n: string) => string | undefined }[]
}) => root.findAll('.dou-flow-editor__node').map((n) => n.attributes('data-node-id'))

const shapeAt = (id: string, x: number, y: number) => ({
  id,
  type: 'shape',
  x,
  y,
  width: 160,
  height: 80,
  data: { shape: 'rect', text: id },
})
const sizedShape = (id: string, width: number, height: number) => ({
  id,
  type: 'shape',
  x: 0,
  y: 0,
  width,
  height,
  data: { shape: 'rect', text: id },
})
const joined = (id: string, from: string, out: string, to: string, into: string) => ({
  id,
  type: 'connector',
  source: { node: from, port: out },
  target: { node: to, port: into },
})

describe('tidy', () => {
  it('lays a board drawn top to bottom out top to bottom, its connectors meeting face to face', async () => {
    // Side by side now, but joined bottom to top: drawn as a column.
    const { wrapper, flow } = setup({
      version: 1,
      nodes: [
        shapeAt('a', 0, 0),
        shapeAt('b', 400, 0),
        shapeAt('c', 800, 0),
        shapeAt('d', 1200, 0),
      ],
      edges: [
        joined('ab', 'a', 'bottom', 'b', 'top-in'),
        joined('bc', 'b', 'bottom', 'c', 'top-in'),
        // one drawn from a side: it turns to face down the column
        joined('cd', 'c', 'right', 'd', 'left-in'),
      ],
    })
    await ticks()
    ;(wrapper.findComponent(DouFlowEditor).vm as any).tidy()
    await ticks()
    const at = (id: string) => flow.value.nodes.find((n) => n.id === id)!
    const xs = ['a', 'b', 'c', 'd'].map((id) => at(id).x)
    const ys = ['a', 'b', 'c', 'd'].map((id) => at(id).y)
    expect(new Set(xs).size).toBe(1)
    for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeGreaterThan(80)
    for (const each of flow.value.edges) {
      expect(each.source.port).toBe('bottom')
      expect(each.target.port).toBe('top-in')
    }
  })

  it('takes a connector back up the column round the outside, not through the nodes', async () => {
    const { wrapper, flow } = setup({
      version: 1,
      nodes: [shapeAt('a', 0, 0), shapeAt('b', 0, 200), shapeAt('c', 0, 400)],
      edges: [
        joined('ab', 'a', 'bottom', 'b', 'top-in'),
        joined('bc', 'b', 'bottom', 'c', 'top-in'),
        // back past b
        joined('ca', 'c', 'top', 'a', 'bottom-in'),
        // back alongside a → b
        joined('ba', 'b', 'top', 'a', 'bottom-in'),
      ],
    })
    await ticks()
    ;(wrapper.findComponent(DouFlowEditor).vm as any).tidy()
    await ticks()
    const b = flow.value.nodes.find((n) => n.id === 'b')!
    const ca = flow.value.edges.find((e) => e.id === 'ca')!
    const ba = flow.value.edges.find((e) => e.id === 'ba')!
    for (const back of [ca, ba]) {
      expect(back.source.port).toBe('right')
      expect(back.target.port).toBe('right-in')
      expect(back.points?.length).toBeGreaterThanOrEqual(2)
      for (const p of back.points!) expect(p.x).toBeGreaterThan(b.x + (b.width ?? 160))
    }
    // The longer back edge (c → a) takes an outer lane past the shorter one (b → a).
    expect(ca.points![0]!.x).toBeGreaterThan(ba.points![0]!.x)
    const ab = flow.value.edges.find((e) => e.id === 'ab')!
    expect([ab.source.port, ab.target.port]).toEqual(['bottom', 'top-in'])
  })

  it.each(['curve', 'elbow'] as const)(
    'routes the 7-node state-machine back edge (%s) around quiet and atomic without overlapping nodes',
    async (routeKind) => {
      const link = (id: string, from: string, to: string, label?: string) => ({
        id,
        type: 'connector',
        source: { node: from, port: 'right' },
        target: { node: to, port: 'left-in' },
        ...(label ? { label } : {}),
        data: { route: routeKind, arrow: 'end' as const },
      })
      const { wrapper, flow } = setup({
        version: 1,
        nodes: [
          sizedShape('ready', 164, 90),
          sizedShape('waiting', 258, 110),
          sizedShape('now', 230, 131),
          sizedShape('quiet', 244, 110),
          sizedShape('atomic', 256, 110),
          sizedShape('reset', 174, 131),
          sizedShape('done', 216, 90),
        ],
        edges: [
          link('e1', 'ready', 'waiting'),
          link('e2', 'ready', 'now'),
          link('e3', 'waiting', 'quiet'),
          link('e4', 'quiet', 'atomic'),
          link('e5', 'quiet', 'reset'),
          link('e6', 'atomic', 'done'),
          link('e7', 'now', 'done'),
          link('back', 'reset', 'waiting', '继续等待'),
        ],
      })
      await ticks()
      ;(wrapper.findComponent(DouFlowEditor).vm as any).tidy()
      await ticks()
      const at = (id: string) => flow.value.nodes.find((n) => n.id === id)!
      const back = flow.value.edges.find((e) => e.id === 'back')!
      expect(back.source.port).toBe('top')
      expect(back.target.port).toBe('top-in')
      expect(back.points?.length).toBeGreaterThanOrEqual(2)

      const reset = at('reset')
      const waiting = at('waiting')
      const quiet = at('quiet')
      const atomic = at('atomic')
      const route = connectorEdge.route(
        { x: reset.x + reset.width! / 2, y: reset.y, side: 'top' },
        { x: waiting.x + waiting.width! / 2, y: waiting.y, side: 'top' },
        back as any,
      )
      // Label sits on the outer horizontal lane above quiet, clear of every node.
      expect(route.label.x).toBeGreaterThanOrEqual(quiet.x)
      expect(route.label.x).toBeLessThanOrEqual(quiet.x + quiet.width!)
      expect(route.label.y).toBeLessThanOrEqual(quiet.y - 24)
      // Sampled path points never pass through quiet or same-rank sibling atomic.
      const tokens = route.path.match(/[MLCQ]|-?[\d.]+/g)!
      const samples: { x: number; y: number }[] = []
      let i = 0
      let cx = 0
      let cy = 0
      while (i < tokens.length) {
        const cmd = tokens[i++]!
        if (cmd === 'M') {
          cx = Number(tokens[i++])
          cy = Number(tokens[i++])
          samples.push({ x: cx, y: cy })
        } else if (cmd === 'L') {
          const nx = Number(tokens[i++])
          const ny = Number(tokens[i++])
          for (let k = 1; k <= 16; k++)
            samples.push({ x: cx + ((nx - cx) * k) / 16, y: cy + ((ny - cy) * k) / 16 })
          cx = nx
          cy = ny
        } else if (cmd === 'Q') {
          const x1 = Number(tokens[i++])
          const y1 = Number(tokens[i++])
          const x2 = Number(tokens[i++])
          const y2 = Number(tokens[i++])
          for (let k = 1; k <= 16; k++) {
            const t = k / 16
            const u = 1 - t
            samples.push({
              x: u * u * cx + 2 * u * t * x1 + t * t * x2,
              y: u * u * cy + 2 * u * t * y1 + t * t * y2,
            })
          }
          cx = x2
          cy = y2
        } else if (cmd === 'C') {
          const x1 = Number(tokens[i++])
          const y1 = Number(tokens[i++])
          const x2 = Number(tokens[i++])
          const y2 = Number(tokens[i++])
          const x3 = Number(tokens[i++])
          const y3 = Number(tokens[i++])
          for (let k = 1; k <= 16; k++) {
            const t = k / 16
            const u = 1 - t
            samples.push({
              x: u ** 3 * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3,
              y: u ** 3 * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3,
            })
          }
          cx = x3
          cy = y3
        }
      }
      for (const obstacle of [quiet, atomic]) {
        const hit = samples.some(
          (p) =>
            p.x > obstacle.x + 1 &&
            p.x < obstacle.x + obstacle.width! - 1 &&
            p.y > obstacle.y + 1 &&
            p.y < obstacle.y + obstacle.height! - 1,
        )
        expect(hit).toBe(false)
      }
    },
  )

  it('leaves notes without connectors out, moving one with the shape it touches', async () => {
    const { wrapper, flow } = setup({
      version: 1,
      nodes: [
        shapeAt('a', 0, 0),
        shapeAt('b', 400, 300),
        // just under b, as if underlining it
        { id: 'line', type: 'text', x: 400, y: 390, width: 160, data: { text: '注' } },
        // far from both
        {
          id: 'far',
          type: 'sticky',
          x: 900,
          y: 900,
          width: 160,
          height: 160,
          data: { text: '远' },
        },
      ],
      edges: [joined('ab', 'a', 'right', 'b', 'left-in')],
    })
    await ticks()
    ;(wrapper.findComponent(DouFlowEditor).vm as any).tidy()
    await ticks()
    const at = (id: string) => flow.value.nodes.find((n) => n.id === id)!
    expect(at('b').y).toBe(at('a').y)
    expect(at('line').x - at('b').x).toBe(0)
    expect(at('line').y - at('b').y).toBe(90)
    expect(at('far')).toMatchObject({ x: 900, y: 900 })
    expect(wrapper.find('[aria-live]').text()).toBe('已整理 1 个节点')
  })

  it('does not count turned shapes towards which way to lay out', async () => {
    const turned = (id: string, x: number) => ({
      ...shapeAt(id, x, 0),
      data: { shape: 'rect', text: id, rotation: 90 },
    })
    const { wrapper, flow } = setup({
      version: 1,
      nodes: [shapeAt('a', 0, 0), turned('b', 300), turned('c', 600), shapeAt('d', 900, 0)],
      edges: [
        joined('ab', 'a', 'right', 'b', 'left-in'),
        // drawn top to bottom on turned shapes: on screen they run sideways
        joined('bc', 'b', 'bottom', 'c', 'top-in'),
        joined('cd', 'c', 'bottom', 'd', 'top-in'),
      ],
    })
    await ticks()
    ;(wrapper.findComponent(DouFlowEditor).vm as any).tidy()
    await ticks()
    const ys = flow.value.nodes.map((n) => n.y)
    expect(new Set(ys).size).toBe(1)
  })

  it('keeps a board drawn left to right as it is', async () => {
    const doc = {
      version: 1 as const,
      nodes: [shapeAt('a', 0, 0), shapeAt('b', 240, 0)],
      edges: [joined('ab', 'a', 'right', 'b', 'left-in')],
    }
    const { wrapper, flow } = setup(structuredClone(doc))
    await ticks()
    ;(wrapper.findComponent(DouFlowEditor).vm as any).tidy()
    await ticks()
    expect(flow.value).toEqual(doc)
  })
})

describe('pen and eraser', () => {
  it('draws a stroke that becomes an ink node, and keeps the pen', async () => {
    const { root, tool, drag, flow } = setup()
    await ticks()
    tool.value = 'pen'
    await ticks()
    root.element.dispatchEvent(pointer('pointerdown', 100, 100))
    root.element.dispatchEvent(pointer('pointermove', 140, 120))
    await ticks()
    // the stroke shows while it is drawn
    expect(root.find('.dou-whiteboard-strokes__ink').attributes('d')).toMatch(/^M/)
    root.element.dispatchEvent(pointer('pointermove', 180, 100))
    root.element.dispatchEvent(pointer('pointerup', 180, 100))
    await ticks()
    expect(root.find('.dou-whiteboard-strokes').exists()).toBe(false)
    expect(flow.value.nodes).toHaveLength(1)
    const node = flow.value.nodes[0]!
    expect(node.type).toBe('ink')
    const data = node.data as { points: number[]; box: [number, number] }
    expect(data.points.length % 3).toBe(0)
    expect(data.box).toEqual([node.width, node.height])
    // the box holds the stroke with room for its width
    expect(node.x).toBeLessThan(100)
    expect(node.x + node.width!).toBeGreaterThan(160)
    expect(tool.value).toBe('pen')
    expect(root.find('[aria-live]').text()).toBe('已添加笔迹')
    await drag([300, 300], [340, 340])
    expect(flow.value.nodes).toHaveLength(2)
  })

  it('erases the strokes it passes over once it lets go, and Escape keeps them', async () => {
    const { root, tool, drag, flow } = setup({
      version: 1,
      nodes: [stroke('a', 50), stroke('b', 200)],
      edges: [],
    })
    await ticks()
    tool.value = 'eraser'
    await ticks()
    root.element.dispatchEvent(pointer('pointerdown', 50, 0))
    root.element.dispatchEvent(pointer('pointermove', 50, 100))
    await ticks()
    expect(root.find('[data-node-id="a"] .dou-whiteboard-node').classes()).toContain('is-erasing')
    root.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await ticks()
    expect(flow.value.nodes).toHaveLength(2)
    // a quick swipe straight across both
    await drag([50, 0], [50, 260])
    expect(flow.value.nodes).toHaveLength(0)
    expect(root.find('[aria-live]').text()).toBe('已擦除 2 条笔迹')
  })
})

describe('ink geometry', () => {
  it('stretches a stroke by its points, so its line keeps its thickness', () => {
    const node = strokeNode('s', [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 100, pressure: 0.5 },
    ])
    const points = unpack(node.data!.points)
    const [w, height] = node.data!.box
    const taller = fitInk(points, node.data!.box, w, height * 3)
    // the room for the pen's width stays the same at both ends
    expect(taller[0]!.y).toBeCloseTo(points[0]!.y)
    expect(height * 3 - taller[1]!.y).toBeCloseTo(height - points[1]!.y)
    expect(taller[0]!.x).toBeCloseTo(points[0]!.x)
    // the outline's thickness comes from the pen, not the stretch
    const flat = strokeNode('f', [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
    ])
    const [fw, fh] = flat.data!.box
    const fitted = fitInk(unpack(flat.data!.points), flat.data!.box, fw, fh * 4)
    expect(fitted[0]!.y).toBeCloseTo((fh * 4) / 2)
  })

  it('outlines a stroke with round ends, and a dot as a circle', () => {
    const line = [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 10, y: 0, pressure: 0.5 },
      { x: 20, y: 0, pressure: 0.5 },
    ]
    const d = inkOutline(line, 4)
    // along one side, round the end, back along the other, round the start
    expect(d).toMatch(/^M0 2Q10 2 15 1\.?\d*|^M0 2/)
    expect(d.match(/A2 2 0 0 0/g)).toHaveLength(2)
    expect(inkOutline([{ x: 5, y: 5, pressure: 0.5 }], 4)).toBe(
      'M3 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z',
    )
  })

  it('hits a stroke near its line, also once it is stretched and turned', () => {
    const node = strokeNode('s', [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
    ])
    const y = node.y + node.height! / 2
    expect(inkHit(node, { x: node.x + 50, y: y + 4 }, 2)).toBe(true)
    expect(inkHit(node, { x: node.x + 50, y: y + 20 }, 2)).toBe(false)
    const turned = { ...node, data: { ...node.data, rotation: 90 } }
    const centre = { x: node.x + node.width! / 2, y }
    expect(inkHit(turned, { x: centre.x, y: centre.y + 40 }, 2)).toBe(true)
    expect(inkHit(turned, { x: centre.x + 40, y: centre.y }, 2)).toBe(false)
  })
})

const at = (root: ReturnType<typeof setup>['root'], handle: string) =>
  root.find(`[data-handle="${handle}"]`)

describe('resize handles', () => {
  it('has four corners and four sides on a shape, only corners on an image', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        { id: 'b', type: 'image', x: 200, y: 0, width: 100, height: 50, data: { src: 'a.png' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    expect(root.findAll('.dou-whiteboard-node__corner')).toHaveLength(4)
    expect(root.findAll('.dou-whiteboard-node__side')).toHaveLength(4)
    selection.value = { nodes: ['b'], edges: [] }
    await ticks()
    expect(root.findAll('.dou-whiteboard-node__corner')).toHaveLength(4)
    expect(root.findAll('.dou-whiteboard-node__side')).toHaveLength(0)
    // with more than one node selected, no node shows handles of its own
    selection.value = { nodes: ['a', 'b'], edges: [] }
    await ticks()
    expect(root.findAll('[data-handle]')).toHaveLength(0)
  })

  it('drags the top left corner, keeping the bottom right in one undo step', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const handle = at(root, '-1,-1').element
    handle.dispatchEvent(pointer('pointerdown', 0, 0))
    handle.dispatchEvent(pointer('pointermove', -20, -30))
    handle.dispatchEvent(pointer('pointerup', -20, -30))
    await ticks()
    expect(flow.value.nodes[0]).toMatchObject({ x: -20, y: -30, width: 120, height: 130 })
  })

  it('keeps an image in proportion, and lets Shift stretch it', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'image', x: 0, y: 0, width: 100, height: 50, data: { src: 'a.png' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    let handle = at(root, '1,1').element
    handle.dispatchEvent(pointer('pointerdown', 100, 50))
    handle.dispatchEvent(pointer('pointermove', 200, 100))
    handle.dispatchEvent(pointer('pointerup', 200, 100))
    await ticks()
    expect(flow.value.nodes[0]).toMatchObject({ width: 200, height: 100 })
    handle = at(root, '1,1').element
    handle.dispatchEvent(pointer('pointerdown', 200, 100))
    handle.dispatchEvent(pointer('pointermove', 200, 40, { shiftKey: true }))
    handle.dispatchEvent(pointer('pointerup', 200, 40, { shiftKey: true }))
    await ticks()
    expect(flow.value.nodes[0]).toMatchObject({ width: 200, height: 40 })
  })

  it('moves the node frame, its outline and its edges along while dragging', async () => {
    const { root, flow, selection, key } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'image', x: 0, y: 0, width: 200, height: 100, data: { src: 'a.png' } },
        { id: 'b', type: 'shape', x: 400, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
      ],
      edges: [{ id: 'e', type: 'connector', source: { node: 'a' }, target: { node: 'b' } }],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const frame = () => root.find('[data-node-id="a"]')
    const path = () => root.find('[data-edge-id="e"] .dou-flow-editor__edge').attributes('d')
    const before = path()
    const handle = at(root, '1,1').element
    handle.dispatchEvent(pointer('pointerdown', 200, 100))
    handle.dispatchEvent(pointer('pointermove', 100, 50))
    await ticks()
    // the frame that draws the outline is the size being dragged to, not the board node alone
    expect(frame().attributes('style')).toContain('width: 100px')
    expect(frame().attributes('style')).toContain('height: 50px')
    // it only passes its size on to its anchors and handles, as custom properties
    const board = frame().find('.dou-whiteboard-node').element as HTMLElement
    expect(board.style.width).toBe('')
    expect(board.style.getPropertyValue('--dou-whiteboard-frame-width')).toBe('100px')
    expect(path()).not.toBe(before)
    // the handles sit on the frame's corners, so they move with it
    expect(at(root, '1,1').attributes('style')).toContain('left: 100%')
    // the document waits for the pointer to let go
    expect(flow.value.nodes[0]).toMatchObject({ width: 200, height: 100 })
    handle.dispatchEvent(pointer('pointerup', 100, 50))
    await ticks()
    expect(flow.value.nodes[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 50 })
    expect(frame().attributes('style')).toContain('width: 100px')
    const after = path()

    // Escape puts the frame and the edge back where they were
    const again = at(root, '-1,-1').element
    again.dispatchEvent(pointer('pointerdown', 0, 0))
    again.dispatchEvent(pointer('pointermove', -100, -50))
    await ticks()
    expect(frame().attributes('style')).toContain('width: 200px')
    expect(frame().attributes('style')).toContain('translate(-100px, -50px)')
    key('Escape')
    await ticks()
    expect(frame().attributes('style')).toContain('width: 100px')
    expect(frame().attributes('style')).toContain('translate(0px, 0px)')
    expect(path()).toBe(after)
    expect(flow.value.nodes[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 50 })
  })

  it('draws the turn and corner handles above every node', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        // a neighbour drawn after it, over where its turn handle sits
        { id: 'b', type: 'sticky', x: 0, y: 110, width: 100, height: 100, data: {} },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const layer = root.find('.dou-whiteboard-handles')
    expect(layer.findAll('.dou-whiteboard-node__corner')).toHaveLength(4)
    expect(layer.find('.dou-whiteboard-node__turn').exists()).toBe(true)
    // after the nodes, so on top of them
    const nodes = root.findAll('.dou-flow-editor__node')
    const after = nodes.at(-1)!.element.compareDocumentPosition(layer.element)
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // the sides stay on the node, under its anchors
    expect(root.find('[data-node-id="a"]').findAll('.dou-whiteboard-node__side')).toHaveLength(4)
    expect(layer.find('.dou-whiteboard-node__frame').attributes('style')).toContain('width: 100px')
  })

  it('resizes from the corner a finger is on, though the browser hands the press to an anchor', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 64, height: 64, data: { shape: 'rect' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const corner = at(root, '1,1').element
    const anchor = root.find('[data-node-id="a"] .dou-flow-port.is-output.is-right').element
    // touch browsers may give the press to a clickable element near the finger
    const elementFromPoint = document.elementFromPoint
    document.elementFromPoint = () => corner
    const press = pointer('pointerdown', 64, 64, { pointerType: 'touch' })
    try {
      anchor.dispatchEvent(press)
      corner.dispatchEvent(pointer('pointermove', 128, 96, { pointerType: 'touch' }))
      corner.dispatchEvent(pointer('pointerup', 128, 96, { pointerType: 'touch' }))
    } finally {
      document.elementFromPoint = elementFromPoint
    }
    await ticks()
    expect(flow.value.nodes[0]).toMatchObject({ width: 128, height: 96 })
    expect(flow.value.edges).toHaveLength(0)
    // the handle cancelled the press it was sent, and so the one the browser sent
    expect(press.defaultPrevented).toBe(true)
  })

  it("leaves a touch near an anchor to the browser's choice, away from the handles", async () => {
    const { root, flow } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
        { id: 'b', type: 'sticky', x: 300, y: 0, width: 100, height: 100, data: {} },
      ],
      edges: [],
    })
    await ticks()
    const port = root.find('[data-node-id="b"] .dou-flow-port.is-output.is-left')
    // the finger is beside the anchor, over the other node, which is no handle
    const elementFromPoint = document.elementFromPoint
    document.elementFromPoint = () => root.find('[data-node-id="a"]').element
    try {
      port.element.dispatchEvent(pointer('pointerdown', 300, 50, { pointerType: 'touch' }))
      root.element.dispatchEvent(pointer('pointermove', 200, 50, { pointerType: 'touch' }))
      root.element.dispatchEvent(pointer('pointermove', 60, 50, { pointerType: 'touch' }))
      root.element.dispatchEvent(pointer('pointerup', 60, 50, { pointerType: 'touch' }))
    } finally {
      document.elementFromPoint = elementFromPoint
    }
    await ticks()
    expect(flow.value.edges).toHaveLength(1)
  })

  it("keeps the corners' targets short of the anchors on a small shape", async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 64, height: 40, data: { shape: 'rect' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const layer = root.find('.dou-whiteboard-handles')
    // the stylesheet stops each target this far into the node, short of the sides' middles
    const frame = layer.find('.dou-whiteboard-node__frame').element as HTMLElement
    expect(frame.style.getPropertyValue('--dou-whiteboard-frame-width')).toBe('64px')
    expect(frame.style.getPropertyValue('--dou-whiteboard-frame-height')).toBe('40px')
    // so does the node, whose anchors keep short of the corner handles in turn
    const board = root.find('[data-node-id="a"] .dou-whiteboard-node').element as HTMLElement
    expect(board.style.getPropertyValue('--dou-whiteboard-frame-height')).toBe('40px')
    // and needs to know which way is into the node
    const corners = layer.findAll('.dou-whiteboard-node__corner')
    expect(corners).toHaveLength(4)
    for (const c of corners) {
      const [x = 0, y = 0] = c.attributes('data-handle')!.split(',').map(Number)
      expect(c.classes(x < 0 ? 'is-left' : 'is-right')).toBe(true)
      expect(c.classes(y < 0 ? 'is-top' : 'is-bottom')).toBe(true)
    }
  })

  it('turns the corner handles about the node, not about the board', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 'a',
          type: 'image',
          x: 200,
          y: 40,
          width: 160,
          height: 90,
          data: { src: 'x.png', rotation: 30 },
        },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const style = root.find('.dou-whiteboard-node__frame').attributes('style')!
    // placed by `translate`, which comes before `rotate`: a `transform` would
    // come after it and turn the offset too, carrying the corners off the node
    expect(style).toContain('translate: 200px 40px')
    expect(style).toContain('rotate: 30deg')
    expect(style).not.toContain('transform')
  })

  it('turns the selection outline with a turned node, with no editor resize handle', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 'a',
          type: 'shape',
          x: 0,
          y: 0,
          width: 100,
          height: 50,
          data: { shape: 'rect', rotation: 30 },
        },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const frame = root.find('[data-node-id="a"]')
    expect(frame.classes()).toContain('is-turned')
    expect(frame.attributes('style')).toContain('--dou-flow-node-rotation: 30deg')
    expect(frame.find('.dou-flow-editor__resize').exists()).toBe(false)
  })

  it('picks a turned node with a box by what it covers, not by its upright box', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        // turned upright: it covers x 90–110, y -90–110
        {
          id: 'a',
          type: 'shape',
          x: 0,
          y: 0,
          width: 200,
          height: 20,
          data: { shape: 'rect', rotation: 90 },
        },
      ],
      edges: [],
    })
    await ticks()
    const box = async (from: [number, number], to: [number, number]) => {
      root.element.dispatchEvent(pointer('pointerdown', ...from, { shiftKey: true }))
      root.element.dispatchEvent(pointer('pointermove', ...to, { shiftKey: true }))
      root.element.dispatchEvent(pointer('pointerup', ...to, { shiftKey: true }))
      await ticks()
    }
    // the upright box, where nothing is drawn
    await box([2, 2], [40, 18])
    expect(selection.value.nodes).toEqual([])
    // where the turned node is drawn, outside its upright box
    await box([95, 60], [105, 80])
    expect(selection.value.nodes).toEqual(['a'])
  })

  it('drops a preview once its node leaves the document', async () => {
    let ctx: FlowEditorContext | undefined
    const grab = defineFlowExtension({
      name: 'grab',
      layers: {
        above: [
          defineComponent(() => {
            ctx = useFlowEditor()
            return () => null
          }),
        ],
      },
    })
    const node = { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: {} }
    const { root, flow } = setup({ version: 1, nodes: [node], edges: [] }, [grab])
    await ticks()
    ctx!.previewNode('a', { width: 300 })
    await ticks()
    expect(root.find('[data-node-id="a"]').attributes('style')).toContain('width: 300px')
    flow.value = { version: 1, nodes: [], edges: [] }
    await ticks()
    flow.value = { version: 1, nodes: [node], edges: [] }
    await ticks()
    expect(root.find('[data-node-id="a"]').attributes('style')).toContain('width: 100px')
  })

  it('lets text reflow while it widens', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [{ id: 't', type: 'text', x: 0, y: 0, width: 100, data: { text: '戴兜' } }],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['t'], edges: [] }
    await ticks()
    const handle = at(root, '1,0').element
    handle.dispatchEvent(pointer('pointerdown', 100, 30))
    handle.dispatchEvent(pointer('pointermove', 160, 30))
    await ticks()
    const style = root.find('[data-node-id="t"]').attributes('style')
    expect(style).toContain('width: 160px')
    expect(style).not.toContain('height')
    handle.dispatchEvent(pointer('pointerup', 160, 30))
  })

  it('only widens text, turned or not, and keeps no height', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 't',
          type: 'text',
          x: 0,
          y: 0,
          width: 100,
          height: 80,
          data: { text: '戴兜', rotation: 30 },
        },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['t'], edges: [] }
    await ticks()
    expect(root.findAll('.dou-whiteboard-node__corner')).toHaveLength(4)
    expect(root.findAll('.dou-whiteboard-node__side')).toHaveLength(2)
    const handle = at(root, '1,1').element
    handle.dispatchEvent(pointer('pointerdown', 0, 0))
    handle.dispatchEvent(pointer('pointermove', 40, 60))
    handle.dispatchEvent(pointer('pointerup', 40, 60))
    await ticks()
    const node = flow.value.nodes[0]!
    expect(node.width).toBeGreaterThan(100)
    expect(node.height).toBeUndefined()
  })
})

describe('turning', () => {
  it('snaps to 15° with Shift, and to a right angle when close', () => {
    expect(snapAngle(52, true)).toBe(45)
    expect(snapAngle(88, false)).toBe(90)
    expect(snapAngle(-30, false)).toBe(330)
    expect(snapAngle(37, false)).toBe(37)
  })

  it('grows a turned node along its own sides, keeping the far corner', () => {
    const start = { x: 0, y: 0, width: 100, height: 50 }
    const min = { width: 10, height: 10 }
    const next = resizeBox(start, 90, { x: 1, y: 1 }, { x: 0, y: 20 }, min)
    // turned a quarter, dragging down widens it
    expect(next.width).toBeCloseTo(120)
    expect(next.height).toBeCloseTo(50)
    const corner = (r: typeof start) =>
      turn({ x: r.x, y: r.y }, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, 90)
    expect(corner(next).x).toBeCloseTo(corner(start).x)
    expect(corner(next).y).toBeCloseTo(corner(start).y)
  })

  it('resizes from any corner or side, keeping what is across from it', () => {
    const start = { x: 0, y: 0, width: 100, height: 50 }
    const min = { width: 10, height: 10 }
    // the top left corner: the bottom right stays
    expect(resizeBox(start, 0, { x: -1, y: -1 }, { x: -20, y: -10 }, min)).toEqual({
      x: -20,
      y: -10,
      width: 120,
      height: 60,
    })
    // the left side: only the width changes, the right side stays
    expect(resizeBox(start, 0, { x: -1, y: 0 }, { x: 30, y: 40 }, min)).toEqual({
      x: 30,
      y: 0,
      width: 70,
      height: 50,
    })
    // never below the least size
    expect(resizeBox(start, 0, { x: 1, y: 0 }, { x: -500, y: 0 }, min).width).toBe(10)
  })

  it('keeps the proportions from a corner when asked', () => {
    const start = { x: 0, y: 0, width: 100, height: 50 }
    const min = { width: 24, height: 24 }
    const wider = resizeBox(start, 0, { x: 1, y: 1 }, { x: 100, y: 50 }, min, true)
    expect(wider).toEqual({ x: 0, y: 0, width: 200, height: 100 })
    // the corner follows the pointer, taken onto the diagonal
    const tiny = { width: 1, height: 1 }
    const left = resizeBox(start, 0, { x: 1, y: 1 }, { x: -100, y: -10 }, tiny, true)
    expect(left.width).toBeCloseTo(16)
    expect(left.height).toBeCloseTo(8)
    // shrinking stops where the shorter side reaches its least size
    const small = resizeBox(start, 0, { x: 1, y: 1 }, { x: -90, y: -45 }, min, true)
    expect(small.height).toBeCloseTo(24)
    expect(small.width).toBeCloseTo(48)
  })

  it('turns with the handle in one undo step; a turned node has its own corner handle', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        { id: 'a', type: 'shape', x: 0, y: 0, width: 100, height: 100, data: { shape: 'rect' } },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    expect(root.find('.dou-flow-editor__resize').exists()).toBe(true)
    const handle = root.find('.dou-whiteboard-node__turn')
    // the handle starts below the centre (50, 50); go round to its left
    handle.element.dispatchEvent(pointer('pointerdown', 50, 124))
    handle.element.dispatchEvent(pointer('pointermove', 0, 50))
    await ticks()
    expect(root.find('.dou-whiteboard-node').attributes('style')).toContain('rotate: 90deg')
    expect(flow.value.nodes[0]!.data).not.toHaveProperty('rotation')
    handle.element.dispatchEvent(pointer('pointerup', 0, 50))
    await ticks()
    expect(flow.value.nodes[0]!.data).toMatchObject({ rotation: 90 })
    expect(root.find('[aria-live]').text()).toBe('已旋转到 90°')
    expect(root.find('.dou-flow-editor__resize').exists()).toBe(false)
    expect(root.find('.dou-whiteboard-node__corner').exists()).toBe(true)
  })

  it('lets Escape put a turn back', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [{ id: 'a', type: 'sticky', x: 0, y: 0, width: 100, height: 100, data: {} }],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const handle = root.find('.dou-whiteboard-node__turn')
    handle.element.dispatchEvent(pointer('pointerdown', 50, 124))
    handle.element.dispatchEvent(pointer('pointermove', 0, 50))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    handle.element.dispatchEvent(pointer('pointerup', 0, 50))
    await ticks()
    expect(flow.value.nodes[0]!.data).not.toHaveProperty('rotation')
    expect(root.find('.dou-whiteboard-node').attributes('style') ?? '').not.toContain('rotate')
  })
})

describe('layers', () => {
  it('draws nodes by z, then in document order', async () => {
    const { root } = setup({
      version: 1,
      nodes: [card('a', 0, 2), card('b', 50), card('c', 300, -1)],
      edges: [],
    })
    await ticks()
    expect(order(root)).toEqual(['c', 'b', 'a'])
  })

  it('moves the selection one step past what it overlaps, or to the top or bottom', async () => {
    const { root, selection } = setup({
      version: 1,
      // a and b overlap; c is far off
      nodes: [card('a', 0), card('b', 50), card('c', 400)],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['a'], edges: [] }
    await ticks()
    const press = (k: string, shift = false) =>
      root.element.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, ctrlKey: true, shiftKey: shift, bubbles: true }),
      )
    press(']')
    await ticks()
    // past b only: c doesn't overlap, so a stays under it
    expect(order(root)).toEqual(['b', 'a', 'c'])
    expect(root.find('[aria-live]').text()).toBe('上移一层')
    press('[', true)
    await ticks()
    expect(order(root)).toEqual(['a', 'b', 'c'])
    press('[', true)
    await ticks()
    // already at the bottom: nothing to undo, and it says so
    expect(root.find('[aria-live]').text()).toBe('已经在最底层')
    press('[')
    await ticks()
    expect(root.find('[aria-live]').text()).toBe('已经在最底层')
    press(']', true)
    await ticks()
    expect(order(root)).toEqual(['b', 'c', 'a'])
  })

  it('works in a plain flow too, through flowKit', async () => {
    const flow = ref<FlowDocument>({
      version: 1,
      nodes: [
        { id: 'a', x: 0, y: 0, width: 100, height: 60, data: { label: 'a' } },
        { id: 'b', x: 50, y: 20, width: 100, height: 60, data: { label: 'b' } },
        { id: 'c', x: 400, y: 0, width: 100, height: 60, data: { label: 'c' } },
      ],
      edges: [],
    })
    const selection = ref<FlowSelection>({ nodes: ['b'], edges: [] })
    const wrapper = mount(
      defineComponent(
        () => () =>
          h(DouFlowEditor, {
            modelValue: flow.value,
            'onUpdate:modelValue': (value: FlowDocument) => (flow.value = value),
            selection: selection.value,
            'onUpdate:selection': (value: FlowSelection) => (selection.value = value),
          }),
      ),
      { attachTo: document.body },
    )
    mounted.push(wrapper)
    await ticks()
    const root = wrapper.find('.dou-flow-editor')
    root.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: '[', ctrlKey: true, bubbles: true }),
    )
    await ticks()
    expect(order(root)).toEqual(['b', 'a', 'c'])
    expect(root.find('[aria-live]').text()).toBe('下移一层')
    // c overlaps nothing: a step up has nothing to pass
    selection.value = { nodes: ['c'], edges: [] }
    await ticks()
    root.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: ']', ctrlKey: true, bubbles: true }),
    )
    await ticks()
    expect(root.find('[aria-live]').text()).toBe('已经在最上层')
  })

  it('puts what is added on top, once nodes have a z', async () => {
    const { flow, tool, drag } = setup({ version: 1, nodes: [card('a', 0, 3)], edges: [] })
    await ticks()
    tool.value = 'rect'
    await ticks()
    await drag([500, 500])
    expect(flow.value.nodes[1]!.z).toBe(4)
  })
})

const dropFailing = async (names: string[], kit: Parameters<typeof whiteboardKit>[0] = {}) => {
  const flow = ref<FlowDocument>({ version: 1, nodes: [], edges: [] })
  const wrapper = mount(
    defineComponent(
      () => () =>
        h(DouFlowEditor, {
          modelValue: flow.value,
          'onUpdate:modelValue': (value: FlowDocument) => (flow.value = value),
          extensions: [
            flowKit(),
            whiteboardKit({
              upload: (file) =>
                file.name.startsWith('ok')
                  ? '/ok.png'
                  : Promise.reject(new Error(`offline: ${file.name}`)),
              ...kit,
            }),
          ],
        }),
    ),
    { attachTo: document.body },
  )
  mounted.push(wrapper)
  await ticks()
  const root = wrapper.find('.dou-flow-editor')
  const drop = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(drop, 'dataTransfer', {
    value: {
      files: names.map((name) => new File(['x'], name, { type: 'image/png' })),
      types: ['Files'],
    },
  })
  root.element.dispatchEvent(drop)
  await new Promise((resolve) => setTimeout(resolve, 0))
  await ticks()
  return { flow, root }
}
// the toast's own rendering is tested with the toast; here, what is shown
const toasts = () =>
  vi.mocked(toast.danger).mock.calls.map(([message, options]) => {
    // at the bottom, clear of the board's toolbar
    expect(options).toEqual({ placement: 'bottom' })
    return message
  })

describe('images', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('adds dropped image files through the upload, at the drop point', async () => {
    // an image that "loads" at 640 × 480
    vi.stubGlobal(
      'Image',
      class extends EventTarget {
        naturalWidth = 640
        naturalHeight = 480
        set src(_: string) {
          queueMicrotask(() => this.dispatchEvent(new Event('load')))
        }
      },
    )
    const uploaded: string[] = []
    const upload = async (file: File) => {
      uploaded.push(file.name)
      return `https://example.com/${encodeURIComponent(file.name)}`
    }
    const flow = ref<FlowDocument>({ version: 1, nodes: [], edges: [] })
    const wrapper = mount(
      defineComponent(
        () => () =>
          h(DouFlowEditor, {
            modelValue: flow.value,
            'onUpdate:modelValue': (value: FlowDocument) => (flow.value = value),
            extensions: [flowKit(), whiteboardKit({ upload })],
          }),
      ),
      { attachTo: document.body },
    )
    mounted.push(wrapper)
    await ticks()
    const root = wrapper.find('.dou-flow-editor')
    const files = [
      new File(['x'], '展览海报.png', { type: 'image/png' }),
      new File(['y'], 'notes.txt', { type: 'text/plain' }),
    ]
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperties(drop, {
      dataTransfer: { value: { files, types: ['Files'] } },
      clientX: { value: 300 },
      clientY: { value: 200 },
    })
    root.element.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await ticks()
    expect(uploaded).toEqual(['展览海报.png'])
    expect(flow.value.nodes).toHaveLength(1)
    // at most 320 on its longer side, keeping its shape
    expect(flow.value.nodes[0]).toMatchObject({
      type: 'image',
      width: 320,
      height: 240,
      data: {
        src: 'https://example.com/%E5%B1%95%E8%A7%88%E6%B5%B7%E6%8A%A5.png',
        alt: '展览海报',
      },
    })
    expect(root.find('.dou-whiteboard-node__image').attributes('alt')).toBe('展览海报')
  })

  it('takes the description an upload gives', async () => {
    vi.stubGlobal(
      'Image',
      class extends EventTarget {
        naturalWidth = 100
        naturalHeight = 100
        set src(_: string) {
          queueMicrotask(() => this.dispatchEvent(new Event('load')))
        }
      },
    )
    const flow = ref<FlowDocument>({ version: 1, nodes: [], edges: [] })
    const wrapper = mount(
      defineComponent(
        () => () =>
          h(DouFlowEditor, {
            modelValue: flow.value,
            'onUpdate:modelValue': (value: FlowDocument) => (flow.value = value),
            extensions: [
              flowKit(),
              whiteboardKit({ upload: () => ({ src: '/poster.png', alt: '上海展览海报' }) }),
            ],
          }),
      ),
      { attachTo: document.body },
    )
    mounted.push(wrapper)
    await ticks()
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [new File(['x'], 'IMG_0412.png', { type: 'image/png' })], types: ['Files'] },
    })
    wrapper.find('.dou-flow-editor').element.dispatchEvent(drop)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await ticks()
    expect(flow.value.nodes[0]!.data).toEqual({ src: '/poster.png', alt: '上海展览海报' })
  })

  beforeEach(() => {
    vi.spyOn(toast, 'danger').mockImplementation(() => ({
      id: 0,
      close: () => {},
      update: () => {},
    }))
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows a danger toast when an upload fails', async () => {
    const { flow } = await dropFailing(['a.png'])
    expect(flow.value.nodes).toHaveLength(0)
    expect(toasts()).toEqual(['a.png 没能添加'])
  })

  it('shows one toast for all the images of a drop that failed', async () => {
    vi.stubGlobal(
      'Image',
      class extends EventTarget {
        naturalWidth = 640
        naturalHeight = 480
        set src(_: string) {
          queueMicrotask(() => this.dispatchEvent(new Event('load')))
        }
      },
    )
    const { flow } = await dropFailing(['a.png', 'ok.png', 'b.png'])
    expect(flow.value.nodes).toHaveLength(1)
    expect(toasts()).toEqual(['2 张图片没能添加'])
  })

  it('hands failed uploads to onUploadError instead of the toast', async () => {
    const onUploadError = vi.fn<WhiteboardUploadErrorHandler>()
    const { root } = await dropFailing(['a.png', 'b.png'], { onUploadError })
    expect(toasts()).toEqual([])
    expect(onUploadError).toHaveBeenCalledTimes(2)
    const [file, error] = onUploadError.mock.calls[0]!
    expect((error as Error).message).toBe('offline: a.png')
    expect((file as File).name).toBe('a.png')
    // the app tells the user, screen readers included
    expect(root.find('[aria-live]').text()).not.toContain('没能添加')
  })

  it('keeps adding the other images when onUploadError throws', async () => {
    vi.stubGlobal(
      'Image',
      class extends EventTarget {
        naturalWidth = 640
        naturalHeight = 480
        set src(_: string) {
          queueMicrotask(() => this.dispatchEvent(new Event('load')))
        }
      },
    )
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const thrown = new Error('broken handler')
    const { flow } = await dropFailing(['a.png', 'ok-1.png', 'ok-2.png'], {
      onUploadError: () => {
        throw thrown
      },
    })
    expect(flow.value.nodes).toHaveLength(2)
    expect(logged).toHaveBeenCalledWith('[@dou-ui/flow] onUploadError threw', thrown)
  })

  it('treats an upload without a src as failed', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { flow } = await dropFailing(['a.png'], {
      upload: () => ({}) as unknown as string,
    })
    expect(flow.value.nodes).toHaveLength(0)
    expect(toasts()).toEqual(['a.png 没能添加'])
    expect(warned.mock.calls[0]![0]).toMatch(
      /^\[@dou-ui\/flow\] upload returned no src for "a.png"/,
    )
  })

  it('lets insertImages take its own onUploadError', async () => {
    const kitError = vi.fn<WhiteboardUploadErrorHandler>()
    const ownError = vi.fn<WhiteboardUploadErrorHandler>()
    let context!: FlowEditorContext
    const grab = defineFlowExtension({
      name: 'grab',
      layers: {
        above: [
          defineComponent(() => {
            context = useFlowEditor()
            return () => null
          }),
        ],
      },
    })
    const wrapper = mount(
      defineComponent(
        () => () =>
          h(DouFlowEditor, {
            modelValue: { version: 1, nodes: [], edges: [] },
            extensions: [flowKit(), whiteboardKit({ onUploadError: kitError }), grab],
          }),
      ),
      { attachTo: document.body },
    )
    mounted.push(wrapper)
    await ticks()
    await insertImages(context, [new File(['x'], 'a.png', { type: 'image/png' })], {
      upload: () => Promise.reject(new Error('offline')),
      onUploadError: ownError,
    })
    expect(ownError).toHaveBeenCalledTimes(1)
    expect(kitError).not.toHaveBeenCalled()
  })
})

const colorPopover = () =>
  [...document.body.querySelectorAll<HTMLElement>('.dou-flow-color-popover')].find(
    (el) => el.style.display !== 'none',
  ) ?? null

const customColorPopover = () =>
  [...document.body.querySelectorAll<HTMLElement>('.dou-flow-color-custom-popover')].find(
    (el) => el.style.display !== 'none',
  ) ?? null

describe('colors and borderless shapes', () => {
  it('edits shape fill, border color, borderless state and text color with undo/redo', async () => {
    const { root, flow, selection, editor } = setup({
      version: 1,
      nodes: [
        {
          id: 's',
          type: 'shape',
          x: 0,
          y: 0,
          width: 160,
          height: 100,
          data: { shape: 'rect', text: '架构模块' },
        },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['s'], edges: [] }
    await ticks()

    const toolbarButtons = () => root.findAll('.dou-flow-toolbar button')
    expect(toolbarButtons().map((b) => b.attributes('aria-label'))).toEqual([
      '背景颜色：默认',
      '边框颜色：默认',
      '文字颜色：默认',
      '复制一份',
      '删除',
      '更多',
    ])

    // 1. Pick fill color: blue
    await toolbarButtons()[0]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="蓝色"]')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toEqual({
      shape: 'rect',
      text: '架构模块',
      fill: 'blue',
    })
    const nodeEl = () => root.find('.dou-whiteboard-node')
    expect(nodeEl().attributes('style')).toContain(
      '--dou-whiteboard-shape-fill: var(--dou-whiteboard-fill-blue)',
    )
    expect(toolbarButtons()[0]!.attributes('aria-label')).toBe('背景颜色：蓝色')

    // 2. Pick border color: red
    await toolbarButtons()[1]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="红色"]')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toMatchObject({ fill: 'blue', stroke: 'red' })
    expect(nodeEl().attributes('style')).toContain(
      '--dou-whiteboard-shape-stroke: var(--dou-whiteboard-color-red)',
    )

    // 3. Switch to borderless
    await toolbarButtons()[1]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toMatchObject({ fill: 'blue', stroke: 'none' })
    expect(nodeEl().classes()).toContain('is-borderless')
    expect(toolbarButtons()[1]!.attributes('aria-label')).toBe('边框颜色：无边框')

    // 4. Switch fill to transparent (none)
    await toolbarButtons()[0]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toMatchObject({ fill: 'none', stroke: 'none' })
    expect(nodeEl().attributes('style')).toContain('--dou-whiteboard-shape-fill: none')
    expect(toolbarButtons()[0]!.attributes('aria-label')).toBe('背景颜色：无填充')

    // 5. Pick text color: purple
    await toolbarButtons()[2]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="紫色"]')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toMatchObject({
      fill: 'none',
      stroke: 'none',
      textColor: 'purple',
    })
    expect(nodeEl().attributes('style')).toContain(
      '--dou-whiteboard-text-color: var(--dou-whiteboard-color-purple)',
    )

    // 6. Undo & redo work step by step
    expect(editor.value!.undo()).toBe(true)
    await ticks()
    expect(flow.value.nodes[0]!.data!.textColor).toBeUndefined()
    expect(editor.value!.undo()).toBe(true)
    await ticks()
    expect(flow.value.nodes[0]!.data!.fill).toBe('blue')
    expect(editor.value!.redo()).toBe(true)
    await ticks()
    expect(flow.value.nodes[0]!.data!.fill).toBe('none')
  })

  it('keeps legacy tone intact on the untouched channel when editing shape fill or stroke', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 's',
          type: 'shape',
          x: 0,
          y: 0,
          width: 160,
          height: 100,
          data: { shape: 'rect', text: '旧数据', tone: 'success' },
        },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['s'], edges: [] }
    await ticks()

    const buttons = () => root.findAll('.dou-flow-toolbar button')
    expect(buttons()[0]!.attributes('aria-label')).toBe('背景颜色：成功')
    expect(buttons()[1]!.attributes('aria-label')).toBe('边框颜色：成功')

    // Remove border while keeping the legacy success fill
    await buttons()[1]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toEqual({
      shape: 'rect',
      text: '旧数据',
      fill: 'success',
      stroke: 'none',
    })
    expect(root.find('.dou-whiteboard-node').classes()).toContain('is-borderless')
  })

  it('treats transparent stroke and fill the same as none', async () => {
    const { root, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 's',
          type: 'shape',
          x: 0,
          y: 0,
          width: 160,
          height: 100,
          data: { shape: 'ellipse', fill: 'transparent', stroke: 'transparent', text: '透明' },
        },
      ],
      edges: [],
    })
    await ticks()
    selection.value = { nodes: ['s'], edges: [] }
    await ticks()

    const node = root.find('.dou-whiteboard-node')
    expect(node.classes()).toContain('is-borderless')
    expect(node.attributes('style')).toContain('--dou-whiteboard-shape-fill: none')
    const buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('aria-label')).toBe('背景颜色：无填充')
    expect(buttons[1]!.attributes('aria-label')).toBe('边框颜色：无边框')
  })

  it('edits sticky, text, ink and connector colors, including custom hex colors', async () => {
    const { root, flow, selection, editor } = setup({
      version: 1,
      nodes: [
        { id: 'n', type: 'sticky', x: 0, y: 0, width: 140, height: 140, data: { text: '便签' } },
        { id: 't', type: 'text', x: 200, y: 0, width: 160, data: { text: '独立文字' } },
        {
          id: 'i',
          type: 'ink',
          x: 0,
          y: 200,
          width: 60,
          height: 20,
          data: { box: [60, 20], points: [4, 10, 0.5, 56, 10, 0.5] },
        },
      ],
      edges: [
        {
          id: 'c',
          type: 'connector',
          source: { node: 'n', port: 'right' },
          target: { node: 't', port: 'left-in' },
        },
      ],
    })
    await ticks()

    // Sticky: fill + text color (no border button)
    selection.value = { nodes: ['n'], edges: [] }
    await ticks()
    let buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons.slice(0, 2).map((b) => b.attributes('aria-label'))).toEqual([
      '背景颜色：默认',
      '文字颜色：默认',
    ])
    await buttons[0]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="绿色"]')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data).toEqual({ text: '便签', fill: 'green' })

    // Text: text color only
    selection.value = { nodes: ['t'], edges: [] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('aria-label')).toBe('文字颜色：默认')
    expect(buttons.map((b) => b.attributes('aria-label'))).not.toContain('背景颜色：默认')
    await buttons[0]!.trigger('click')
    await ticks()
    // Open secondary custom DouColorPanel popover and type a hex color
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="自定义颜色"]')!.click()
    await ticks()
    expect(colorPopover()!.querySelector('.dou-color-panel')).toBeNull()
    const customPop = customColorPopover()
    expect(customPop).toBeTruthy()
    const input = customPop!.querySelector<HTMLInputElement>('.dou-color-panel input')!
    expect(input).toBeTruthy()
    input.value = '#e11d48'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await ticks()
    expect(flow.value.nodes[1]!.data).toEqual({ text: '独立文字', color: '#e11d48' })
    expect(root.find('.dou-whiteboard-node.is-text').attributes('style')).toContain(
      '--dou-whiteboard-text-color: #e11d48',
    )
    // Escape closes only the secondary custom popover, keeping the primary swatches open
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await ticks()
    expect(customColorPopover()).toBeNull()
    expect(colorPopover()).toBeTruthy()
    // Second Escape closes the primary swatch popover
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await ticks()
    expect(colorPopover()).toBeNull()

    // Ink: line color
    selection.value = { nodes: ['i'], edges: [] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('aria-label')).toBe('线条颜色：默认')
    await buttons[0]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="橙色"]')!.click()
    await ticks()
    expect(flow.value.nodes[2]!.data!.color).toBe('orange')

    // Connector: line color applied to path and arrowhead marks, then reset to default
    selection.value = { nodes: [], edges: ['c'] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[3]!.attributes('aria-label')).toBe('线条颜色：默认')
    await buttons[3]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="蓝色"]')!.click()
    await ticks()
    expect(flow.value.edges[0]!.data).toEqual({ color: 'blue' })
    expect(root.find('.dou-flow-editor__edge:not(.is-mark)').attributes('style')).toContain(
      '--dou-flow-connector-color: var(--dou-whiteboard-color-blue)',
    )
    expect(root.find('.dou-flow-editor__edge.is-mark').attributes('style')).toContain(
      '--dou-flow-connector-color: var(--dou-whiteboard-color-blue)',
    )
    // Reset to default drops empty edge data cleanly
    await root.findAll('.dou-flow-toolbar button')[3]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="默认"]')!.click()
    await ticks()
    expect(flow.value.edges[0]!.data).toBeUndefined()
    expect(editor.value!.undo()).toBe(true)
    await ticks()
    expect(flow.value.edges[0]!.data).toEqual({ color: 'blue' })
  })

  it('supports mixed multi-selection on nodes and connectors, and disables locked nodes', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 'a',
          type: 'shape',
          x: 0,
          y: 0,
          width: 120,
          height: 80,
          data: { shape: 'rect', text: 'A', fill: 'blue', stroke: 'blue', textColor: 'blue' },
        },
        {
          id: 'b',
          type: 'shape',
          x: 200,
          y: 0,
          width: 120,
          height: 80,
          data: { shape: 'rect', text: 'B', fill: 'red', stroke: 'none', textColor: 'red' },
        },
        {
          id: 't',
          type: 'text',
          x: 0,
          y: 160,
          width: 120,
          data: { text: 'T', color: 'green' },
        },
        {
          id: 'locked',
          type: 'shape',
          x: 200,
          y: 160,
          width: 120,
          height: 80,
          locked: true,
          data: { shape: 'rect', text: '锁定' },
        },
      ],
      edges: [
        {
          id: 'e1',
          type: 'connector',
          source: { node: 'a', port: 'right' },
          target: { node: 'b', port: 'left-in' },
          data: { color: 'red' },
        },
        {
          id: 'e2',
          type: 'connector',
          source: { node: 'a', port: 'bottom' },
          target: { node: 't', port: 'top-in' },
          data: { color: 'blue' },
        },
      ],
    })
    await ticks()

    // Two shapes with differing fill/stroke/textColor show mixed and update together
    selection.value = { nodes: ['a', 'b'], edges: [] }
    await ticks()
    let buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons.slice(0, 3).map((b) => b.attributes('aria-label'))).toEqual([
      '背景颜色：多种',
      '边框颜色：多种',
      '文字颜色：多种',
    ])
    await buttons[1]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data!.stroke).toBe('none')
    expect(flow.value.nodes[1]!.data!.stroke).toBe('none')

    // Shape + Text shows text color and writes `textColor` on shape and `color` on text
    selection.value = { nodes: ['a', 't'], edges: [] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('aria-label')).toBe('文字颜色：多种')
    await buttons[0]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="粉色"]')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data!.textColor).toBe('pink')
    expect(flow.value.nodes[2]!.data!.color).toBe('pink')

    // Two connectors with differing colors show mixed and batch-update
    selection.value = { nodes: [], edges: ['e1', 'e2'] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[3]!.attributes('aria-label')).toBe('线条颜色：多种')
    await buttons[3]!.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="绿色"]')!.click()
    await ticks()
    expect(flow.value.edges[0]!.data!.color).toBe('green')
    expect(flow.value.edges[1]!.data!.color).toBe('green')

    // Locked node disables color controls
    selection.value = { nodes: ['locked'], edges: [] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('disabled')).toBeDefined()
    expect(buttons[1]!.attributes('disabled')).toBeDefined()
    expect(buttons[2]!.attributes('disabled')).toBeDefined()
  })

  it('shows transparent sticky fill as no-fill and ignores none on opaque channels', async () => {
    const { root, flow, selection } = setup({
      version: 1,
      nodes: [
        {
          id: 'sticky-none',
          type: 'sticky',
          x: 0,
          y: 0,
          width: 140,
          height: 140,
          data: { text: '透明便签', fill: 'none' },
        },
        {
          id: 'shape-none',
          type: 'shape',
          x: 200,
          y: 0,
          width: 140,
          height: 80,
          data: { shape: 'rect', text: '透明矩形', fill: 'transparent', textColor: 'transparent' },
        },
        {
          id: 'txt-none',
          type: 'text',
          x: 0,
          y: 200,
          width: 120,
          data: { text: '文字', color: 'none' },
        },
        {
          id: 'ink-none',
          type: 'ink',
          x: 200,
          y: 200,
          width: 60,
          height: 20,
          data: { box: [60, 20], points: [4, 10, 0.5, 56, 10, 0.5], color: 'none' },
        },
        {
          id: 'ink-tone',
          type: 'ink',
          x: 320,
          y: 200,
          width: 60,
          height: 20,
          data: {
            box: [60, 20],
            points: [4, 10, 0.5, 56, 10, 0.5],
            color: 'transparent',
            tone: 'primary',
          },
        },
      ],
      edges: [
        {
          id: 'e-none',
          type: 'connector',
          source: { node: 'sticky-none', port: 'right' },
          target: { node: 'shape-none', port: 'left-in' },
          data: { color: 'none' },
        },
      ],
    })
    await ticks()

    // 1. Transparent sticky shows "背景颜色：无填充" and does not mis-highlight custom button
    selection.value = { nodes: ['sticky-none'], edges: [] }
    await ticks()
    let buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('aria-label')).toBe('背景颜色：无填充')
    expect(buttons[0]!.classes()).toContain('is-none')
    expect(buttons[0]!.find('.dou-flow-toolbar__color-bar').exists()).toBe(true)
    expect(buttons[0]!.findAll('.dou-flow-toolbar__color-bar > span').length).toBe(3)
    expect(buttons[0]!.findAll('svg').length).toBe(1)
    expect(buttons[1]!.find('.dou-flow-toolbar__color-bar').exists()).toBe(true)
    expect(buttons[1]!.findAll('.dou-flow-toolbar__color-bar > span').length).toBe(0)
    expect(buttons[1]!.findAll('svg').length).toBe(1)
    await buttons[0]!.trigger('click')
    await ticks()
    let pop = colorPopover()!
    const noneBtn = pop.querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!
    expect(noneBtn.textContent?.trim()).toBe('无填充')
    expect(noneBtn.getAttribute('aria-pressed')).toBe('true')
    const customBtn = pop.querySelector<HTMLButtonElement>(
      '.dou-flow-color-popover__swatch.is-custom',
    )!
    expect(customBtn.getAttribute('aria-pressed')).toBe('false')
    expect(customBtn.classList.contains('has-custom')).toBe(false)
    expect(customBtn.querySelector('svg')).toBeTruthy()
    // Sticky can switch from transparent to a preset color and back to transparent
    pop.querySelector<HTMLButtonElement>('button[aria-label="蓝色"]')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data!.fill).toBe('blue')
    const coloredFillBtn = root.findAll('.dou-flow-toolbar button')[0]!
    expect(coloredFillBtn.classes()).toContain('has-swatch')
    expect(coloredFillBtn.classes()).not.toContain('is-none')
    expect(coloredFillBtn.attributes('style')).toContain('--dou-whiteboard-color-blue')
    expect(coloredFillBtn.find('.dou-flow-toolbar__color-bar').exists()).toBe(true)
    await coloredFillBtn.trigger('click')
    await ticks()
    colorPopover()!.querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!.click()
    await ticks()
    expect(flow.value.nodes[0]!.data!.fill).toBe('none')

    // 2. Mixed transparent sticky + transparent shape shows "背景颜色：无填充" cleanly
    selection.value = { nodes: ['sticky-none', 'shape-none'], edges: [] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[0]!.attributes('aria-label')).toBe('背景颜色：无填充')
    await buttons[0]!.trigger('click')
    await ticks()
    pop = colorPopover()!
    expect(
      pop
        .querySelector<HTMLButtonElement>('.dou-flow-color-popover__none')!
        .getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      pop
        .querySelector<HTMLButtonElement>('.dou-flow-color-popover__swatch.is-custom')!
        .getAttribute('aria-pressed'),
    ).toBe('false')

    // 3. Opaque channels (shape textColor, standalone text, ink, connector) normalize 'none' to default
    selection.value = { nodes: ['shape-none'], edges: [] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[2]!.attributes('aria-label')).toBe('文字颜色：默认')
    await buttons[2]!.trigger('click')
    await ticks()
    pop = colorPopover()!
    expect(
      pop
        .querySelector<HTMLButtonElement>('.dou-flow-color-popover__swatch.is-default')!
        .getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      pop
        .querySelector<HTMLButtonElement>('.dou-flow-color-popover__swatch.is-custom')!
        .getAttribute('aria-pressed'),
    ).toBe('false')

    selection.value = { nodes: ['txt-none'], edges: [] }
    await ticks()
    expect(root.findAll('.dou-flow-toolbar button')[0]!.attributes('aria-label')).toBe(
      '文字颜色：默认',
    )

    selection.value = { nodes: ['ink-none'], edges: [] }
    await ticks()
    expect(root.findAll('.dou-flow-toolbar button')[0]!.attributes('aria-label')).toBe(
      '线条颜色：默认',
    )

    // Ink with color: 'transparent' and legacy tone: 'primary' reflects the active tone
    selection.value = { nodes: ['ink-tone'], edges: [] }
    await ticks()
    expect(root.findAll('.dou-flow-toolbar button')[0]!.attributes('aria-label')).toBe(
      '线条颜色：主色',
    )

    selection.value = { nodes: [], edges: ['e-none'] }
    await ticks()
    buttons = root.findAll('.dou-flow-toolbar button')
    expect(buttons[3]!.attributes('aria-label')).toBe('线条颜色：默认')
    await buttons[3]!.trigger('click')
    await ticks()
    pop = colorPopover()!
    expect(
      pop
        .querySelector<HTMLButtonElement>('.dou-flow-color-popover__swatch.is-custom')!
        .getAttribute('aria-pressed'),
    ).toBe('false')
  })

  it('skips no-op color updates and resets live-drag undo groups on close or selection change', async () => {
    let now = 10_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const { wrapper, root, flow, selection, editor } = setup({
        version: 1,
        nodes: [
          {
            id: 'a',
            type: 'shape',
            x: 0,
            y: 0,
            width: 140,
            height: 80,
            data: { shape: 'rect', text: 'A', fill: 'blue' },
          },
          {
            id: 'b',
            type: 'shape',
            x: 200,
            y: 0,
            width: 140,
            height: 80,
            data: { shape: 'rect', text: 'B' },
          },
        ],
        edges: [
          {
            id: 'e1',
            type: 'connector',
            source: { node: 'a', port: 'right' },
            target: { node: 'b', port: 'left-in' },
          },
        ],
      })
      await ticks()

      // 1. Repeat-clicking active preset / default / borderless skips no-op history steps and keeps redo stack
      selection.value = { nodes: ['a'], edges: [] }
      await ticks()
      // Make one real edit then undo so redo is available
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="红色"]')!.click()
      await ticks()
      expect(editor.value!.undo()).toBe(true)
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('blue')
      expect(editor.value!.canRedo).toBe(true)

      // Clicking already-active "蓝色" must not record an undo entry or clear redo
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="蓝色"]')!.click()
      await ticks()
      expect(editor.value!.canUndo).toBe(false)
      expect(editor.value!.canRedo).toBe(true)

      // Clicking already-active "默认" on stroke and connector also preserves redo
      await root.findAll('.dou-flow-toolbar button')[1]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="默认"]')!.click()
      await ticks()
      expect(editor.value!.canUndo).toBe(false)
      expect(editor.value!.canRedo).toBe(true)

      selection.value = { nodes: [], edges: ['e1'] }
      await ticks()
      await root.findAll('.dou-flow-toolbar button')[3]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="默认"]')!.click()
      await ticks()
      expect(editor.value!.canUndo).toBe(false)
      expect(editor.value!.canRedo).toBe(true)

      // 2. Live custom drag paused > 1000ms before release settles without adding a duplicate undo step
      selection.value = { nodes: ['a'], edges: [] }
      await ticks()
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="自定义颜色"]')!.click()
      await ticks()
      let panel = wrapper.findComponent(DouColorPanel)
      panel.vm.$emit('update:modelValue', '#112233')
      await ticks()
      now += 200
      panel.vm.$emit('update:modelValue', '#445566')
      await ticks()
      // Pause beyond GROUP_WINDOW (1000ms) before releasing pointer with the same final color
      now += 1500
      panel.vm.$emit('change', '#445566')
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('#445566')
      // Single undo returns straight to 'blue'
      expect(editor.value!.undo()).toBe(true)
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('blue')
      expect(editor.value!.canUndo).toBe(false)
      // Close the still-open custom popover before starting the next interaction
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()

      // 3. Abandoning a live drag (closing popover without `change`) does not merge with a quick follow-up live drag
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="自定义颜色"]')!.click()
      await ticks()
      panel = wrapper.findComponent(DouColorPanel)
      panel.vm.$emit('update:modelValue', '#123456')
      await ticks()
      // Close popover via toggle click without emitting `change`
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      // Within 100ms, reopen on the same node and start a new live drag
      now += 100
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="自定义颜色"]')!.click()
      await ticks()
      panel = wrapper.findComponent(DouColorPanel)
      panel.vm.$emit('update:modelValue', '#654321')
      panel.vm.$emit('change', '#654321')
      await ticks()
      // Close popover before undo checks
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('#654321')
      // Undo reverts '#654321' -> '#123456', then a second undo reverts '#123456' -> 'blue'
      expect(editor.value!.undo()).toBe(true)
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('#123456')
      expect(editor.value!.undo()).toBe(true)
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('blue')

      // 4. Switching selection during an unfinished live drag never merges node B into node A's undo step
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="自定义颜色"]')!.click()
      await ticks()
      panel = wrapper.findComponent(DouColorPanel)
      panel.vm.$emit('update:modelValue', '#abcdef')
      await ticks()
      now += 100
      selection.value = { nodes: ['b'], edges: [] }
      await ticks()
      await root.findAll('.dou-flow-toolbar button')[0]!.trigger('click')
      await ticks()
      colorPopover()!.querySelector<HTMLButtonElement>('button[aria-label="红色"]')!.click()
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('#abcdef')
      expect(flow.value.nodes[1]!.data!.fill).toBe('red')
      // First undo reverts only node B; node A stays '#abcdef'
      expect(editor.value!.undo()).toBe(true)
      await ticks()
      expect(flow.value.nodes[1]!.data!.fill).toBeUndefined()
      expect(flow.value.nodes[0]!.data!.fill).toBe('#abcdef')
      // Second undo reverts node A
      expect(editor.value!.undo()).toBe(true)
      await ticks()
      expect(flow.value.nodes[0]!.data!.fill).toBe('blue')
    } finally {
      nowSpy.mockRestore()
    }
  })
})

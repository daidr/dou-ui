import { mount } from '@vue/test-utils'
import { DouUI, en } from 'dou-ui'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { setInstalledAppContext } from '../../../dou-ui/src/utils/app-context'
import {
  drawCard,
  DouFlowEditor,
  defineNodeType,
  flowKit,
  renderFlowPNG,
  renderFlowSVG,
  type FlowEditorExpose,
} from '../index'
import type { FlowDocument, FlowExtension, FlowSelection } from '../index'
import { whiteboardKit } from '../whiteboard'
import { cutText, wrapText } from '../export/context'
import { plainColor } from '../export/color'

// jsdom lays nothing out: give every element a size so nodes get measured.
const descriptors = new Map<string, PropertyDescriptor | undefined>()
const sizes: Record<string, number> = {
  offsetWidth: 200,
  offsetHeight: 60,
  clientWidth: 800,
  clientHeight: 600,
}
beforeAll(() => {
  for (const [key, value] of Object.entries(sizes)) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key))
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value })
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

function setup(
  doc: FlowDocument,
  extensions: (FlowExtension | FlowExtension[])[] = [flowKit()],
  selected: string[] = [],
) {
  const flow = ref(doc)
  const selection = ref<FlowSelection>({ nodes: selected, edges: [] })
  const editor = ref<FlowEditorExpose>()
  const wrapper = mount(
    defineComponent(
      () => () =>
        h(DouFlowEditor, {
          ref: editor,
          modelValue: flow.value,
          'onUpdate:modelValue': (value: FlowDocument) => (flow.value = value),
          selection: selection.value,
          'onUpdate:selection': (value: FlowSelection) => (selection.value = value),
          extensions,
        }),
    ),
    { attachTo: document.body },
  )
  mounted.push(wrapper)
  return { editor, flow }
}

const ticks = async () => {
  for (let i = 0; i < 4; i++) await nextTick()
}

// one char per 7px
const measure = (text: string) => [...text].length * 7

describe('text layout', () => {
  it('wraps between words and wide characters, and inside a word only when it must', () => {
    expect(wrapText('周末去上海看展', 35, measure)).toEqual(['周末去上海', '看展'])
    expect(wrapText('容量 128\u00a0GB', 42, measure)).toEqual(['容量', '128\u00a0GB'])
    expect(wrapText('容量 128\u202fGB', 42, measure)).toEqual(['容量', '128\u202fGB'])
    expect(wrapText('A👩‍💻B', 7, measure)).toEqual(['A', '👩‍💻', 'B'])
    expect(wrapText('see the show', 50, measure)).toEqual(['see the', 'show'])
    expect(wrapText('abcdefghij', 35, measure)).toEqual(['abcde', 'fghij'])
    expect(wrapText('一\n\n二', 100, measure)).toEqual(['一', '', '二'])
  })

  it('cuts one line with an ellipsis', () => {
    expect(cutText('订周六上午的票', 35, measure)).toBe('订周六上…')
    expect(cutText('票', 35, measure)).toBe('票')
    // more lines follow: an ellipsis even when it fits
    expect(cutText('票 ', 35, measure, true)).toBe('票…')
    for (const part of ['📊', '𠮷', 'e\u0301', '🇨🇳', '👨‍👩‍👧‍👦']) {
      expect(cutText(`发布${part}计划`, 28, (t) => t.length * 7)).toBe('发布…')
    }
  })

  it('keeps colors SVG readers know as they are and rejects invalid or unsafe values', () => {
    expect(plainColor('#112233')).toBe('#112233')
    expect(plainColor('rgba(1, 2, 3, 0.5)')).toBe('rgba(1, 2, 3, 0.5)')
    expect(plainColor('transparent')).toBe('rgba(0, 0, 0, 0)')
    expect(plainColor('none')).toBe('none')
    expect(plainColor('#fff" onload="alert(1)')).toBe('')
    expect(plainColor('rgba(1, 2, 3, 0.5)" onclick="x')).toBe('')
    expect(plainColor('url(javascript:alert(1))')).toBe('')
    expect(plainColor('rgb(foo)')).toBe('')
    expect(plainColor('not-a-color')).toBe('')
    expect(plainColor('inherit')).toBe('')
  })
})

const doc = (): FlowDocument => ({
  version: 1,
  nodes: [
    {
      id: 'a',
      x: 0,
      y: 0,
      width: 160,
      height: 60,
      data: { label: '读取 <笔记>', outputs: [{ id: 'out' }] },
    },
    {
      id: 'b',
      x: 300,
      y: 0,
      width: 160,
      height: 60,
      data: { label: '发布', inputs: [{ id: 'in' }] },
    },
    { id: 'c', x: 0, y: 400, width: 160, height: 60, data: { label: '归档' } },
  ],
  edges: [
    {
      id: 'e',
      source: { node: 'a', port: 'out' },
      target: { node: 'b', port: 'in' },
      label: '摘要',
    },
  ],
})

describe('renderFlowSVG', () => {
  // the flow's styles, as `@dou-ui/flow/style` loads them
  let styles: HTMLStyleElement
  beforeEach(() => {
    styles = document.createElement('style')
    styles.textContent = '.dou-flow-editor { --dou-flow-editor-node-bg: #fff; }'
    document.head.append(styles)
  })
  afterEach(() => {
    styles.remove()
    setInstalledAppContext(null)
  })

  it('draws a document without an editor on the page, and leaves nothing behind', async () => {
    const given = doc()
    const before = JSON.stringify(given)
    const svg = await renderFlowSVG(given, { colorMode: 'dark', padding: 0, background: false })
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    expect(svg).toContain('读取 &lt;笔记&gt;')
    expect(svg).toContain('摘要')
    expect(svg).toContain('translate(300 0)')
    expect(svg.match(/<path d="M/g)?.length).toBe(1)
    expect(svg).not.toContain('<rect x="-')
    expect(document.body.children).toHaveLength(0)
    expect(JSON.stringify(given)).toBe(before)
  })

  it('uses the node types given', async () => {
    const box = defineNodeType({ type: 'box', draw: () => '<circle r="5" data-test="box"/>' })
    const svg = await renderFlowSVG(
      { version: 1, nodes: [{ id: 'x', type: 'box', x: 0, y: 0 }], edges: [] },
      { nodeTypes: [box] },
    )
    expect(svg).toContain('data-test="box"')
  })

  it('exports non-breaking spaces and whole graphemes in single-line labels', async () => {
    const box = defineNodeType({
      type: 'box',
      draw: (_, draw) =>
        draw.text('128\u00a0GB', { x: 0, y: 0, width: 100, height: 20 }, { nowrap: true }) +
        draw.text('A👩‍💻B', { x: 0, y: 20, width: 23, height: 20 }, { size: 10, nowrap: true }),
    })
    const svg = await renderFlowSVG(
      { version: 1, nodes: [{ id: 'x', type: 'box', x: 0, y: 0 }], edges: [] },
      { nodeTypes: [box] },
    )
    expect(svg).toContain('128\u00a0GB')
    expect(svg).toContain('>A…</tspan>')
    expect(() => encodeURIComponent(svg)).not.toThrow()
  })

  it('says to import the styles when they are not on the page', async () => {
    styles.remove()
    await expect(renderFlowPNG(doc())).rejects.toThrow(
      "[@dou-ui/flow] renderFlowPNG needs the flow styles, which load with <DouFlowEditor> only: import '@dou-ui/flow/style'",
    )
    expect(document.body.children).toHaveLength(0)
  })

  it('takes the locale of the app DouUI was installed in', async () => {
    const group = {
      version: 1,
      edges: [],
      nodes: [{ id: 'g', type: 'group', x: 0, y: 0, width: 300, height: 200 }],
    } as FlowDocument
    expect(await renderFlowSVG(group)).toContain('分组')
    createApp({ render: () => null }).use(DouUI, { locale: en })
    expect(await renderFlowSVG(group)).toContain('Group')
    // given, its own wins
    expect(await renderFlowSVG(group, { appContext: null })).toContain('分组')
  })

  it('warns once about a node type no one registered', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const lost = {
      version: 1,
      edges: [],
      nodes: [{ id: 'x', type: 'nope', x: 0, y: 0 }],
    } as FlowDocument
    await renderFlowSVG(lost)
    await renderFlowSVG(lost)
    expect(warn.mock.calls.filter(([m]) => String(m).includes('"nope"'))).toHaveLength(1)
    expect(String(warn.mock.calls[0]![0])).toMatch(
      /^\[@dou-ui\/flow\] node type "nope" is not registered/,
    )
    warn.mockRestore()
  })
})

describe('exportSVG', () => {
  it('draws every node and edge, with text escaped', async () => {
    const { editor } = setup(doc())
    await ticks()
    const svg = editor.value!.exportSVG()
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    expect(svg).toContain('读取 &lt;笔记&gt;')
    expect(svg).toContain('归档')
    expect(svg).toContain('摘要')
    expect(svg).toContain('translate(300 0)')
    expect(svg.match(/<path d="M/g)?.length).toBe(1)
    expect(svg).not.toMatch(/oklab|color-mix/)
    // the drawing and 24px around it; the label (21px high, on the line at y 0) reaches up most
    expect(svg).toMatch(/viewBox="-24 -35 /)
  })

  it('draws only the selection, and the edges between its nodes', async () => {
    const { editor } = setup(doc(), [flowKit()], ['a', 'c'])
    await ticks()
    const svg = editor.value!.exportSVG({ range: 'selection', padding: 0, background: false })
    expect(svg).toContain('归档')
    expect(svg).not.toContain('发布')
    expect(svg).not.toContain('摘要')
    expect(svg).toMatch(/viewBox="0 0 200 460"/)
  })

  it('throws when nothing is selected to export', async () => {
    const { editor } = setup(doc())
    await ticks()
    expect(() => editor.value!.exportSVG({ range: 'selection' })).toThrow(/nothing is selected/)
  })

  it('draws what is in view, at the canvas’s size', async () => {
    const { editor } = setup(doc())
    await ticks()
    editor.value!.zoomTo(1)
    const svg = editor.value!.exportSVG({ range: 'view' })
    expect(svg).toMatch(/ width="800" height="600" viewBox="-?\d+ -?\d+ 800 600"/)
  })

  it('cuts text that doesn’t fit with an ellipsis', async () => {
    const { editor } = setup(
      {
        version: 1,
        nodes: [
          {
            id: 's',
            type: 'shape',
            x: 0,
            y: 0,
            width: 100,
            height: 60,
            data: { text: '一段很长很长很长很长很长很长很长很长的文字' },
          },
        ],
        edges: [],
      },
      [flowKit(), whiteboardKit()],
    )
    await ticks()
    expect(editor.value!.exportSVG()).toMatch(/…<\/tspan>/)
  })

  it('draws extensions’ layers over the nodes', async () => {
    const { editor } = setup(doc(), [
      flowKit(),
      {
        name: 'marks',
        drawLayer: (_ctx, draw, nodes) =>
          nodes.map((node) => `<circle data-mark="${draw.escape(node.id)}" r="2"/>`).join(''),
      },
    ])
    await ticks()
    const svg = editor.value!.exportSVG()
    expect(svg).toMatch(/data-mark="a".*data-mark="b".*data-mark="c".*<\/svg>$/)
    expect(svg.indexOf('data-mark')).toBeGreaterThan(svg.lastIndexOf('归档'))
  })

  it('uses a node type’s draw, and a card with the name without one', async () => {
    const stamp = defineNodeType({
      type: 'stamp',
      draw: (node, draw) =>
        drawCard(draw) + `<circle data-stamp="${draw.escape(String(node.data?.label))}" r="4"/>`,
    })
    const plain = defineNodeType({ type: 'plain' })
    const { editor } = setup(
      {
        version: 1,
        nodes: [
          { id: 's', type: 'stamp', x: 0, y: 0, width: 80, height: 80, data: { label: '已审' } },
          { id: 'p', type: 'plain', x: 120, y: 0, width: 80, height: 40, data: { label: '备注' } },
        ],
        edges: [],
      },
      [flowKit(), { name: 'types', nodeTypes: [stamp, plain] }],
    )
    await ticks()
    const svg = editor.value!.exportSVG()
    expect(svg).toContain('data-stamp="已审"')
    expect(svg).toMatch(
      /<g transform="translate\(120 0\)"><rect [^>]*\/><text[^>]*><tspan[^>]*>备注</,
    )
  })

  it('draws a folded group without what is inside', async () => {
    const { editor } = setup({
      version: 1,
      nodes: [
        {
          id: 'g',
          type: 'group',
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          data: { label: '收集', collapsed: true },
        },
        {
          id: 'in',
          parent: 'g',
          x: 20,
          y: 60,
          width: 120,
          height: 40,
          data: { label: '本周日程' },
        },
      ],
      edges: [],
    })
    await ticks()
    const svg = editor.value!.exportSVG()
    expect(svg).toContain('收集')
    expect(svg).not.toContain('本周日程')
    // a picture has nothing to fold: no toggle
    expect(svg).not.toContain('<svg x="12" y="12"')
  })

  it('draws whiteboard nodes: turned, inked and with images', async () => {
    const { editor } = setup(
      {
        version: 1,
        nodes: [
          {
            id: 'r',
            type: 'shape',
            x: 0,
            y: 0,
            width: 100,
            height: 60,
            data: { shape: 'diamond', text: '周六有空？', rotation: 30 },
          },
          {
            id: 'i',
            type: 'ink',
            x: 200,
            y: 0,
            width: 40,
            height: 20,
            data: { box: [20, 10], points: [2, 2, 0.5, 18, 8, 0.5] },
          },
          {
            id: 'p',
            type: 'image',
            x: 300,
            y: 0,
            width: 80,
            height: 60,
            data: { src: 'https://example.com/a.png', alt: '海报' },
          },
        ],
        edges: [],
      },
      [flowKit(), whiteboardKit()],
    )
    await ticks()
    const svg = editor.value!.exportSVG()
    expect(svg).toContain('<g transform="rotate(30 100 30)"><polygon')
    expect(svg).toContain('周六有空？')
    // the stroke, its points fitted to the node's size: no stretched outline
    expect(svg).toMatch(/<path d="M[^"]+" fill="[^"]*"\/>/)
    expect(svg).not.toContain('scale(')
    expect(svg).toContain('<image href="https://example.com/a.png"')
    // the turned box is what the drawing covers
    expect(svg).toMatch(/viewBox="-\d+ -\d+ /)
  })

  it('draws whiteboard colors and borderless shapes faithfully in SVG export', async () => {
    const { editor } = setup(
      {
        version: 1,
        nodes: [
          {
            id: 'colored',
            type: 'shape',
            x: 0,
            y: 0,
            width: 140,
            height: 80,
            data: {
              shape: 'rect',
              text: '彩色矩形',
              fill: '#e1ebf7',
              stroke: '#3b6ea8',
              textColor: '#7a52a3',
            },
          },
          {
            id: 'borderless',
            type: 'shape',
            x: 220,
            y: 0,
            width: 140,
            height: 80,
            data: {
              shape: 'ellipse',
              text: '无边框椭圆',
              fill: '#f8e3e1',
              stroke: 'none',
            },
          },
          {
            id: 'ghost',
            type: 'shape',
            x: 220,
            y: 120,
            width: 140,
            height: 60,
            data: {
              shape: 'rect',
              text: '纯文字框',
              fill: 'none',
              stroke: 'none',
              textColor: '#b4453f',
            },
          },
          {
            id: 'note',
            type: 'sticky',
            x: 0,
            y: 120,
            width: 140,
            height: 120,
            data: { text: '自定义便签', fill: '#e1f0e2', textColor: '#3f7f4f' },
          },
          {
            id: 'txt',
            type: 'text',
            x: 420,
            y: 0,
            width: 120,
            height: 40,
            data: { text: '彩色文字', color: '#a8467a' },
          },
          {
            id: 'stroke',
            type: 'ink',
            x: 420,
            y: 80,
            width: 60,
            height: 20,
            data: { box: [60, 20], points: [4, 10, 0.5, 56, 10, 0.5], color: '#b0622a' },
          },
        ],
        edges: [
          {
            id: 'e1',
            type: 'connector',
            source: { node: 'colored', port: 'right' },
            target: { node: 'borderless', port: 'left-in' },
            data: { color: '#b4453f' },
          },
        ],
      },
      [flowKit(), whiteboardKit()],
    )
    await ticks()
    const svg = editor.value!.exportSVG()
    // Shape with independent fill, stroke and textColor
    expect(svg).toMatch(/<rect[^>]*fill="#e1ebf7" stroke="#3b6ea8"/)
    expect(svg).toMatch(/<text[^>]*fill="#7a52a3"[^>]*><tspan[^>]*>彩色矩形<\/tspan>/)
    // Borderless ellipse omits stroke
    expect(svg).toMatch(/<ellipse[^>]*fill="#f8e3e1" stroke="none"\/>/)
    // Transparent + borderless shape skips empty rect, keeps colored text
    expect(svg).toMatch(/<text[^>]*fill="#b4453f"[^>]*><tspan[^>]*>纯文字框<\/tspan>/)
    // Sticky custom fill & text color
    expect(svg).toMatch(/<rect[^>]*fill="#e1f0e2"\/>/)
    expect(svg).toMatch(/<text[^>]*fill="#3f7f4f"[^>]*><tspan[^>]*>自定义便签<\/tspan>/)
    // Standalone text color
    expect(svg).toMatch(/<text[^>]*fill="#a8467a"[^>]*><tspan[^>]*>彩色文字<\/tspan>/)
    // Ink color
    expect(svg).toMatch(/<path d="M[^"]+" fill="#b0622a"\/>/)
    // Connector line and arrowhead mark both use connector color
    const redPaths = svg.match(/<path d="[^"]+" fill="none" stroke="#b4453f"/g) ?? []
    expect(redPaths.length).toBe(2)
  })

  it('rejects unsafe or invalid custom colors and escapes SVG color attributes', async () => {
    const rawTextNode = defineNodeType({
      type: 'raw-text',
      draw: (_node, draw) =>
        draw.text(
          '安全文字',
          { x: 0, y: 0, width: 100, height: 40 },
          { color: '#fff" data-raw="1' },
        ),
    })
    const { editor } = setup(
      {
        version: 1,
        nodes: [
          {
            id: 'bad-shape',
            type: 'shape',
            x: 0,
            y: 0,
            width: 140,
            height: 80,
            data: {
              shape: 'rect',
              text: '形状',
              fill: '#fff" onload="alert(1)',
              stroke: 'rgb(1, 2, 3)" onclick="alert(2)',
              textColor: 'url(javascript:alert(3))',
            },
          },
          {
            id: 'bad-sticky',
            type: 'sticky',
            x: 200,
            y: 0,
            width: 140,
            height: 120,
            data: { text: '便签', fill: 'notacolor', textColor: 'inherit' },
          },
          {
            id: 'bad-text',
            type: 'text',
            x: 400,
            y: 0,
            width: 120,
            height: 40,
            data: { text: '文字', color: '#000"><script>alert(1)</script>' },
          },
          {
            id: 'bad-ink',
            type: 'ink',
            x: 400,
            y: 80,
            width: 60,
            height: 20,
            data: {
              box: [60, 20],
              points: [4, 10, 0.5, 56, 10, 0.5],
              color: 'not-a-color',
            },
          },
          {
            id: 'custom-raw',
            type: 'raw-text',
            x: 0,
            y: 160,
            width: 120,
            height: 40,
          },
        ],
        edges: [
          {
            id: 'bad-edge',
            type: 'connector',
            source: { node: 'bad-shape', port: 'right' },
            target: { node: 'bad-sticky', port: 'left-in' },
            data: { color: '#fff" onload="alert(4)' },
          },
        ],
      },
      [flowKit(), whiteboardKit(), { name: 'raw-text', nodeTypes: [rawTextNode] }],
    )
    await ticks()
    const svg = editor.value!.exportSVG()
    expect(svg).not.toContain('onload=')
    expect(svg).not.toContain('onclick=')
    expect(svg).not.toContain('<script>')
    expect(svg).not.toContain('javascript:')
    expect(svg).not.toContain('notacolor')
    expect(svg).not.toContain('not-a-color')
    expect(svg).not.toContain('inherit')
    // Even if a custom node passes an unvalidated string straight to draw.text, attribute quotes are escaped
    expect(svg).not.toContain('data-raw="1"')
    expect(svg).toContain('fill="#fff&quot; data-raw=&quot;1"')
  })
})

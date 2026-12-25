import { createApp, h, nextTick, ref } from 'vue'
import 'dou-ui/style.css'
import '../../packages/chart/src/style.css'
import '../../packages/flow/src/style.css'
import '../../packages/gantt/src/style.css'
import '../../packages/sheet/src/style.css'
import { DouChart, DouChartLine, DouChartPie, type ChartExpose } from '../../packages/chart/src'
import {
  defineNodeType,
  renderFlowSVG,
  renderFlowPNG,
  type FlowDocument,
} from '../../packages/flow/src'
import { DouGantt, type GanttExpose } from '../../packages/gantt/src'
import { DouSheet, type SheetExpose, type SheetWorkbook } from '../../packages/sheet/src'

const host = document.getElementById('app')!
const ready = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )
function svg(source: string) {
  // PNG encodes the SVG with encodeURIComponent, which rejects lone surrogates.
  encodeURIComponent(source)
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  if (doc.querySelector('parsererror')) throw new Error('Malformed SVG')
  return doc.documentElement
}
async function pixels(blob: Blob) {
  const image = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d')!.drawImage(image, 0, 0)
  image.close()
  return canvas.toDataURL()
}

async function check() {
  const sheet = ref<SheetExpose>()
  const gantt = ref<GanttExpose>()
  const empty = ref<ChartExpose>()
  const text = 'Release2026DouUIRevision123发布📊计划'
  const book: SheetWorkbook = {
    version: 1,
    styles: { w: { wrap: true } },
    sheets: [
      {
        name: '表',
        colSizes: { 0: 88 },
        rowSizes: { 0: 180 },
        cells: [[{ value: text, style: 'w' }]],
      },
    ],
  }
  const title = '正式版本发布📊计划 128 GB'
  createApp(() => [
    h(DouSheet, { ref: sheet, modelValue: book }),
    h(DouGantt, {
      ref: gantt,
      columns: [{ key: 'title', width: 127, title }],
      modelValue: {
        version: 1,
        links: [],
        tasks: [{ id: 'a', title, start: '2026-03-02', end: '2026-03-06' }],
      },
    }),
    h(DouChart, { ref: empty, data: [], x: 'x', height: 120 }, () => h(DouChartLine, { y: 'y' })),
  ]).mount(host)
  await ready()
  const grid = document.body.appendChild(svg(sheet.value!.exportSVG()))
  const lines = [...grid.querySelectorAll('tspan')]
  const widths = lines.map((line) => line.getComputedTextLength())
  const complete = lines.map((line) => line.textContent).join('') === text
  const header = svg(gantt.value!.exportSVG({ table: true })).querySelector('text')?.textContent
  await pixels(await sheet.value!.exportPNG())
  await pixels(await gantt.value!.exportPNG({ table: true }))

  const box = defineNodeType({
    type: 'box',
    draw: (_, draw) =>
      draw.text('发布📊计划', { x: 0, y: 0, width: 55, height: 22 }, { nowrap: true, size: 14 }) +
      draw.text('容量 128\u00a0GB', { x: 0, y: 24, width: 65, height: 56 }, { size: 14 }),
  })
  const doc: FlowDocument = {
    version: 1,
    nodes: [{ id: 'x', type: 'box', x: 0, y: 0, width: 100, height: 80 }],
    edges: [],
  }
  const flow = svg(await renderFlowSVG(doc, { nodeTypes: [box] })).textContent
  await pixels(await renderFlowPNG(doc, { nodeTypes: [box] }))

  document.documentElement.style.fontSize = '14px'
  const sizes = []
  for (const token of ['16px', '1rem', 'calc(1rem + 4px)']) {
    host.style.setProperty('--dou-font-size-sm', token)
    await ready()
    const page = getComputedStyle(host.querySelector('.dou-chart__empty')!).fontSize
    const exported = svg(empty.value!.exportSVG()).querySelector('text')?.getAttribute('font-size')
    const png = await pixels(await empty.value!.exportPNG())
    // Compare the actual raster to the same chart with an explicit px token.
    host.style.setProperty('--dou-font-size-sm', page)
    sizes.push({ page, exported, same: png === (await pixels(await empty.value!.exportPNG())) })
  }

  const reads = []
  const labels = []
  const original = Element.prototype.getBoundingClientRect
  let calls = 0
  Element.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('dou-chart__measure')) calls++
    return original.call(this)
  }
  try {
    const pie = ref<ChartExpose>()
    const target = document.body.appendChild(document.createElement('div'))
    target.style.width = '420px'
    const name = ref('')
    for (const length of [10, 100, 500]) {
      calls = 0
      name.value = `输出PNG${'x'.repeat(length)}`
      const app = createApp(() =>
        h(
          DouChart,
          {
            ref: pie,
            data: [
              { x: name.value, y: 60 },
              { x: '其他', y: 40 },
            ],
            x: 'x',
            height: 185,
            legend: false,
          },
          () => h(DouChartPie, { value: 'y', labels: true }),
        ),
      )
      app.mount(target)
      await ready()
      reads.push(calls)
      const texts = svg(pie.value!.exportSVG()).querySelectorAll('text')
      labels.push([...texts].find((item) => item.textContent?.startsWith('输出'))?.textContent)
      if (length === 500) {
        calls = 0
        for (let i = 0; i < 100; i++) {
          name.value = `更新${i} ${'x'.repeat(500)}`
          await nextTick()
        }
        reads.push(calls)
      }
      app.unmount()
    }
  } finally {
    Element.prototype.getBoundingClientRect = original
  }
  return { widths, complete, header, flow, sizes, reads, labels }
}

check().then((result) => {
  document.querySelector('output')!.textContent = JSON.stringify(result)
})

import { createApp, h, onMounted, shallowRef } from 'vue'
import '../../packages/theme/src/index.css'
import { DouSheet, type SheetExpose, type SheetWorkbook } from '@dou-ui/sheet'
import { DouGantt } from '@dou-ui/gantt'
import { DouScheduler } from '@dou-ui/gantt/scheduler'
import { DouDashboard } from '@dou-ui/dashboard'
import { tableWidget } from '@dou-ui/dashboard/widgets'
import '../../packages/sheet/src/style.css'
import '../../packages/gantt/src/style.css'
import '../../packages/dashboard/src/style.css'

const query = new URLSearchParams(location.search)
const style = document.documentElement.style
style.setProperty('--dou-font-size-sm', query.get('size') || '13px')
if (query.has('family')) style.setProperty('--dou-font-family', query.get('family'))
const full = { height: '100%' }
const cached = query.has('cached')
const details = query.has('details')
if (cached) {
  // Only A changes. None of the glyphs in the font observer's sample do.
  const face = new FontFace(
    'Cached',
    'local("Courier New"), local("Menlo"), local("DejaVu Sans Mono")',
    { unicodeRange: 'U+0041' },
  )
  document.fonts.add(await face.load())
}
const book = shallowRef<SheetWorkbook>({
  version: 1,
  styles: { strong: { bold: true, italic: true }, wrap: { wrap: true } },
  sheets: [
    {
      name: '数据',
      colSizes: cached ? { 0: 95 } : { 5: 24 },
      conditionalFormats: details
        ? [{ range: 'A1:B1', when: { op: 'gt', value: 0 }, style: { bold: true } }]
        : [],
      cells: cached
        ? [[{ value: 1, format: '0"AAAAAA"' }]]
        : details
          ? [
              [
                12345678901,
                { value: 12345678901, format: '0' },
                { value: '12345678901234567890', style: 'strong' },
                { value: 'Automatic wrapping in a narrow cell', style: 'wrap' },
              ],
              [{ value: 'Visible', style: 'wrap' }],
            ]
          : [
              [12345678901, -12345678901, 1.234567891, -1.23456e-12, 1.23456e23, -12345678901],
              [
                { value: 12345678901, style: 'strong' },
                '=A1',
                -0.12345678,
                1.23e-10,
                42,
                { value: 1200, format: '#,##0' },
              ],
            ],
    },
  ],
})
createApp({
  setup() {
    const sheet = shallowRef<SheetExpose>()
    const read = () => {
      const svg = sheet.value!.exportSVG({ range: 'A1', headers: false })
      return (
        new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('text')?.textContent ??
        ''
      )
    }
    onMounted(() => {
      if (!details) return
      window.addEventListener('select-other', () => sheet.value!.select('A2'))
      const output = document.getElementById('sheet')!.dataset
      output.first = read()
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          output.later = read()
        }),
      )
    })
    return () =>
      h(DouSheet, {
        ref: sheet,
        style: { height: details ? '270px' : '138px' },
        colWidth: 100,
        rowHeight: 32,
        modelValue: book.value,
        'onUpdate:modelValue': (value: SheetWorkbook) => (book.value = value),
      })
  },
}).mount('#sheet')
const plan = {
  style: full,
  table: false,
  today: false,
  scale: 'day' as const,
  range: ['2026-08-01', '2026-08-31'] as [string, string],
  modelValue: {
    version: 1 as const,
    links: [],
    tasks: [
      {
        id: '1',
        resource: 'r',
        title: cached
          ? 'A'.repeat(10)
          : query.has('latin')
            ? 'i'.repeat(20)
            : '生产环境上线验收测试',
        start: cached ? '2026-08-02 00:00' : '2026-08-02',
        end: cached ? '2026-08-05 08:24' : '2026-08-05',
      },
      { id: '2', resource: 's', title: '构建', start: '2026-08-02', end: '2026-08-03' },
      { id: '3', resource: 's', title: '发布', start: '2026-08-04', type: 'milestone' as const },
    ],
  },
}
createApp({ render: () => h(DouGantt, plan) }).mount('#gantt')
createApp({
  render: () =>
    h(DouScheduler, {
      ...plan,
      resources: [
        { id: 'r', title: '测试' },
        { id: 's', title: '交付' },
      ],
    }),
}).mount('#scheduler')
const rows = [{ A: cached ? 'A'.repeat(10) : 'W'.repeat(11), B: 'I'.repeat(11) }]
if (query.has('sample')) {
  for (let i = 1; i < 21; i++)
    rows.push({ A: i === 19 ? 'W'.repeat(50) : '', B: i === 20 ? 'W'.repeat(50) : '' })
}
createApp({
  render: () =>
    h(DouDashboard, {
      widgets: [tableWidget()],
      modelValue: {
        version: 1 as const,
        widgets: [
          {
            id: 'data',
            type: 'table',
            props: { source: 'rows' },
            place: { lg: { x: 0, y: 0, w: 12, h: 3 } },
          },
        ],
      },
      sources: {
        rows: () =>
          query.has('async')
            ? new Promise((resolve) =>
                window.addEventListener('rows', () => resolve(rows), { once: true }),
              )
            : rows,
      },
    }),
}).mount('#table')

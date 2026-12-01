import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import type { Component } from 'vue'
import { DouTable, useTouchScroll } from '../../../index'
import type { TableColumn, TableExpose } from '../../../index'

interface Row {
  id: number
  name: string
  region: string
  replicas: number
}

const data: Row[] = [
  { id: 1, name: 'edge-fn-sh', region: '上海', replicas: 3 },
  { id: 2, name: 'api-sg', region: '新加坡', replicas: 12 },
  { id: 3, name: 'cron-fra', region: '法兰克福', replicas: 1 },
]

const columns: TableColumn<Row>[] = [
  { key: 'name', title: '名称', sortable: true },
  { key: 'region', title: '区域' },
  { key: 'replicas', title: '副本', align: 'end', sortable: true },
]

// A generic component infers its row type from the props it is given;
// these tests check the rendering, so mount it untyped.
const Table = DouTable as Component

const cells = (wrapper: ReturnType<typeof mount>, column: number) =>
  wrapper.findAll('tbody tr').map((tr) => tr.findAll('td')[column]!.text())

function makeTouch(type: string, y?: number) {
  return Object.assign(new Event(type, { bubbles: true }), {
    touches: y === undefined ? [] : [{ identifier: 1, clientX: 100, clientY: y }],
  })
}

describe('DouTable', () => {
  it('renders headers and rows', () => {
    const wrapper = mount(Table, { props: { data, columns } })
    expect(wrapper.findAll('th').map((th) => th.text())).toEqual(['名称', '区域', '副本'])
    expect(wrapper.findAll('th').every((th) => th.attributes('scope') === 'col')).toBe(true)
    expect(cells(wrapper, 0)).toEqual(['edge-fn-sh', 'api-sg', 'cron-fra'])
    expect(wrapper.findAll('tbody tr')[0]!.findAll('td')[2]!.classes()).toContain('is-end')
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['dou-table', 'dou-table--md']))
  })

  it('sorts by a sortable column: ascending, descending, then off', async () => {
    const wrapper = mount(Table, {
      props: {
        data,
        columns,
        'onUpdate:sort': (sort: unknown) => wrapper.setProps({ sort: sort as never }),
      },
    })
    const header = () => wrapper.findAll('th')[2]!
    expect(header().attributes('aria-sort')).toBe('none')
    expect(wrapper.findAll('th')[1]!.attributes('aria-sort')).toBeUndefined()

    await header().get('button').trigger('click')
    expect(header().attributes('aria-sort')).toBe('ascending')
    expect(cells(wrapper, 2)).toEqual(['1', '3', '12'])

    await header().get('button').trigger('click')
    expect(header().attributes('aria-sort')).toBe('descending')
    expect(cells(wrapper, 2)).toEqual(['12', '3', '1'])

    await header().get('button').trigger('click')
    expect(header().attributes('aria-sort')).toBe('none')
    expect(cells(wrapper, 2)).toEqual(['3', '12', '1'])
  })

  it('compares text in the locale, with numbers inside text in order', () => {
    const rows = [
      { id: 1, name: 'node-10', region: '', replicas: 0 },
      { id: 2, name: 'node-2', region: '', replicas: 0 },
    ]
    const wrapper = mount(Table, {
      props: { data: rows, columns, sort: { key: 'name', order: 'asc' } },
    })
    expect(cells(wrapper, 0)).toEqual(['node-2', 'node-10'])
  })

  it('leaves the order alone with manualSort', () => {
    const wrapper = mount(Table, {
      props: { data, columns, manualSort: true, sort: { key: 'replicas', order: 'asc' } },
    })
    expect(cells(wrapper, 2)).toEqual(['3', '12', '1'])
  })

  it('selects rows and all rows', async () => {
    const wrapper = mount(Table, {
      props: {
        data,
        columns,
        selectable: (row: Row) => row.id !== 3,
        selected: [] as number[],
        'onUpdate:selected': (keys: unknown) => wrapper.setProps({ selected: keys as number[] }),
      },
    })
    const boxes = () => wrapper.findAll('input[type="checkbox"]')
    expect(boxes()[0]!.attributes('aria-label')).toBe('选择全部')
    expect(boxes()[1]!.attributes('aria-label')).toBe('选择此行')
    expect(boxes()[3]!.attributes('disabled')).toBeDefined()

    await boxes()[1]!.setValue(true)
    expect(wrapper.props('selected')).toEqual([1])
    expect((boxes()[0]!.element as HTMLInputElement).indeterminate).toBe(true)
    expect(wrapper.findAll('tbody tr')[0]!.classes()).toContain('is-selected')

    await boxes()[0]!.setValue(true)
    expect(wrapper.props('selected')).toEqual([1, 2])
    await boxes()[0]!.setValue(false)
    expect(wrapper.props('selected')).toEqual([])
  })

  it('renders cell slots, a value getter and a row click', async () => {
    const wrapper = mount(Table, {
      props: {
        data,
        columns: [
          { key: 'name', title: '名称' },
          { key: 'label', title: '标签', value: (row: Row) => `${row.name}@${row.region}` },
        ],
      },
      slots: { 'cell-name': ({ value }: { value: unknown }) => `[${String(value)}]` },
    })
    expect(cells(wrapper, 0)[0]).toBe('[edge-fn-sh]')
    expect(cells(wrapper, 1)[0]).toBe('edge-fn-sh@上海')
    await wrapper.findAll('tbody tr')[1]!.trigger('click')
    expect(wrapper.emitted('rowClick')![0]![1]).toBe(1)
  })

  it('shows the empty state and the loading state', async () => {
    const wrapper = mount(Table, { props: { data: [], columns, emptyText: '没有实例' } })
    expect(wrapper.get('td.dou-table__empty').attributes('colspan')).toBe('3')
    expect(wrapper.get('.dou-empty__title').text()).toBe('没有实例')
    await wrapper.setProps({ loading: true })
    expect(wrapper.get('table').attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.dou-table__loading').exists()).toBe(true)
    expect(wrapper.find('.dou-empty').exists()).toBe(false)
  })

  it('pins the header under a max height', () => {
    const wrapper = mount(Table, { props: { data, columns, maxHeight: 200 } })
    expect(wrapper.classes()).toContain('is-scroll')
    expect(wrapper.get('.dou-table__wrapper').attributes('style')).toContain('max-height: 200px')
  })

  describe('explicit navigation with deferred iOS touch shift', () => {
    const originalUA = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent')
    const originalScrollEnd = Object.getOwnPropertyDescriptor(
      document.documentElement,
      'onscrollend',
    )

    afterEach(() => {
      if (originalUA) Object.defineProperty(Navigator.prototype, 'userAgent', originalUA)
      if (originalScrollEnd) {
        Object.defineProperty(document.documentElement, 'onscrollend', originalScrollEnd)
      } else {
        delete (document.documentElement as unknown as Record<string, unknown>).onscrollend
      }
      document.body.innerHTML = ''
    })

    it('absorbs pending negative margin-top before scrollToRow and scrollTo(0)', async () => {
      Object.defineProperty(Navigator.prototype, 'userAgent', {
        configurable: true,
        get: () =>
          'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1',
      })
      Object.defineProperty(document.documentElement, 'onscrollend', {
        configurable: true,
        writable: true,
        value: null,
      })

      const many: Row[] = Array.from({ length: 120 }, (_, i) => ({
        id: i + 1,
        name: `svc-${i + 1}`,
        region: '上海',
        replicas: i,
      }))
      let touch!: ReturnType<typeof useTouchScroll>
      let tableRef: TableExpose | null = null
      const Host = defineComponent({
        setup() {
          touch = useTouchScroll()
          return () =>
            h(Table, {
              ref: (inst: unknown) => {
                tableRef = inst as TableExpose | null
              },
              data: many,
              columns,
              rowKey: 'id',
              maxHeight: 240,
              virtual: true,
              rowHeight: 40,
            })
        },
      })
      const wrapper = mount(Host, { attachTo: document.body })
      const scroller = wrapper.get('.dou-table__wrapper').element as HTMLElement
      const table = wrapper.get('table').element as HTMLElement

      let top = 400
      const scrollHeight = 4800
      const clientHeight = 240
      Object.defineProperty(scroller, 'scrollHeight', {
        configurable: true,
        get: () => {
          const mt = Number.parseFloat(table.style.marginTop || '0') || 0
          return Math.max(clientHeight, scrollHeight + Math.min(0, mt))
        },
      })
      Object.defineProperty(scroller, 'clientHeight', {
        configurable: true,
        get: () => clientHeight,
      })
      Object.defineProperty(scroller, 'scrollTop', {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.max(0, value)
        },
      })
      scroller.scrollBy = ((options: ScrollToOptions) => {
        top = Math.max(0, top + (options.top ?? 0))
      }) as typeof scroller.scrollBy
      scroller.scrollTo = ((options: ScrollToOptions) => {
        top = Math.max(0, options.top ?? 0)
      }) as typeof scroller.scrollTo

      // Enter iOS momentum and defer a positive shift onto <table> margin-top
      scroller.dispatchEvent(makeTouch('touchstart', 400))
      scroller.dispatchEvent(makeTouch('touchmove', 450))
      top = 360
      scroller.dispatchEvent(new Event('scroll'))
      scroller.dispatchEvent(makeTouch('touchend'))
      touch.shiftScroll(scroller, 200)
      expect(touch.pendingShift(scroller)).toBe(200)
      expect(table.style.marginTop).toBe('-200px')

      // 1. scrollToRow absorbs shift before jumping to row 50 (offset 49 * 40 = 1960)
      tableRef!.scrollToRow(50)
      await nextTick()
      await nextTick()
      expect(touch.pendingShift(scroller)).toBe(0)
      expect(table.style.marginTop).toBe('')
      expect(top).toBe(1960)
      expect(wrapper.find('tr[data-row-key="50"]').exists()).toBe(true)

      // 2. scrollTo(0) absorbs shift before scrolling to 0 so a following scroll at 0 never jumps to +pending
      scroller.dispatchEvent(makeTouch('touchstart', 400))
      scroller.dispatchEvent(makeTouch('touchmove', 450))
      top = 1900
      scroller.dispatchEvent(new Event('scroll'))
      scroller.dispatchEvent(makeTouch('touchend'))
      touch.shiftScroll(scroller, 300)
      expect(touch.pendingShift(scroller)).toBe(300)
      expect(table.style.marginTop).toBe('-300px')

      tableRef!.scrollTo(0)
      expect(touch.pendingShift(scroller)).toBe(0)
      expect(table.style.marginTop).toBe('')
      expect(top).toBe(0)
      scroller.dispatchEvent(new Event('scroll'))
      expect(top).toBe(0)

      wrapper.unmount()
    })
  })
})

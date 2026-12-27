import { describe, expect, it } from 'vitest'
import { arrange, indexTree, type MindMapNode } from '../layout'

function tree() {
  let deep: MindMapNode = { id: 'end', label: '末端' }
  for (let i = 0; i < 48; i++)
    deep = { id: `level-${i}`, label: '长标题'.repeat(i + 1), children: [deep] }
  const wide = Array.from({ length: 32 }, (_, i) => ({ id: `leaf-${i}`, label: '子主题' }))
  return {
    id: 'root',
    label: '知识库',
    children: [
      deep,
      { id: 'wide', label: '多分支', children: wide },
      { id: 'last', label: '最后' },
    ],
  }
}

describe('mind map layout', () => {
  it('indexes a collapsed chain and places all 10,000 levels without recursion', () => {
    let data: MindMapNode = { id: 'end', label: '末端' }
    for (let i = 9998; i >= 0; i--) data = { id: String(i), label: '主题', children: [data] }
    const topics = indexTree(data, 'both')
    expect(topics[0]!.weight).toBe(1)
    expect(topics.at(-1)!.depth).toBe(9999)
    const size = { width: 100, height: 36 }
    const collapsed = arrange(topics.slice(0, 1), new Map([[data.id, size]]))
    expect(collapsed.boxes.size).toBe(1)
    expect(collapsed.links).toHaveLength(0)
    const expanded = arrange(topics, new Map(topics.map((t) => [t.node.id, size])))
    expect(expanded.links).toHaveLength(9999)
    expect(expanded.boxes.get('end')!.x + size.width).toBe(expanded.width)
  })
  it.each(['both', 'right'] as const)(
    'keeps varied multiline boxes apart and within bounds (%s)',
    (layout) => {
      const data = tree()
      const before = JSON.stringify(data)
      const topics = indexTree(data, layout)
      const sizes = new Map(
        topics.map(({ node }, i) => [
          node.id,
          { width: 45 + (i % 6) * 32, height: 30 + (i % 7) * 24 },
        ]),
      )
      const { boxes, links, left, top, width, height } = arrange(topics, sizes)
      expect(JSON.stringify(data)).toBe(before)
      expect(boxes.size).toBe(topics.length)
      expect(links).toHaveLength(topics.length - 1)
      expect(links.every((link) => !link.d.includes('NaN'))).toBe(true)
      const all = [...boxes.values()]
      for (const [i, a] of all.entries()) {
        expect(a.x).toBeGreaterThanOrEqual(left)
        expect(a.y).toBeGreaterThanOrEqual(top)
        expect(a.x + a.width).toBeLessThanOrEqual(left + width)
        expect(a.y + a.height).toBeLessThanOrEqual(top + height)
        expect(
          all
            .slice(i + 1)
            .some(
              (b) =>
                a.x < b.x + b.width &&
                b.x < a.x + a.width &&
                a.y < b.y + b.height &&
                b.y < a.y + a.height,
            ),
        ).toBe(false)
      }
      expect(boxes.get('last')!.x < 0).toBe(layout === 'both')
      for (let i = 1; i < 32; i++)
        expect(boxes.get(`leaf-${i}`)!.y).toBeGreaterThan(boxes.get(`leaf-${i - 1}`)!.y)
    },
  )
  it('keeps whole subtrees on one side and balances by leaf counts', () => {
    const topics = indexTree(tree(), 'both')
    expect(topics[0]!.children.map((t) => t.side)).toEqual([1, -1, -1])
    expect(topics.filter((t) => t.depth > 1).every((t) => t.side === t.parent!.side)).toBe(true)
  })
  it('rejects duplicate ids before measuring', () => {
    expect(() =>
      indexTree({ id: 'a', label: '根', children: [{ id: 'a', label: '子' }] }, 'both'),
    ).toThrow('Duplicate topic id: a')
  })
})

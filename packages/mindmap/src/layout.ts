export interface MindMapNode {
  id: string
  label: string
  children?: readonly MindMapNode[]
}

export type MindMapLayout = 'both' | 'right'

export interface Topic {
  node: MindMapNode
  parent?: Topic
  branch: number
  depth: number
  side: number
  children: Topic[]
  weight: number
  position: number
}

// Split a contiguous range so that each side reads top to bottom. Use the
// entire tree, including hidden topics, to keep branches on their side.
export function indexTree(root: MindMapNode, layout: MindMapLayout) {
  const topics: Topic[] = []
  const ids = new Set<string>()
  const stack: { node: MindMapNode; parent?: Topic; position: number }[] = [
    { node: root, position: 1 },
  ]
  while (stack.length) {
    const { node, parent, position } = stack.pop()!
    if (ids.has(node.id)) throw new Error(`[@dou-ui/mindmap] Duplicate topic id: ${node.id}`)
    ids.add(node.id)
    const branch = parent?.parent ? parent.branch : position - 1
    const item: Topic = {
      node,
      parent,
      branch,
      position,
      depth: parent ? parent.depth + 1 : 0,
      side: 1,
      children: [],
      weight: 0,
    }
    topics.push(item)
    parent?.children.push(item)
    const children = node.children ?? []
    for (let i = children.length - 1; i >= 0; i--)
      stack.push({ node: children[i]!, parent: item, position: i + 1 })
  }
  // Reverse preorder visits every child before its parent, even on deep chains.
  for (let i = topics.length - 1; i >= 0; i--) {
    const item = topics[i]!
    if (!item.children.length) item.weight = 1
    if (item.parent) item.parent.weight += item.weight
  }
  const tree = topics[0]!
  if (layout === 'both') {
    let split = 0,
      count = 0
    for (const child of tree.children) {
      if (
        count &&
        Math.abs(count + child.weight - tree.weight / 2) >= Math.abs(count - tree.weight / 2)
      )
        break
      count += child.weight
      split++
    }
    for (const t of topics) if (t.parent && t.branch >= split) t.side = -1
  }
  return topics
}

interface Size {
  width: number
  height: number
}
export interface Box extends Size {
  x: number
  y: number
}
export function arrange(topics: Topic[], sizes: Map<string, Size>) {
  const boxes = new Map<string, Box>()
  const links: { branch: number; depth: number; d: string }[] = []
  const heights = new Map<Topic, number>()
  const root = topics[0]!
  let left = 0,
    right = 0,
    top = 0,
    bottom = 0
  function span(items: Topic[], spacing: number) {
    return (
      items.reduce((sum, child) => sum + heights.get(child)!, 0) +
      Math.max(0, items.length - 1) * spacing
    )
  }
  function gap(item: Topic) {
    return item.depth === 0 ? 36 : item.depth === 1 ? 18 : 10
  }
  function children(item: Topic) {
    return item.children.filter((c) => sizes.has(c.node.id))
  }
  for (let i = topics.length - 1; i >= 0; i--) {
    const item = topics[i]!
    const size = sizes.get(item.node.id)
    if (size) heights.set(item, Math.max(size.height, span(children(item), gap(item))))
  }
  const stack = [{ item: root, start: 0, center: 0 }]
  while (stack.length) {
    const { item, start, center } = stack.pop()!
    const { width, height } = sizes.get(item.node.id)!
    const x = item.side > 0 ? start : start - width
    const y = center - height / 2
    boxes.set(item.node.id, { x, y, width, height })
    left = Math.min(left, x)
    right = Math.max(right, x + width)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y + height)
    for (const side of item === root ? [1, -1] : [item.side]) {
      const group = children(item).filter((c) => c.side === side)
      let cursor = center - span(group, gap(item)) / 2
      const from = side === 1 ? x + width : x
      const distance =
        side *
        (item.depth === 0 ? 102 + Math.min(72, 9 * group.length) : item.depth === 1 ? 66 : 48)
      const to = from + distance
      for (const [index, child] of group.entries()) {
        const h = heights.get(child)!
        const mid = cursor + h / 2
        const spread =
          (index - (group.length - 1) / 2) * Math.min(8, (height * 0.56) / group.length)
        const y1 = item.depth < 2 ? center + spread : y + height - 1
        const y2 = child.depth < 2 ? mid : mid + sizes.get(child.node.id)!.height / 2 - 1
        const d = `M${from} ${y1} C${from + distance * 0.48} ${y1} ${to - distance * 0.55} ${y2} ${to} ${y2}`
        links.push({ d, branch: child.branch, depth: child.depth })
        stack.push({ item: child, start: to, center: mid })
        cursor += h + gap(item)
      }
    }
  }
  return { boxes, links, left, top, width: right - left, height: bottom - top }
}

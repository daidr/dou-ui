<script setup lang="ts">
import type { ContextMenuItem } from 'dou-ui'
import {
  DouFindReplace,
  DouToggle,
  DouTooltip,
  canvasWheelFactor,
  createCanvasPinch,
  fitPixelRatio,
  getTabbable,
  holdPointer,
  layoutGraph,
  matchesHotkey,
  svgToPNG,
  useLocale,
  useReducedMotion,
  type Tone,
} from 'dou-ui'
import { LetterCaseIcon } from '@dou-ui/icons'
import {
  computed,
  customRef,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowReactive,
  shallowRef,
  toRaw,
  useTemplateRef,
  watch,
} from 'vue'
import type { CSSProperties } from 'vue'
import NodeView from './components/node-view.vue'
import FlowMenu from './components/flow-menu.vue'
import FlowComments, { type FlowCommentMarker } from './components/flow-comments.vue'
import { useFlowComments } from './comments'
import FlowQuickAdd from './components/flow-quick-add.vue'
import FlowToolbar from './components/flow-toolbar.vue'
import { defaultNode } from './components/default-node'
import {
  flowEditorKey,
  type FlowEditorContext,
  type FlowCommentAnchor,
  type FlowEditorEmits,
  type FlowEditorExpose,
  type FlowEditorProps,
  type FlowEditorSlots,
  type FlowInsertOptions,
  type FlowNodePreview,
  type FlowSearchQuery,
  type NodeMetrics,
  type PortAnchor,
  type PortState,
} from './context'
import { bezierEdge, type EdgeAnchor, type EdgeRoute, type EdgeTypeSpec } from './core/edge-types'
import {
  boundsOf,
  clampPan,
  intersects,
  intersectsTurned,
  rectFrom,
  resultRoom,
  snapBox,
  turn,
  type Guide,
  type SnapLink,
} from './core/geometry'
import {
  canJoin,
  displacedEdges,
  joinRefusal,
  primaryType,
  typesMatch,
  type FlowConnection,
  type JoinRefusal,
  type PortTypeSpec,
} from './core/connect'
import { FlowHistory } from './core/history'
import { flowOrder } from './core/order'
import {
  resolveFlowExtensions,
  type FlowHistoryHandler,
  type FlowPressHandler,
} from './core/extension'
import { flowKit } from './kit'
import type { FlowMenuTarget, FlowToolbarItem } from './core/menu'
import { readClipboard, writeClipboard } from './core/clipboard'
import {
  createId,
  emptyDocument,
  emptySelection,
  type FlowDocument,
  type FlowEdge,
  type FlowEndpoint,
  type FlowNode,
  type FlowPortSpec,
  type FlowSelection,
  type FlowViewport,
  type Point,
  type PortSide,
  type Rect,
} from './core/model'
import { readDocument } from './document'
import { containerAt, FlowTree } from './core/groups'
import {
  labelOf,
  nodeBounds,
  portSide,
  portsOf,
  resizeOf,
  warnUnknownNodeType,
  type NodeTypeSpec,
} from './core/node-types'
import { FlowTransaction, type FlowTransactionMeta } from './core/transaction'
import { format, useFlowMessages } from './locale'
import { drawTools, type DrawTools, type FlowDrawContext } from './export/context'
import {
  drawFlow,
  pathPoints,
  readImage,
  type DrawEdge,
  type DrawNode,
  type FlowExportOptions,
  type FlowImageOptions,
} from './export/draw'

defineOptions({ name: 'DouFlowEditor' })

const props = withDefaults(defineProps<FlowEditorProps>(), {
  grid: 8,
  guides: true,
  minZoom: 0.1,
  maxZoom: 4,
  fitView: false,
  direction: 'horizontal',
  fitMinZoom: 0.5,
  readonly: false,
  searchable: true,
  panOnScroll: true,
  edgeType: undefined,
  simpleZoom: 0.4,
  bordered: true,
  comments: undefined,
  author: undefined,
  activeComment: undefined,
  commentable: true,
})
const model = defineModel<FlowDocument>({ default: emptyDocument })
/** The `v-model`, with a wrongly shaped one read as well as it can be. */
const doc = computed({
  get: () => readDocument(model.value),
  set: (value: FlowDocument) => (model.value = value),
})
const selection = defineModel<FlowSelection>('selection', { default: emptySelection })
const viewport = defineModel<FlowViewport>('viewport', {
  default: () => ({ x: 0, y: 0, zoom: 1 }),
})
const emit = defineEmits<FlowEditorEmits>()
defineSlots<FlowEditorSlots>()

const messages = useFlowMessages(() => props.messages)
const { t: common } = useLocale()
const reducedMotion = useReducedMotion()
const root = useTemplateRef<HTMLElement>('root')

/** Movement in screen px before a press becomes a drag. */
const THRESHOLD = { mouse: 3, touch: 6 }
const LONG_PRESS = 500
/** How long a finger rests on a palette item before it picks the node up, in ms. */
const PICK_UP = 300
/** How close to the edge a drag starts scrolling the canvas, in px. */
const EDGE = 24
/** Auto-scroll speed in px per frame, at `d` px from the edge. */
const edgeSpeed = (d: number) => (d < EDGE ? Math.min(1, (EDGE - d) / EDGE) * 12 : 0)

/** The axis that levels two ports on this side. */
const level = (side: string) => (side === 'left' || side === 'right' ? 'y' : 'x')

const same = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i])

// Node types --------------------------------------------------------------------

/*
 * A bound v-model only catches up when the parent renders, so changes made
 * in the same tick (a drag frame, then a change from another person, or
 * reading comment anchors right inside `@comment-action`) build on the latest
 * commit instead.
 */
let latest: FlowDocument | null = null
const docOf = (): FlowDocument => latest ?? toRaw(doc.value)
/** The document as extensions and comments see it: the latest commit, even before `v-model` catches up. */
const currentDoc = customRef<FlowDocument>(() => ({
  get: () => {
    const value = doc.value
    return latest ?? value
  },
  set: (value) => (doc.value = value),
}))

// Comments: their keys and menu items come as one more extension, while there are comments.
const {
  comments,
  extension: commentsExtension,
  anchors: getCommentAnchors,
  anchorOf: commentAnchorOf,
} = useFlowComments({
  props,
  emit,
  doc: currentDoc,
  selection,
  messages,
  transact,
  carry: (on, patch) => !customHistory && history.carry(on, patch),
  shownOn: (on) => commentSpots.value.find((spot) => spot.key === spotKey(on))?.threads,
})

const resolved = computed(() => {
  const own = props.extensions ?? flowKit()
  return resolveFlowExtensions(comments.enabled.value ? [...own, commentsExtension] : own)
})

// Types given as props add to the extensions' and win over them.
const types = computed(() => {
  const map = new Map(resolved.value.nodeTypes)
  for (const spec of props.nodeTypes ?? []) map.set(spec.type, spec as NodeTypeSpec)
  return map
})
const portTypes = computed(() => ({ ...resolved.value.portTypes, ...props.portTypes }))
const edgeTypes = computed(() => {
  const map = new Map(resolved.value.edgeTypes)
  for (const spec of props.edgeTypes ?? []) map.set(spec.type, spec as EdgeTypeSpec)
  return map
})
/** The type of edges without one: the prop, else the extensions', else bezier. */
const defaultEdgeType = computed(() => props.edgeType ?? resolved.value.edgeType ?? 'bezier')
const edgeTypeOf = (type?: string) =>
  edgeTypes.value.get(type ?? defaultEdgeType.value) ??
  edgeTypes.value.get(defaultEdgeType.value) ??
  bezierEdge
// A node of a type no one registered is drawn as a default card: say so while developing.
if (process.env.NODE_ENV !== 'production')
  watch(
    () => [doc.value.nodes, types.value] as const,
    ([nodes, map]) => {
      for (const node of nodes) if (node.type && !map.has(node.type)) warnUnknownNodeType(node.type)
    },
    { immediate: true },
  )
const specOf = (node: FlowNode) =>
  types.value.get(node.type ?? 'default') ??
  types.value.get('default') ??
  (defaultNode as NodeTypeSpec)

/** Each node's ports by id, worked out once per change rather than per edge. */
const portsByNode = computed(() => {
  const map = new Map<string, Map<string, FlowPortSpec>>()
  for (const node of nodeById.value.values())
    map.set(node.id, new Map(portsOf(specOf(node), node).map((port) => [port.id, port])))
  return map
})

function portSpec(end: FlowEndpoint) {
  if (end.port == null) return undefined
  return portsByNode.value.get(end.node)?.get(end.port)
}

const portTypeOf = (port: FlowPortSpec): PortTypeSpec | undefined => {
  const type = primaryType(port)
  return type ? portTypes.value[type] : undefined
}

const tones = new Set<string>([
  'neutral',
  'primary',
  'success',
  'warning',
  'danger',
] satisfies Tone[])
/** A port type's color as CSS: theme tones by name, anything else as is. */
const colorOf = (spec: PortTypeSpec | undefined) =>
  spec?.color ? (tones.has(spec.color) ? `var(--dou-color-${spec.color})` : spec.color) : undefined

// Document and history ------------------------------------------------------------

const history = new FlowHistory()
/** An extension's history, used instead of the editor's own. */
let customHistory: FlowHistoryHandler | null = null
const canUndo = ref(false)
const canRedo = ref(false)
const syncHistory = () => {
  canUndo.value = customHistory ? customHistory.canUndo() : history.canUndo
  canRedo.value = customHistory ? customHistory.canRedo() : history.canRedo
}

function setSelection(next: FlowSelection) {
  const current = selection.value
  if (same(current.nodes, next.nodes) && same(current.edges, next.edges)) return
  selection.value = next
}

/** Drops selected ids that are no longer in the document. */
function pruneSelection(next: FlowDocument, sel = selection.value): FlowSelection {
  const nodes = new Set(next.nodes.map((n) => n.id))
  const edges = new Set(next.edges.map((e) => e.id))
  return {
    nodes: sel.nodes.filter((id) => nodes.has(id)),
    edges: sel.edges.filter((id) => edges.has(id)),
  }
}

/** Runs the extensions' `transaction` hooks; `false` when one cancelled the change. */
function check(tr: FlowTransaction) {
  for (const hook of resolved.value.transactions) {
    hook(tr, context)
    if (tr.cancelled) {
      emit('transactionCancel', tr)
      refuse(tr.cancelReason ?? messages.value.changeCancelled)
      return false
    }
  }
  return true
}

function commit(tr: FlowTransaction) {
  if (!check(tr)) return false
  if (!latest) void nextTick(() => (latest = null))
  latest = tr.doc
  doc.value = tr.doc
  const removes = tr.steps.some((s) => s.type === 'removeNode' || s.type === 'removeEdge')
  if (removes) setSelection(pruneSelection(tr.doc))
  emit('transaction', tr)
  return true
}

function transact(fn: (tr: FlowTransaction) => void, meta?: FlowTransactionMeta) {
  const tr = new FlowTransaction(docOf())
  if (meta) tr.setMeta(meta)
  fn(tr)
  if (!tr.changed) return tr
  const before = selection.value
  if (!commit(tr)) return tr
  if (!customHistory) history.record(tr, before, selection.value)
  syncHistory()
  return tr
}

function undo() {
  if (customHistory) return travel(customHistory.undo, messages.value.undone)
  const result = history.undo(docOf())
  if (!result) return false
  result.tr.setMeta({ origin: 'undo', history: false })
  commit(result.tr)
  setSelection(pruneSelection(result.tr.doc, result.selection))
  syncHistory()
  announce(messages.value.undone)
  return true
}

/** Undo or redo through an extension's history. */
function travel(fn: () => boolean, done: string) {
  if (!fn()) return false
  syncHistory()
  announce(done)
  return true
}

function redo() {
  if (customHistory) return travel(customHistory.redo, messages.value.redone)
  const result = history.redo(docOf())
  if (!result) return false
  result.tr.setMeta({ origin: 'redo', history: false })
  commit(result.tr)
  setSelection(pruneSelection(result.tr.doc, result.selection))
  syncHistory()
  announce(messages.value.redone)
  return true
}

// Measuring ----------------------------------------------------------------------

const metrics = shallowReactive(new Map<string, NodeMetrics>())
/** Where nodes are drawn while tidying animates them; their real place is already in `doc`. */
const tween = shallowRef<Map<string, Point> | null>(null)
/** Nodes shown changed while a handle is dragged, see `previewNode`; the document changes when it is let go. */
const previews = shallowRef<ReadonlyMap<string, FlowNodePreview>>(new Map())
const shownNodes = computed(() => {
  const moving = tween.value
  const changed = previews.value
  if (!moving && !changed.size) return doc.value.nodes
  return doc.value.nodes.map((node) => {
    const at = moving?.get(node.id)
    const patch = changed.get(node.id)
    if (!at && !patch) return node
    return { ...node, ...(at && { x: at.x, y: at.y }), ...patch }
  })
})

function previewNode(id: string, patch: FlowNodePreview | null) {
  const next = new Map(previews.value)
  if (patch) next.set(id, patch)
  else if (!next.delete(id)) return
  previews.value = next
}
const nodeById = computed(() => new Map(shownNodes.value.map((node) => [node.id, node])))

// Containers ----------------------------------------------------------------------

const tree = computed(() => new FlowTree(doc.value.nodes))
const isContainer = (node: FlowNode) => !!specOf(node).container
/** How far a node is drawn turned, as its type says, in degrees. */
function nodeRotation(id: string) {
  const node = nodeById.value.get(id)
  return (node && specOf(node).rotation?.(node)) || 0
}

/** For each node inside a collapsed container: the outermost collapsed one, where its edges end. */
const hiddenIn = computed(() => {
  const map = new Map<string, string>()
  for (const node of doc.value.nodes) {
    if (!node.data?.collapsed || !isContainer(node)) continue
    for (const id of tree.value.descendants(node.id)) {
      let outer: string | undefined
      for (const a of tree.value.ancestors(id))
        if (nodeById.value.get(a)?.data?.collapsed) outer = a
      if (outer) map.set(id, outer)
    }
  }
  return map
})

// Nodes folded away can't stay selected.
watch(hiddenIn, (hidden) => {
  const { nodes, edges } = selection.value
  if (nodes.some((id) => hidden.has(id)))
    setSelection({ nodes: nodes.filter((id) => !hidden.has(id)), edges })
})

/** Containers with a size, innermost last; `skip` leaves some out, e.g. those being dragged. */
function containerRects(skip?: Set<string>) {
  return doc.value.nodes.flatMap((node) =>
    isContainer(node) && !hiddenIn.value.has(node.id) && !skip?.has(node.id) && metrics.has(node.id)
      ? [{ id: node.id, rect: rectOf(node) }]
      : [],
  )
}

/** Two measurements of a node that place it and its ports the same. */
function sameMetrics(a: NodeMetrics | undefined, b: NodeMetrics) {
  if (!a || a.width !== b.width || a.height !== b.height || a.ports.size !== b.ports.size)
    return false
  for (const [id, p] of b.ports) {
    const q = a.ports.get(id)
    if (!q || q.x !== p.x || q.y !== p.y || q.side !== p.side) return false
  }
  return true
}

function onMeasure(id: string, value: NodeMetrics) {
  // A node drawn again after scrolling back into view measures the same.
  if (!sameMetrics(metrics.get(id), value)) metrics.set(id, value)
  const wait = pending.get(id)
  if (!wait) return
  pending.delete(id)
  // Now that the node has a size: its centre, or the port taking the edge, goes on the point.
  const port = wait.port ? value.ports.get(wait.port) : undefined
  const vertical = props.direction === 'vertical'
  // `start`: the point is where the node begins along the flow, centred across it.
  const along = (v: number, size: number, flow: boolean) => (wait.start && flow ? v : v - size / 2)
  let x = snapTo(port ? wait.at.x - port.x : along(wait.at.x, value.width, !vertical))
  let y = snapTo(port ? wait.at.y - port.y : along(wait.at.y, value.height, vertical))
  if (wait.avoid) {
    // Step across the flow until the node covers no other.
    const others = doc.value.nodes.flatMap((n) => (n.id === id ? [] : (getNodeRect(n.id) ?? [])))
    const step = snapTo((vertical ? value.width : value.height) + 16)
    const free = (px: number, py: number) =>
      !others.some((r) =>
        intersects({ x: px - 8, y: py - 8, width: value.width + 16, height: value.height + 16 }, r),
      )
    for (let i = 0; i < 40 && !free(x, y); i++) {
      if (vertical) x += step
      else y += step
    }
  }
  const node = doc.value.nodes.find((n) => n.id === id)
  if (node && (node.x !== x || node.y !== y))
    transact((tr) => tr.moveNode(id, x, y), { group: wait.group })
  void nextTick(() => {
    // A node added near the edge is scrolled into view, and takes focus so keys act on it.
    reveal(id)
    if (wait.focus)
      root.value
        ?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)
        ?.focus({ preventScroll: true })
  })
}

/** Nodes just added, waiting for their size to be placed: the point and the port to put on it. */
const pending = new Map<
  string,
  { at: Point; port?: string; group: string; start?: boolean; avoid?: boolean; focus?: boolean }
>()
const snapTo = (v: number) => (props.grid ? Math.round(v / props.grid) * props.grid : Math.round(v))

// Forget nodes that are gone.
watch(nodeById, (nodes) => {
  for (const id of metrics.keys()) if (!nodes.has(id)) metrics.delete(id)
  // a preview of a node that is gone, e.g. removed by a peer, is dropped with it
  const kept = [...previews.value].filter(([id]) => nodes.has(id))
  if (kept.length < previews.value.size) previews.value = new Map(kept)
})

function rectOf(node: FlowNode): Rect {
  const m = metrics.get(node.id)
  return {
    x: node.x,
    y: node.y,
    width: m?.width ?? node.width ?? 0,
    height: m?.height ?? node.height ?? 0,
  }
}

function getNodeRect(id: string) {
  const node = nodeById.value.get(id)
  return node ? rectOf(node) : null
}

// Edges ----------------------------------------------------------------------------

function anchor(node: FlowNode, port: string | undefined, role: 'source' | 'target') {
  const m = metrics.get(node.id)
  if (!m) return null
  const at: PortAnchor | undefined = port ? m.ports.get(port) : undefined
  if (at) return { x: node.x + at.x, y: node.y + at.y, side: at.side }
  return role === 'source'
    ? { x: node.x + m.width, y: node.y + m.height / 2, side: 'right' as const }
    : { x: node.x, y: node.y + m.height / 2, side: 'left' as const }
}

function anchorOf(end: FlowEdge['source'], role: 'source' | 'target') {
  const node = nodeById.value.get(end.node)
  return node ? anchor(node, end.port, role) : null
}

/** Where an edge ends: on the collapsed container hiding its node, if any. */
function edgeEnd(end: FlowEdge['source']): FlowEdge['source'] {
  const outer = hiddenIn.value.get(end.node)
  return outer ? { node: outer } : end
}

/**
 * Edges whose ports no longer fit: a port is gone, or its type changed so
 * the two ends don't match any more, e.g. after a form in a node changed it.
 */
const staleEdges = computed(() => {
  const out = new Set<string>()
  for (const edge of doc.value.edges) {
    const { source, target } = edge
    if (source.port == null && target.port == null) continue
    const a = source.port == null ? undefined : portSpec(source)
    const b = target.port == null ? undefined : portSpec(target)
    if ((source.port != null && !a) || (target.port != null && !b)) out.add(edge.id)
    else if (
      a &&
      b &&
      (a.kind !== 'output' || b.kind !== 'input' || !typesMatch(a, b, portTypes.value))
    )
      out.add(edge.id)
  }
  return out
})

// Say so when a change leaves edges that don't fit.
watch(staleEdges, (now, before) => {
  let added = 0
  for (const id of now) if (!before.has(id)) added++
  if (added) announce(format(messages.value.stale, { count: added }))
})

function removeStaleEdges() {
  const ids = [...staleEdges.value]
  if (ids.length) transact((tr) => ids.forEach((id) => tr.removeEdge(id)))
  return ids.length
}

/** How far an edge may bulge past its ends, in canvas px. */
const EDGE_REACH = 80

/** Every edge's route and the box around it; independent of the view, so panning skips it. */
const edgeRoutes = computed(() => {
  const out: {
    edge: FlowEdge
    route: EdgeRoute
    source: EdgeAnchor
    target: EdgeAnchor
    folded: { source: boolean; target: boolean }
    box: Rect
    style?: CSSProperties
  }[] = []
  // Read once: adding or removing edges is tracked, single edges are replaced whole.
  const edges = doc.value.edges
  void edges.length
  const tweening = tween.value !== null
  for (let edge of toRaw(edges)) {
    const from = edgeEnd(edge.source)
    const to = edgeEnd(edge.target)
    // The points don't fit while tidying animates, nor when a folded container stands in for an end.
    if (edge.points && (tweening || from !== edge.source || to !== edge.target))
      edge = { ...edge, points: undefined }
    // Both ends folded into the same container.
    if (from.node === to.node && (from !== edge.source || to !== edge.target)) continue
    const source = nodeById.value.get(from.node)
    const target = nodeById.value.get(to.node)
    if (!source || !target) continue
    const a = anchor(source, from.port, 'source')
    const b = anchor(target, to.port, 'target')
    if (!a || !b) continue
    const xs = [a.x, b.x]
    const ys = [a.y, b.y]
    for (const p of edge.points ?? []) {
      xs.push(p.x)
      ys.push(p.y)
    }
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    out.push({
      edge,
      route: edgeTypeOf(edge.type).route(a, b, edge),
      source: a,
      target: b,
      folded: { source: from !== edge.source, target: to !== edge.target },
      // Both ends and every point between, with room for the curve.
      box: {
        x: x - EDGE_REACH,
        y: y - EDGE_REACH,
        width: Math.max(...xs) - x + EDGE_REACH * 2,
        height: Math.max(...ys) - y + EDGE_REACH * 2,
      },
      style: edgeStyle(edge),
    })
  }
  return out
})

/** The edges in view. */
const edgePaths = computed(() => {
  const selected = new Set(selection.value.edges)
  const moving = connecting.value?.edge
  const area = drawnArea.value
  const stale = staleEdges.value
  const out: {
    edge: FlowEdge
    route: EdgeRoute
    selected: boolean
    stale: boolean
    style?: CSSProperties
  }[] = []
  for (const item of edgeRoutes.value) {
    const { edge } = item
    if (edge.id === moving || (area && !intersects(item.box, area))) continue
    out.push({
      edge,
      route: item.route,
      selected: selected.has(edge.id),
      stale: stale.has(edge.id),
      style: item.style,
    })
  }
  return out
})

function edgeStyle(edge: FlowEdge): CSSProperties | undefined {
  const port = portSpec(edge.source)
  const type = port && portTypeOf(port)
  const own = edgeTypeOf(edge.type).style?.(edge)
  if (!type) return own
  return {
    '--dou-flow-editor-edge': colorOf(type),
    '--dou-flow-editor-edge-width': type.edgeWidth ? `${type.edgeWidth}px` : undefined,
    strokeDasharray: type.dashed ? '4 4' : undefined,
    ...own,
  } as CSSProperties
}

/** The handle that reshapes the one selected edge, e.g. a step edge's middle. */
const bend = computed(() => {
  const { nodes, edges } = selection.value
  if (props.readonly || nodes.length || edges.length !== 1) return null
  if (connecting.value?.edge === edges[0]) return null
  const item = edgeRoutes.value.find((e) => e.edge.id === edges[0])
  const handle = item?.route.handle
  return handle && item ? { edge: item.edge, handle } : null
})

/** The draggable endpoint handles at both ends of the one selected edge. */
const edgeHandles = computed(() => {
  const { nodes, edges } = selection.value
  if (props.readonly || simple.value || nodes.length || edges.length !== 1) return null
  const id = edges[0]!
  if (editingLabel.value === id || connecting.value?.edge === id) return null
  const item = edgeRoutes.value.find((e) => e.edge.id === id)
  if (!item) return null
  const ends: { end: 'source' | 'target'; at: EdgeAnchor }[] = []
  if (!item.folded.source && resolvedPortEnd(item.edge.target, 'target'))
    ends.push({ end: 'source', at: item.source })
  if (!item.folded.target && resolvedPortEnd(item.edge.source, 'source'))
    ends.push({ end: 'target', at: item.target })
  return ends.length ? { edge: item.edge, ends } : null
})

// Edges from the keyboard ----------------------------------------------------------

/** The node whose edges `E` goes through, and the one last selected. */
let edgeCycle: { node: string; edge: string } | null = null

/**
 * Selects the next edge of the selected node, or of the node whose edges
 * are being gone through, and says which nodes it joins.
 */
function cycleEdges(step: 1 | -1) {
  const { nodes, edges } = selection.value
  let node: string | undefined
  let current: string | undefined
  if (nodes.length === 1 && !edges.length) node = nodes[0]
  else {
    const last = edgeCycle
    if (last && !nodes.length && edges.length === 1 && last.edge === edges[0]) {
      node = last.node
      current = last.edge
    }
  }
  if (!node) return false
  // Outgoing first, each in document order.
  const all = doc.value.edges
  const list = [
    ...all.filter((e) => e.source.node === node),
    ...all.filter((e) => e.target.node === node && e.source.node !== node),
  ]
  if (!list.length) {
    announce(messages.value.noEdges)
    return true
  }
  const index = current ? list.findIndex((e) => e.id === current) : -1
  const edge = list[(index + step + list.length) % list.length]!
  edgeCycle = { node, edge: edge.id }
  setSelection({ nodes: [], edges: [edge.id] })
  announce(describeEdge(edge))
  return true
}

function nodeName(id: string) {
  const node = nodeById.value.get(id)
  return node ? nameOf(node) : id
}

function describeEdge(edge: FlowEdge) {
  const t = messages.value
  const text = format(t.edge, { from: nodeName(edge.source.node), to: nodeName(edge.target.node) })
  return edge.label ? text + format(t.edgeLabel, { label: edge.label }) : text
}

// Edge labels ----------------------------------------------------------------------

const editingLabel = ref<string | null>(null)
const labelDraft = ref('')

// Too small to read when zoomed out, except the one being typed.
const edgeLabels = computed(() =>
  edgePaths.value.filter(
    (item) => item.edge.id === editingLabel.value || (item.edge.label && !simple.value),
  ),
)

/** Opens the text field on an edge's label. */
function editLabel(id: string) {
  if (props.readonly || !doc.value.edges.some((e) => e.id === id)) return
  setSelection({ nodes: [], edges: [id] })
  labelDraft.value = doc.value.edges.find((e) => e.id === id)!.label ?? ''
  editingLabel.value = id
  void nextTick(() => {
    const input = root.value?.querySelector<HTMLInputElement>('.dou-flow-editor__label-input')
    input?.focus({ preventScroll: true })
    input?.select()
  })
}

function finishLabel(save: boolean) {
  const id = editingLabel.value
  if (!id) return
  editingLabel.value = null
  const text = labelDraft.value.trim()
  if (save && transact((tr) => tr.updateEdge(id, { label: text || undefined })).changed)
    announce(messages.value.labelSaved)
  root.value?.focus({ preventScroll: true })
}

function onLabelKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Enter') finishLabel(true)
  else if (event.key === 'Escape') finishLabel(false)
  else return
  event.preventDefault()
  event.stopPropagation()
}

/** Connected port ids, by node. */
const connected = computed(() => {
  const map = new Map<string, Set<string>>()
  const add = (node: string, port?: string) => {
    if (!port) return
    let set = map.get(node)
    if (!set) map.set(node, (set = new Set()))
    set.add(port)
  }
  for (const edge of doc.value.edges) {
    add(edge.source.node, edge.source.port)
    add(edge.target.node, edge.target.port)
  }
  return map
})
const none = new Set<string>()
const noStates = new Map<string, PortState>()

/** How many edges touch each node. */
const degree = computed(() => {
  const map = new Map<string, number>()
  const add = (id: string) => map.set(id, (map.get(id) ?? 0) + 1)
  for (const edge of toRaw(doc.value).edges) {
    add(edge.source.node)
    if (edge.target.node !== edge.source.node) add(edge.target.node)
  }
  return map
})

/** A node's name; a container without one goes by the word for a group. */
function nameOf(node: FlowNode) {
  return (
    labelOf(specOf(node), node, messages.value) || (isContainer(node) ? messages.value.group : '')
  )
}

const roleOf = (node: FlowNode) => (isContainer(node) ? messages.value.group : messages.value.node)

/** Read out after a node's name: the group it is in, what it holds, its ports. */
function describe(node: FlowNode) {
  const t = messages.value
  const parts: string[] = []
  const parent = tree.value.parentOf(node.id)
  const group = parent && nodeById.value.get(parent)
  if (group) parts.push(format(t.inGroup, { group: nameOf(group) }))
  if (isContainer(node))
    parts.push(format(t.groupSize, { count: tree.value.children.get(node.id)?.length ?? 0 }))
  const ports = portsOf(specOf(node), node)
  if (ports.length)
    parts.push(
      format(t.ports, {
        inputs: ports.filter((p) => p.kind === 'input').length,
        outputs: ports.filter((p) => p.kind === 'output').length,
        connected: degree.value.get(node.id) ?? 0,
      }),
    )
  return parts.join(t.separator)
}

// Viewport -------------------------------------------------------------------------

const clampZoom = (zoom: number) => Math.min(props.maxZoom, Math.max(props.minZoom, zoom))

let animation = 0
let findAnimation: { id: string; target: FlowViewport } | undefined
function stopAnimation() {
  findAnimation = undefined
  cancelAnimationFrame(animation)
  animation = 0
}

/** `next`, kept within reach of the nodes; see `clampPan`. */
function reachable(next: FlowViewport) {
  return clampPan(next, viewport.value, boundsOf(shownNodes.value.map(rectOf)), size.value)
}

/** Moves the view, as far as the nodes allow; `v-model:viewport` alone can go further. */
function setViewport(target: FlowViewport, animate = false, findId?: string) {
  stopAnimation()
  const next = reachable(target)
  if (!animate || reducedMotion.value || typeof requestAnimationFrame === 'undefined') {
    viewport.value = next
    return
  }
  if (findId !== undefined) findAnimation = { id: findId, target: next }
  const from = { ...viewport.value }
  const start = performance.now()
  const duration = 240
  const frame = (now: number) => {
    const t = Math.min(1, (now - start) / duration)
    const e = 1 - (1 - t) ** 3
    viewport.value = {
      x: from.x + (next.x - from.x) * e,
      y: from.y + (next.y - from.y) * e,
      zoom: from.zoom + (next.zoom - from.zoom) * e,
    }
    animation = t < 1 ? requestAnimationFrame(frame) : 0
    if (t === 1) findAnimation = undefined
  }
  animation = requestAnimationFrame(frame)
}

/** Point on the screen relative to the editor's top left corner. */
function local(clientX: number, clientY: number): Point {
  const el = root.value!
  const rect = el.getBoundingClientRect()
  // from inside the border, where the canvas and the panels are drawn
  return { x: clientX - rect.left - el.clientLeft, y: clientY - rect.top - el.clientTop }
}

function toCanvas(point: Point): Point {
  const p = local(point.x, point.y)
  const { x, y, zoom } = viewport.value
  return { x: (p.x - x) / zoom, y: (p.y - y) / zoom }
}

/** Zooms keeping the canvas point under `at` (local px) in place. */
function zoomAround(zoom: number, at: Point, animate = false) {
  const { x, y, zoom: k } = viewport.value
  const next = clampZoom(zoom)
  const cx = (at.x - x) / k
  const cy = (at.y - y) / k
  setViewport({ x: at.x - cx * next, y: at.y - cy * next, zoom: next }, animate)
}

const center = () => ({ x: root.value!.clientWidth / 2, y: root.value!.clientHeight / 2 })
const zoomTo = (zoom: number) => zoomAround(zoom, center(), true)
const zoomIn = () => zoomTo(viewport.value.zoom * 1.25)
const zoomOut = () => zoomTo(viewport.value.zoom / 1.25)

/** Room left around the nodes when fitting them into view. */
const FIT_PADDING = 40

/**
 * Shows the given nodes, or all. With `floor`, zooms out no further than
 * that; what still doesn't fit starts at the top left, to be panned to.
 */
function fit(ids?: string[], animate = true, floor = 0) {
  const nodes = ids ? ids.map((id) => nodeById.value.get(id)!).filter(Boolean) : doc.value.nodes
  const included = ids ? new Set(nodes.map((n) => n.id)) : null
  const boxes = nodes.map(rectOf)
  for (const edge of doc.value.edges) {
    if (!edge.points?.length) continue
    if (included && (!included.has(edge.source.node) || !included.has(edge.target.node))) continue
    for (const p of edge.points) boxes.push({ x: p.x - 16, y: p.y - 16, width: 32, height: 32 })
  }
  const bounds = boundsOf(boxes)
  if (bounds) fitRect(bounds, animate, floor)
}

/**
 * Room to leave around the nodes: the padding, or more where a panel
 * (controls, minimap…) sits in a corner, so fitted nodes don't end
 * up under it. Each panel takes room on the side where it costs less: a
 * wide one above or below, a tall one on the left or right.
 */
function fitInsets() {
  const box = root.value!.getBoundingClientRect()
  const insets = { top: FIT_PADDING, bottom: FIT_PADDING, left: FIT_PADDING, right: FIT_PADDING }
  for (const panel of fixedPanels()) {
    const rect = panel.getBoundingClientRect()
    if (!rect.height) continue
    const upper = rect.top + rect.height / 2 < box.top + box.height / 2
    const leftward = rect.left + rect.width / 2 < box.left + box.width / 2
    const vertical = upper ? rect.bottom - box.top : box.bottom - rect.top
    const horizontal = leftward ? rect.right - box.left : box.right - rect.left
    if (vertical / box.height <= horizontal / box.width) {
      const side = upper ? 'top' : 'bottom'
      insets[side] = Math.max(insets[side], vertical + PANEL_GAP)
    } else {
      const side = leftward ? 'left' : 'right'
      insets[side] = Math.max(insets[side], horizontal + PANEL_GAP)
    }
  }
  return insets
}

/** Room between a panel and the nodes fitted next to it. */
const PANEL_GAP = 16

function fitRect(bounds: Rect, animate: boolean, floor: number) {
  if (!root.value) return
  const width = root.value.clientWidth
  const height = root.value.clientHeight
  const insets = fitInsets()
  const zoom = clampZoom(
    Math.max(
      Math.min(
        (width - insets.left - insets.right) / Math.max(1, bounds.width),
        (height - insets.top - insets.bottom) / Math.max(1, bounds.height),
        1,
      ),
      Math.min(floor, 1),
    ),
  )
  // Centres the nodes in the room between `before` and `after`, or starts them at `before` when they don't fit.
  const offset = (room: number, size: number, start: number, before: number, after: number) =>
    Math.round(
      size * zoom > room - before - after
        ? before - start * zoom
        : before + (room - before - after - size * zoom) / 2 - start * zoom,
    )
  setViewport(
    {
      x: offset(width, bounds.width, bounds.x, insets.left, insets.right),
      y: offset(height, bounds.height, bounds.y, insets.top, insets.bottom),
      zoom,
    },
    animate,
  )
}

/** How near a note on a board is to a node, in px, to move along with it when tidying. */
const TIDY_NEAR = 24

/** Room between ranks (along the flow) and between nodes in a rank when tidying. */
const TIDY_GAP = { horizontal: { rank: 80, row: 40 }, vertical: { rank: 56, row: 40 } }

/**
 * Which way tidying runs: the flow's `direction`, unless most edges between
 * nodes with `ports: 'sides'` leave their nodes by the other
 * sides, e.g. a whiteboard drawn top to bottom. Laying that out the other
 * way would undo how it was drawn. Fixed ports say nothing about it.
 */
function tidiesVertically(blocks: Set<string>, blockOf: (id: string) => string | undefined) {
  const vertical = props.direction === 'vertical'
  let along = 0
  let across = 0
  for (const edge of doc.value.edges) {
    const from = blockOf(edge.source.node)
    const to = blockOf(edge.target.node)
    if (!from || !to || from === to || !blocks.has(from) || !blocks.has(to)) continue
    const port = portSpec(edge.source)
    const node = nodeById.value.get(edge.source.node)
    if (!port || !node || specOf(node).ports !== 'sides' || specOf(node).rotation?.(node)) continue
    const side = portSide(port)
    if ((side === 'top' || side === 'bottom') === vertical) along++
    else across++
  }
  return across > along ? !vertical : vertical
}

const OPPOSITE: Record<PortSide, PortSide> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
}

/**
 * The port an edge end moves to when tidying, on a node whose ports are
 * `ports: 'sides'`: on the side facing the other end along the flow.
 */
function anchorFor(end: FlowEndpoint, kind: 'input' | 'output', side: PortSide) {
  const node = nodeById.value.get(end.node)
  if (!node) return undefined
  const spec = specOf(node)
  if (spec.ports !== 'sides' || spec.rotation?.(node)) return undefined
  const port = portsOf(spec, node).find((p) => p.kind === kind && portSide(p) === side)
  return port && port.id !== end.port ? { ...end, port: port.id } : undefined
}

function endSide(end: FlowEndpoint, role: 'source' | 'target'): PortSide {
  const port = portSpec(end)
  if (port) return portSide(port)
  const at = end.port ? metrics.get(end.node)?.ports.get(end.port) : undefined
  if (at) return at.side
  return role === 'source' ? 'right' : 'left'
}

/**
 * Lays the given nodes, or the selected ones when two or more are selected,
 * or all, out in ranks along their edges in the flow's `direction`, as one
 * undo step. The group keeps its top left corner; locked nodes stay put.
 */
function tidy(ids?: string[]) {
  const chosen = new Set(
    ids ??
      (selection.value.nodes.length > 1 ? selection.value.nodes : doc.value.nodes.map((n) => n.id)),
  )
  // Nodes all in one container are laid out inside it; otherwise on the canvas.
  const parents = new Set(tree.value.topmost(chosen).map((id) => tree.value.parentOf(id)))
  const scope = parents.size === 1 ? [...parents][0] : undefined
  // A container is laid out as one block with what is inside it; edges to its nodes count as its own.
  const blockOf = (id: string) => {
    let at: string | undefined = id
    while (at && tree.value.parentOf(at) !== scope) at = tree.value.parentOf(at)
    return at
  }
  const blocks = new Set([...chosen].flatMap((id) => blockOf(id) ?? []))
  // On a board (nodes with ports on their sides) notes, strokes and shapes
  // without edges stay out of the layout: they mark what is beside them,
  // so they go along with the node they touch, or stay where they are.
  const board = [...blocks].some((id) => {
    const node = nodeById.value.get(id)
    return node && specOf(node).ports === 'sides'
  })
  const linked = new Set<string>()
  if (board)
    for (const edge of doc.value.edges) {
      const a = blockOf(edge.source.node)
      const b = blockOf(edge.target.node)
      if (!a || !b || a === b || !blocks.has(a) || !blocks.has(b)) continue
      linked.add(a)
      linked.add(b)
    }
  const loose = board ? doc.value.nodes.filter((n) => blocks.has(n.id) && !linked.has(n.id)) : []
  const nodes = doc.value.nodes.filter(
    (node) => blocks.has(node.id) && (!board || linked.has(node.id)),
  )
  const bounds = boundsOf(nodes.map(rectOf))
  if (!bounds || nodes.length < 2) return
  const vertical = tidiesVertically(blocks, blockOf)
  const gap = TIDY_GAP[vertical ? 'vertical' : 'horizontal']
  const across = vertical ? (['top', 'bottom'] as const) : (['left', 'right'] as const)
  // Where each node's edges meet it across the flow, from its top (left) edge.
  const anchors = new Map<string, number>()
  const layout = layoutGraph(
    nodes.map((node) => {
      const m = metrics.get(node.id)
      const { width, height } = rectOf(node)
      // Ranks line up on the first port facing along the flow, so edges between levelled ports run straight.
      let offset = (vertical ? width : height) / 2
      for (const port of m?.ports.values() ?? [])
        if ((across as readonly string[]).includes(port.side)) {
          offset = vertical ? port.x : port.y
          break
        }
      // Rounded once, so the layout and the snapping below agree to the pixel.
      offset = Math.round(offset)
      anchors.set(node.id, offset)
      return { id: node.id, width, height, anchor: offset }
    }),
    doc.value.edges.flatMap((e) => {
      const from = blockOf(e.source.node)
      const to = blockOf(e.target.node)
      return from && to && from !== to && blocks.has(from) && blocks.has(to) ? [{ from, to }] : []
    }),
    {
      direction: vertical ? 'vertical' : 'horizontal',
      rankGap: gap.rank,
      laneGap: gap.row,
      equalWidth: false,
      grid: props.grid || 8,
      straightChains: true,
    },
  )
  const snap = (v: number) => (props.grid ? Math.round(v / props.grid) * props.grid : Math.round(v))
  const origin = { x: snap(bounds.x), y: snap(bounds.y) }
  const from = new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y }]))
  const moved = new Map<string, Point>()
  for (const node of nodes) {
    const placed = layout.nodes.get(node.id)
    if (!placed || node.locked) continue
    // Across the flow the port snaps, not the corner, so ports on one line
    // stay on one line even when the nodes are of different sizes, and the
    // points of a long edge between them, snapped too, are on it as well.
    const offset = anchors.get(node.id) ?? 0
    const to = vertical
      ? { x: origin.x + snap(placed.x + offset) - offset, y: origin.y + snap(placed.y) }
      : { x: origin.x + snap(placed.x), y: origin.y + snap(placed.y + offset) - offset }
    if (to.x !== node.x || to.y !== node.y) moved.set(node.id, to)
  }
  // What marks a laid out node, touching it or nearly, moves with it.
  for (const note of loose) {
    if (note.locked) continue
    const rect = rectOf(note)
    let host: FlowNode | undefined
    let best = Infinity
    for (const node of nodes) {
      const other = rectOf(node)
      const apart = Math.max(
        other.x - (rect.x + rect.width),
        rect.x - (other.x + other.width),
        other.y - (rect.y + rect.height),
        rect.y - (other.y + other.height),
        0,
      )
      if (apart > TIDY_NEAR) continue
      // Nearest first, then the one whose middle is closest.
      const score =
        apart * 1e6 +
        Math.hypot(
          other.x + other.width / 2 - (rect.x + rect.width / 2),
          other.y + other.height / 2 - (rect.y + rect.height / 2),
        )
      if (score < best) {
        best = score
        host = node
      }
    }
    const to = host && moved.get(host.id)
    if (!host || !to) continue
    from.set(note.id, { x: note.x, y: note.y })
    moved.set(note.id, { x: note.x + to.x - host.x, y: note.y + to.y - host.y })
  }
  // Edges between side ports move onto the sides that face each other along
  // the flow, so they don't leave a node by one side only to turn back.
  const placedEdgeByKey = new Map(layout.edges.map((e) => [`${e.from}\u0000${e.to}`, e]))
  const locked = new Set(nodes.filter((node) => node.locked).map((node) => node.id))
  const rankOf = new Map(layout.ranks.flatMap((rank, i) => rank.map((id) => [id, i] as const)))
  const centre = (id: string) => {
    const rect = rectOf(nodeById.value.get(id)!)
    const block = blockOf(id)!
    const to = moved.get(block)
    const was = from.get(block)!
    const dx = to ? to.x - was.x : 0
    const dy = to ? to.y - was.y : 0
    return { x: rect.x + dx + rect.width / 2, y: rect.y + dy + rect.height / 2 }
  }
  const ends = new Map<string, Pick<FlowEdge, 'source' | 'target'>>()
  // Pairs joined along the flow, so an edge back between them doesn't run on top.
  const joined = new Set<string>()
  for (const edge of doc.value.edges) {
    const a = blockOf(edge.source.node)
    const b = blockOf(edge.target.node)
    if (a && b) joined.add(`${a}\u0000${b}`)
  }
  const backOuterSide = (side: 'start' | 'end'): PortSide =>
    vertical ? (side === 'end' ? 'right' : 'left') : side === 'end' ? 'bottom' : 'top'
  // The middle of the layout across the flow: edges back go round the nearer outside.
  const middle = (vertical ? origin.x + layout.width / 2 : origin.y + layout.height / 2) - 0.5
  for (const edge of doc.value.edges) {
    const a = blockOf(edge.source.node)
    const b = blockOf(edge.target.node)
    if (!a || !b || a === b || !blocks.has(a) || !blocks.has(b)) continue
    const s = centre(edge.source.node)
    const t = centre(edge.target.node)
    // By rank, as laid out; locked nodes stay where they are, so by place.
    const ranked = !locked.has(a) && !locked.has(b)
    const along = ranked
      ? (rankOf.get(b) ?? 0) - (rankOf.get(a) ?? 0)
      : Math.round(vertical ? t.y - s.y : t.x - s.x)
    const aside = vertical ? t.x - s.x : t.y - s.y
    const out: PortSide = along
      ? vertical
        ? along > 0
          ? 'bottom'
          : 'top'
        : along > 0
          ? 'right'
          : 'left'
      : vertical
        ? aside >= 0
          ? 'right'
          : 'left'
        : aside >= 0
          ? 'bottom'
          : 'top'
    // Back against the flow past other nodes, or alongside an edge the other
    // way: both ends on the same outer side, so it goes round the outside
    // rather than through the nodes in between.
    const round = along < 0 && (along < -1 || joined.has(`${b}\u0000${a}`))
    const routed = ranked ? placedEdgeByKey.get(`${a}\u0000${b}`) : undefined
    const outer: PortSide = routed?.back
      ? backOuterSide(routed.back)
      : vertical
        ? (s.x + t.x) / 2 >= middle
          ? 'right'
          : 'left'
        : (s.y + t.y) / 2 >= middle
          ? 'bottom'
          : 'top'
    const source = anchorFor(edge.source, 'output', round ? outer : out)
    const target = anchorFor(edge.target, 'input', round ? outer : OPPOSITE[out])
    if (source || target)
      ends.set(edge.id, { source: source ?? edge.source, target: target ?? edge.target })
  }
  // Edges spanning several ranks run between the nodes in their way, and back
  // edges follow the outer detour lanes laid out for them.
  const rankBounds = layout.ranks.map((rankIds) => {
    let alongMin = Infinity
    let alongMax = -Infinity
    let acrossMin = Infinity
    let acrossMax = -Infinity
    for (const id of rankIds) {
      const p = layout.nodes.get(id)
      if (!p) continue
      const a0 = vertical ? p.y : p.x
      const a1 = vertical ? p.y + p.height : p.x + p.width
      const b0 = vertical ? p.x : p.y
      const b1 = vertical ? p.x + p.width : p.y + p.height
      alongMin = Math.min(alongMin, a0)
      alongMax = Math.max(alongMax, a1)
      acrossMin = Math.min(acrossMin, b0)
      acrossMax = Math.max(acrossMax, b1)
    }
    return { alongMin, alongMax, acrossMin, acrossMax }
  })
  const routes = new Map<string, Point[] | undefined>()
  // Several long edges between the same two nodes, e.g. from different ports, run side by side.
  const pairs = new Map<string, FlowEdge[]>()
  for (const edge of doc.value.edges) {
    const a = edge.source.node
    const b = edge.target.node
    if (!blocks.has(a) || !blocks.has(b)) continue
    const key = `${a}\u0000${b}`
    pairs.set(key, [...(pairs.get(key) ?? []), edge])
  }
  const usedBackLanes: Record<
    'start' | 'end',
    { alongMin: number; alongMax: number; lane: number }[]
  > = {
    start: [],
    end: [],
  }
  const fixedBackJobs: {
    edge: FlowEdge
    cFrom: number
    cTo: number
    side: 'start' | 'end'
    srcSide: PortSide
    tgtSide: PortSide
    outerSide: PortSide
    fallback: Point[]
  }[] = []
  const gridStep = props.grid || 8
  const snapOut = (v: number, side: 'start' | 'end') =>
    side === 'start' ? Math.floor(v / gridStep) * gridStep : Math.ceil(v / gridStep) * gridStep
  const alongOf = (p: Point) => (vertical ? p.y : p.x)
  const acrossOf = (p: Point) => (vertical ? p.x : p.y)
  const nodeAlongCenter = (id: string) => {
    const p = layout.nodes.get(id)
    if (!p) return undefined
    return snap(vertical ? p.y + p.height / 2 : p.x + p.width / 2)
  }
  for (const [key, group] of pairs) {
    const [a, b] = key.split('\u0000') as [string, string]
    const placed = locked.has(a) || locked.has(b) ? undefined : placedEdgeByKey.get(key)
    const points = placed?.points
    group.forEach((edge, i) => {
      const off = (i - (group.length - 1) / 2) * gridStep
      if (placed?.back && points?.length) {
        const finalEnd = ends.get(edge.id)
        const srcSide = endSide(finalEnd?.source ?? edge.source, 'source')
        const tgtSide = endSide(finalEnd?.target ?? edge.target, 'target')
        const outerSide = backOuterSide(placed.back)
        const cFrom = rankOf.get(a)
        const cTo = rankOf.get(b)
        if (
          (srcSide !== outerSide || tgtSide !== outerSide) &&
          cFrom !== undefined &&
          cTo !== undefined &&
          cFrom > cTo
        ) {
          fixedBackJobs.push({
            edge,
            cFrom,
            cTo,
            side: placed.back,
            srcSide,
            tgtSide,
            outerSide,
            fallback: points,
          })
          return
        }
        if (cFrom !== undefined && cTo !== undefined && cFrom > cTo) {
          const laneVals = points.map((p) => snap(acrossOf(p)) + off)
          const lane = placed.back === 'start' ? Math.min(...laneVals) : Math.max(...laneVals)
          const alongVals = points.map((p) => snap(alongOf(p)))
          const fromCenter = nodeAlongCenter(a)
          const toCenter = nodeAlongCenter(b)
          if (fromCenter !== undefined) alongVals.push(fromCenter)
          if (toCenter !== undefined) alongVals.push(toCenter)
          usedBackLanes[placed.back].push({
            alongMin: Math.min(...alongVals),
            alongMax: Math.max(...alongVals),
            lane,
          })
        }
      }
      const next = points?.length
        ? points.map((p) => ({
            x: origin.x + snap(p.x) + (vertical ? off : 0),
            y: origin.y + snap(p.y) + (vertical ? 0 : off),
          }))
        : undefined
      routes.set(edge.id, next)
    })
  }
  const forwardSide: PortSide = vertical ? 'bottom' : 'right'
  const backwardSide: PortSide = vertical ? 'top' : 'left'
  // Shorter spans take inner lanes so nested fixed-port back edges don't cross.
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a local working list
  fixedBackJobs.sort((a, b) => a.cFrom - a.cTo - (b.cFrom - b.cTo) || a.cTo - b.cTo)
  for (const job of fixedBackJobs) {
    const { edge, cFrom, cTo, side, srcSide, tgtSide, outerSide, fallback } = job
    const toPoint = (alongVal: number, acrossVal: number): Point =>
      vertical
        ? { x: origin.x + acrossVal, y: origin.y + alongVal }
        : { x: origin.x + alongVal, y: origin.y + acrossVal }
    const hasExitBypass =
      fallback.length > 2 && Math.abs(acrossOf(fallback[0]!) - acrossOf(fallback[1]!)) > 0.5
    const hasEntryBypass =
      fallback.length > 2 && Math.abs(acrossOf(fallback.at(-1)!) - acrossOf(fallback.at(-2)!)) > 0.5
    const laneStartAlong = alongOf(fallback[hasExitBypass ? 1 : 0]!)
    const laneEndAlong = alongOf(
      fallback[hasEntryBypass ? fallback.length - 2 : fallback.length - 1]!,
    )
    const startAlong = snap(
      srcSide === forwardSide
        ? rankBounds[cFrom]!.alongMax + 24
        : srcSide === backwardSide
          ? rankBounds[cFrom]!.alongMin - 24
          : srcSide === outerSide
            ? laneStartAlong
            : rankBounds[cFrom]!.alongMax + 24,
    )
    const endAlong = snap(
      tgtSide === backwardSide
        ? rankBounds[cTo]!.alongMin - 24
        : tgtSide === forwardSide
          ? rankBounds[cTo]!.alongMax + 24
          : tgtSide === outerSide
            ? laneEndAlong
            : rankBounds[cTo]!.alongMin - 24,
    )
    const alongVals = [startAlong, endAlong]
    if (srcSide === outerSide && hasExitBypass) alongVals.push(snap(alongOf(fallback[0]!)))
    if (tgtSide === outerSide && hasEntryBypass) alongVals.push(snap(alongOf(fallback.at(-1)!)))
    if (srcSide === outerSide) {
      const fromCenter = nodeAlongCenter(edge.source.node)
      if (fromCenter !== undefined) alongVals.push(fromCenter)
    }
    if (tgtSide === outerSide) {
      const toCenter = nodeAlongCenter(edge.target.node)
      if (toCenter !== undefined) alongVals.push(toCenter)
    }
    const alongMin = Math.min(...alongVals)
    const alongMax = Math.max(...alongVals)
    let bound = side === 'start' ? Infinity : -Infinity
    for (let c = cTo; c <= cFrom; c++) {
      const rb = rankBounds[c]!
      bound = side === 'start' ? Math.min(bound, rb.acrossMin) : Math.max(bound, rb.acrossMax)
    }
    const clearance = Math.max(gap.row, 32)
    let lane = snapOut(side === 'start' ? bound - clearance : bound + clearance, side)
    const overlapping = usedBackLanes[side].filter(
      (prev) => prev.alongMax >= alongMin && prev.alongMin <= alongMax,
    )
    while (true) {
      const hit = overlapping.find((prev) => Math.abs(prev.lane - lane) < 32)
      if (!hit) break
      lane = side === 'start' ? snapOut(hit.lane - 32, side) : snapOut(hit.lane + 32, side)
    }
    usedBackLanes[side].push({ alongMin, alongMax, lane })
    const pts: Point[] = []
    if (srcSide === outerSide && hasExitBypass)
      pts.push(toPoint(snap(alongOf(fallback[0]!)), snap(acrossOf(fallback[0]!))))
    pts.push(toPoint(startAlong, lane), toPoint(endAlong, lane))
    if (tgtSide === outerSide && hasEntryBypass)
      pts.push(toPoint(snap(alongOf(fallback.at(-1)!)), snap(acrossOf(fallback.at(-1)!))))
    routes.set(edge.id, pts)
  }
  const rerouted =
    ends.size > 0 ||
    doc.value.edges.some(
      (edge) =>
        routes.has(edge.id) && JSON.stringify(routes.get(edge.id)) !== JSON.stringify(edge.points),
    )
  if (!moved.size && !rerouted) return
  // Nodes moved, or whose edges now meet them on other sides.
  const edgesBefore = new Map(doc.value.edges.map((e) => [e.id, e]))
  const count = new Set([
    ...[...moved.keys()].filter((id) => !linked.size || linked.has(id)),
    ...[...ends].flatMap(([id, end]) => {
      const was = edgesBefore.get(id)
      return [
        ...(was?.source.port !== end.source.port ? [end.source.node] : []),
        ...(was?.target.port !== end.target.port ? [end.target.node] : []),
      ]
    }),
  ]).size
  // What is inside a moved container moves the same way.
  for (const { id } of [...nodes, ...loose]) {
    const to = moved.get(id)
    if (!to) continue
    const block = from.get(id)!
    for (const inner of tree.value.descendants(id)) {
      const node = nodeById.value.get(inner)
      if (!node) continue
      from.set(inner, { x: node.x, y: node.y })
      moved.set(inner, { x: node.x + to.x - block.x, y: node.y + to.y - block.y })
    }
  }
  transact((tr) => {
    for (const [id, to] of moved) tr.moveNode(id, to.x, to.y)
    for (const [id, end] of ends) tr.updateEdge(id, end)
    // After the moves, which carry points along with edges whose ends moved together.
    for (const [id, points] of routes)
      if (JSON.stringify(points) !== JSON.stringify(tr.getEdge(id)?.points))
        tr.updateEdge(id, { points })
  })
  announce(format(messages.value.tidied, { count }))
  animateTidy(from, moved)
  // A tidier layout can be wider or taller; bring it back into view if so.
  const routeBoxes: Rect[] = []
  for (const pts of routes.values()) {
    for (const p of pts ?? []) routeBoxes.push({ x: p.x - 16, y: p.y - 16, width: 32, height: 32 })
  }
  const after = boundsOf([
    ...[...nodes, ...loose].map((node) => ({
      ...rectOf(node),
      ...(moved.get(node.id) ?? { x: node.x, y: node.y }),
    })),
    ...routeBoxes,
  ])!
  const { x, y, zoom } = viewport.value
  const { width, height } = size.value
  const inView =
    after.x * zoom + x >= 0 &&
    after.y * zoom + y >= 0 &&
    (after.x + after.width) * zoom + x <= width &&
    (after.y + after.height) * zoom + y <= height
  if (!inView) fitRect(after, true, props.fitMinZoom)
}

let tweenFrame = 0
const easeOut = (t: number) => 1 - (1 - t) ** 3

/** Glides moved nodes from where they were to where tidying put them. */
function animateTidy(from: Map<string, Point>, to: Map<string, Point>) {
  cancelAnimationFrame(tweenFrame)
  if (reducedMotion.value || typeof requestAnimationFrame === 'undefined') return
  const start = performance.now()
  const duration = 220
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration)
    const k = easeOut(t)
    const frame = new Map<string, Point>()
    for (const [id, end] of to) {
      const a = from.get(id)!
      frame.set(id, { x: a.x + (end.x - a.x) * k, y: a.y + (end.y - a.y) * k })
    }
    tween.value = t < 1 ? frame : null
    if (t < 1) tweenFrame = requestAnimationFrame(step)
  }
  tween.value = new Map(from)
  tweenFrame = requestAnimationFrame(step)
}

function centerNode(id: string) {
  const rect = getNodeRect(id)
  if (!rect || !root.value) return
  const { zoom } = viewport.value
  const c = center()
  setViewport(
    {
      x: c.x - (rect.x + rect.width / 2) * zoom,
      y: c.y - (rect.y + rect.height / 2) * zoom,
      zoom,
    },
    true,
  )
}

/** Keeps a node in view, e.g. when it gets keyboard focus. */
function reveal(id: string) {
  const rect = getNodeRect(id)
  if (rect) revealRect(rect)
}
/** Pans the least that brings `rect`, in canvas coordinates, into view. */
function revealRect(rect: Rect) {
  if (!root.value) return
  const { x, y, zoom } = viewport.value
  const pad = 16
  const left = rect.x * zoom + x
  const top = rect.y * zoom + y
  const right = left + rect.width * zoom
  const bottom = top + rect.height * zoom
  const w = root.value.clientWidth
  const h = root.value.clientHeight
  let dx = 0
  let dy = 0
  if (left < pad) dx = pad - left
  else if (right > w - pad) dx = Math.max(pad - left, w - pad - right)
  if (top < pad) dy = pad - top
  else if (bottom > h - pad) dy = Math.max(pad - top, h - pad - bottom)
  if (dx || dy) setViewport({ x: x + dx, y: y + dy, zoom }, true)
}

// Fit once every node has been measured.
let fitted = !props.fitView
watch(
  () => metrics.size,
  (size) => {
    if (fitted || !size || size < doc.value.nodes.length) return
    fitted = true
    fit(undefined, false, props.fitMinZoom)
  },
)

/** Dots every 16 canvas px, spread out further when zoomed out. */
const background = computed<CSSProperties>(() => {
  const { x, y, zoom } = viewport.value
  let gap = 16
  while (gap * zoom < 12) gap *= 2
  const size = gap * zoom
  return {
    backgroundSize: `${size}px ${size}px`,
    backgroundPosition: `${x - size / 2}px ${y - size / 2}px`,
  }
})

const layerStyle = computed<CSSProperties>(() => {
  const { x, y, zoom } = viewport.value
  return {
    transform: `translate(${x}px, ${y}px) scale(${zoom})`,
    '--dou-flow-editor-zoom': zoom,
  } as CSSProperties
})

// Pointer gestures ------------------------------------------------------------------

type Gesture =
  | {
      kind: 'pan'
      id: number
      touch: boolean
      start: Point
      origin: FlowViewport
      moved: boolean
      additive: boolean
    }
  | {
      kind: 'box'
      id: number
      touch: boolean
      start: Point
      current: Point
      client: Point
      base: FlowSelection
    }
  | {
      kind: 'drag'
      id: number
      touch: boolean
      node: string
      start: Point
      client: Point
      origins: Map<string, Point>
      others: Rect[]
      /** Ports on moving nodes connected to ports on standing ones. */
      links: SnapLink[]
      started: boolean
      additive: boolean
      wasSelected: boolean
      held: boolean
      group: string
      snap: boolean
    }
  | {
      kind: 'resize'
      id: number
      touch: boolean
      node: string
      start: Point
      origin: { width: number; height: number }
      min: { width: number; height: number }
      group: string
    }
  | {
      kind: 'bend'
      id: number
      touch: boolean
      edge: string
      /** The edge's data before the drag, to put back on Escape. */
      origin: FlowEdge['data']
      move: NonNullable<EdgeRoute['handle']>['move']
      group: string
      start: Point
      /** From the pointer to the handle, in canvas coordinates. */
      offset: Point
      started: boolean
    }
  | {
      /** A press an extension took over. */
      kind: 'press'
      id: number
      touch: boolean
      handler: FlowPressHandler
      done: boolean
    }
  | {
      kind: 'connect'
      id: number
      touch: boolean
      /** The pressed node, selected on a plain click; `null` when pressed on an edge handle. */
      node: string | null
      start: Point
      client: Point
      started: boolean
      link: Link
    }

/** An edge being drawn: one end stays, the other follows the pointer. */
interface Link {
  fixed: Required<FlowEndpoint>
  /** The original fixed end when it omitted `port`, kept as-is when reconnecting. */
  fixedRaw?: FlowEndpoint
  /** Which end of the edge is moving. */
  moving: 'source' | 'target'
  /** An existing edge being moved to another port. */
  edge?: string
  /** Where the moving end is, in canvas coordinates. */
  point: Point
  candidate: Required<FlowEndpoint> | null
  /** A non-container node currently under the pointer. */
  over?: string | null
  /** A port under the pointer that can't be joined, and why. */
  refused?: { end: Required<FlowEndpoint>; refusal: JoinRefusal } | null
  /** Ports the moving end may land on: port ids by node. */
  valid: Map<string, Set<string>>
}

const gesture = shallowRef<Gesture | null>(null)
const guides = shallowRef<Guide[]>([])
const panning = ref(false)
const spaceHeld = ref(false)
let pressTimer = 0
let dragCount = 0

/** When a finger last went down, to tell a long press's own context menu event. */
let lastTouch = 0
/** Active touch points, for pinching. */
const touches = new Map<number, Point>()
let pinch: ReturnType<typeof createCanvasPinch> | null = null

/** Where people type or read: presses there don't drag, and text can be selected. */
const FIELDS =
  'input, textarea, [contenteditable]:not([contenteditable="false"]), [data-dou-nodrag]'
const isInteractive = (el: Element) => !!el.closest(`${FIELDS}, select, button, a[href]`)
const inPanels = (el: Element) => !!el.closest('.dou-flow-editor__panels > *')

/**
 * No text selection starts on the canvas, only in fields and in parts of
 * nodes marked `data-dou-nodrag`.
 * `user-select: none` says the same, but a user style or a browser
 * extension can turn selecting back on, and then every drag paints its way
 * across the nodes and panels.
 */
function onSelectstart(event: Event) {
  const node = event.target as Node
  const el = node instanceof Element ? node : node.parentElement
  if (!el?.closest(FIELDS)) event.preventDefault()
}

/** Keeps receiving a pointer's events once it leaves the editor. */
function capture(id: number) {
  try {
    root.value!.setPointerCapture(id)
  } catch {
    // The pointer is already gone.
  }
}

function clearPress() {
  clearTimeout(pressTimer)
  pressTimer = 0
}

/**
 * A touch browser may hand a press to a clickable element near the finger
 * instead of the one under it. That suits most of the board, where a finger
 * a little off a node or a port still means it, but not a handle drawn on
 * screen (`data-flow-handle`): on a small node an anchor beside a corner
 * handle would take the press, and connect instead of resize. A press whose
 * finger is on such a handle is stopped and sent again to the handle.
 *
 * It listens on the window, first among the editor's listeners there, so the
 * listeners further on (the document's, the editor's own) hear only the press
 * sent again; a window listener added earlier hears both. A handler that
 * cancels the press sent again cancels the browser's own one too.
 */
function onTouchPress(event: PointerEvent) {
  if (event.pointerType !== 'touch' || !root.value) return
  const scope = root.value.getRootNode() as Document | ShadowRoot
  const under = scope.elementFromPoint?.(event.clientX, event.clientY)
  const handle = under?.closest('[data-flow-handle]')
  if (!handle || !root.value.contains(handle)) return
  const target = event.target as Node
  if (handle === target || handle.contains(target)) return
  event.stopImmediatePropagation()
  if (!handle.dispatchEvent(new PointerEvent('pointerdown', event))) event.preventDefault()
}

function onPointerDown(event: PointerEvent) {
  const target = event.target as Element
  if (inPanels(target)) return
  stopAnimation()
  const touch = event.pointerType === 'touch'
  if (touch) {
    lastTouch = Date.now()
    // The first finger of a new touch: any finger still on record lifted
    // where the editor didn't hear it (outside it, or taken by the browser).
    if (event.isPrimary) {
      touches.clear()
      pinch = null
    }
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (touches.size === 2) {
      startPinch()
      return
    }
    if (touches.size > 2) return
  }
  if (gesture.value) return

  const nodeEl = target.closest<HTMLElement>('[data-node-id]')
  const edgeEl = target.closest<Element>('[data-edge-id]')
  const additive = event.shiftKey || event.metaKey || event.ctrlKey
  const client = { x: event.clientX, y: event.clientY }

  if (event.button === 1 || (event.button === 0 && spaceHeld.value)) {
    event.preventDefault()
    startPan(event, false)
    return
  }
  if (event.button !== 0) return
  // Typing a label: the field's own presses.
  if (target.closest('.dou-flow-editor__label-input')) return

  if (resolved.value.presses.length && !isInteractive(target)) {
    const pressedId = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
    const press = {
      point: toCanvas(client),
      node: (pressedId && nodeById.value.get(pressedId)) || null,
      event,
    }
    for (const hook of resolved.value.presses) {
      const handler = hook(context, press)
      if (!handler) continue
      gesture.value = { kind: 'press', id: event.pointerId, touch, handler, done: false }
      capture(event.pointerId)
      return
    }
  }

  const resizeEl = target.closest('.dou-flow-editor__resize')
  if (resizeEl && nodeEl && !props.readonly) {
    const node = nodeById.value.get(nodeEl.dataset.nodeId!)
    const min = node && resizeOf(specOf(node), node)
    if (node && min) {
      const rect = rectOf(node)
      gesture.value = {
        kind: 'resize',
        id: event.pointerId,
        touch,
        node: node.id,
        start: toCanvas(client),
        origin: { width: rect.width, height: rect.height },
        min: { width: min.minWidth ?? 40, height: min.minHeight ?? 40 },
        group: `resize:${++dragCount}`,
      }
      capture(event.pointerId)
      return
    }
  }

  // The handle, or the label sitting on it.
  const bendEl = target.closest('.dou-flow-editor__bend, .dou-flow-editor__label.is-bend')
  if (bendEl && bend.value) {
    const { edge, handle } = bend.value
    const at = toCanvas(client)
    gesture.value = {
      kind: 'bend',
      id: event.pointerId,
      touch,
      edge: edge.id,
      origin: edge.data,
      move: handle.move,
      group: `bend:${++dragCount}`,
      start: client,
      offset: { x: handle.at.x - at.x, y: handle.at.y - at.y },
      started: false,
    }
    // Captured once it moves, so a double click still reaches the label.
    return
  }

  const edgeEndEl = target.closest<HTMLElement>('.dou-flow-editor__edge-end')
  if (edgeEndEl && !props.readonly) {
    const edge = doc.value.edges.find((e) => e.id === edgeEndEl.dataset.edgeId)
    const end = edgeEndEl.dataset.edgeEnd
    const link = edge && (end === 'source' || end === 'target') ? linkFromEdge(edge, end) : null
    if (link) {
      gesture.value = {
        kind: 'connect',
        id: event.pointerId,
        touch,
        node: null,
        start: client,
        client,
        started: false,
        link,
      }
      capture(event.pointerId)
      root.value!.focus({ preventScroll: true })
      return
    }
  }

  const portEl = target.closest<HTMLElement>('.dou-flow-port')
  if (nodeEl && portEl && !props.readonly) {
    const link = linkFrom({ node: nodeEl.dataset.nodeId!, port: portEl.dataset.port! })
    if (link) {
      gesture.value = {
        kind: 'connect',
        id: event.pointerId,
        touch,
        node: nodeEl.dataset.nodeId!,
        start: client,
        client,
        started: false,
        link,
      }
      capture(event.pointerId)
      return
    }
  }

  // Shift-dragging inside a container selects the nodes in it, as on the canvas.
  const pressed = nodeEl && nodeById.value.get(nodeEl.dataset.nodeId!)
  if (pressed && isContainer(pressed) && event.shiftKey && !touch && !isInteractive(target)) {
    startBox(event, client)
    return
  }

  if (nodeEl) {
    if (isInteractive(target)) return
    const id = nodeEl.dataset.nodeId!
    const wasSelected = selection.value.nodes.includes(id)
    if (!wasSelected) {
      setSelection(
        additive
          ? { nodes: [...selection.value.nodes, id], edges: selection.value.edges }
          : { nodes: [id], edges: [] },
      )
    }
    gesture.value = {
      kind: 'drag',
      id: event.pointerId,
      touch,
      node: id,
      start: toCanvas(client),
      client,
      origins: new Map(),
      others: [],
      links: [],
      started: false,
      additive,
      wasSelected,
      held: false,
      group: '',
      snap: !event.altKey,
    }
    if (touch) {
      // Holding a node adds it to the selection, without dragging.
      pressTimer = window.setTimeout(() => {
        const g = gesture.value
        if (g?.kind !== 'drag' || g.started) return
        g.held = true
        if (!selection.value.nodes.includes(id))
          setSelection({ nodes: [...selection.value.nodes, id], edges: selection.value.edges })
      }, LONG_PRESS)
    }
    // Captured once it moves, so a double click still reaches the node.
    return
  }

  if (edgeEl) {
    const id = edgeEl.getAttribute('data-edge-id')!
    const has = selection.value.edges.includes(id)
    if (additive)
      setSelection({
        nodes: selection.value.nodes,
        edges: has ? selection.value.edges.filter((e) => e !== id) : [...selection.value.edges, id],
      })
    else setSelection({ nodes: [], edges: [id] })
    const edge = doc.value.edges.find((e) => e.id === id)
    if (edge) emit('edgeClick', edge, event)
    root.value!.focus({ preventScroll: true })
    return
  }

  if (event.shiftKey && !touch) startBox(event, client)
  else startPan(event, touch, additive)
}

function startPan(event: PointerEvent, touch: boolean, additive = false) {
  gesture.value = {
    kind: 'pan',
    id: event.pointerId,
    touch,
    start: { x: event.clientX, y: event.clientY },
    origin: { ...viewport.value },
    moved: false,
    additive,
  }
  if (touch) {
    // Holding the empty canvas starts a selection box instead.
    pressTimer = window.setTimeout(() => {
      const g = gesture.value
      if (g?.kind !== 'pan' || g.moved) return
      startBox(event, g.start)
    }, LONG_PRESS)
  }
  capture(event.pointerId)
}

function startBox(event: PointerEvent, client: Point) {
  const start = toCanvas(client)
  gesture.value = {
    kind: 'box',
    id: event.pointerId,
    touch: event.pointerType === 'touch',
    start,
    current: start,
    client,
    base: event.shiftKey ? selection.value : emptySelection(),
  }
  capture(event.pointerId)
}

const beginPinch = () => createCanvasPinch(touches, local, { ...viewport.value }, clampZoom)
function startPinch() {
  clearPress()
  endGesture()
  // Both fingers report back here even when they leave the editor.
  for (const id of touches.keys()) capture(id)
  pinch = beginPinch()
}

/** Where the pointer is over the editor, for pasting under it. */
let hover: Point | null = null

function onPointerMove(event: PointerEvent) {
  if (event.pointerType === 'mouse' && root.value?.contains(event.target as Node))
    hover = { x: event.clientX, y: event.clientY }
  if (event.pointerType === 'touch' && touches.has(event.pointerId)) {
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch) {
      setViewport(pinch())
      return
    }
  }
  const g = gesture.value
  if (!g || g.id !== event.pointerId) return
  const client = { x: event.clientX, y: event.clientY }
  if (g.kind === 'pan') {
    const dx = client.x - g.start.x
    const dy = client.y - g.start.y
    if (!g.moved) {
      if (Math.hypot(dx, dy) < THRESHOLD[g.touch ? 'touch' : 'mouse']) return
      g.moved = true
      clearPress()
      panning.value = true
    }
    setViewport({ x: g.origin.x + dx, y: g.origin.y + dy, zoom: g.origin.zoom })
  } else if (g.kind === 'press') {
    g.handler.move?.(toCanvas(client), event)
  } else if (g.kind === 'box') {
    g.client = client
    updateBox(g)
    autoPan(client)
  } else if (g.kind === 'resize') {
    const p = toCanvas(client)
    const width = snapTo(Math.max(g.min.width, g.origin.width + p.x - g.start.x))
    const height = snapTo(Math.max(g.min.height, g.origin.height + p.y - g.start.y))
    transact((tr) => tr.updateNode(g.node, { width, height }), { group: g.group })
  } else if (g.kind === 'bend') {
    if (!g.started) {
      if (
        Math.hypot(client.x - g.start.x, client.y - g.start.y) <
        THRESHOLD[g.touch ? 'touch' : 'mouse']
      )
        return
      g.started = true
      capture(g.id)
    }
    const p = toCanvas(client)
    const patch = g.move({ x: p.x + g.offset.x, y: p.y + g.offset.y })
    transact((tr) => tr.updateEdge(g.edge, { data: { ...g.origin, ...patch } }), {
      group: g.group,
    })
  } else if (g.kind === 'connect') {
    g.client = client
    if (!g.started) {
      if (
        Math.hypot(client.x - g.start.x, client.y - g.start.y) <
        THRESHOLD[g.touch ? 'touch' : 'mouse']
      )
        return
      g.started = true
    }
    updateLink(g)
    autoPan(client)
  } else {
    g.client = client
    if (!g.started) {
      const { zoom } = viewport.value
      const p = toCanvas(client)
      const moved = Math.hypot(p.x - g.start.x, p.y - g.start.y) * zoom
      if (moved < THRESHOLD[g.touch ? 'touch' : 'mouse'] || g.held) return
      clearPress()
      if (props.readonly) return
      startDrag(g)
    }
    g.snap = !event.altKey
    moveDrag(g)
    autoPan(client)
  }
}

function updateBox(g: Extract<Gesture, { kind: 'box' }>) {
  g.current = toCanvas(g.client)
  const box = rectFrom(g.start, g.current)
  // A container only when the box takes it in whole, so a box drawn inside picks its nodes.
  const inside = (r: Rect) =>
    r.x >= box.x &&
    r.y >= box.y &&
    r.x + r.width <= box.x + box.width &&
    r.y + r.height <= box.y + box.height
  const hit = doc.value.nodes
    .filter((node) => {
      if (hiddenIn.value.has(node.id)) return false
      const rect = rectOf(node)
      if (isContainer(node)) return inside(rect)
      // a turned node is picked by what it covers, not by its upright box
      return intersectsTurned(box, rect, specOf(node).rotation?.(node) ?? 0)
    })
    .map((n) => n.id)
  const nodes = [...new Set([...g.base.nodes, ...hit])]
  setSelection({ nodes, edges: g.base.edges })
  gesture.value = { ...g }
}

/**
 * What moving `ids` moves: the unlocked ones and everything inside them,
 * locked or not, since a container carries its contents.
 */
function carried(ids: readonly string[]) {
  const out = new Set<string>()
  for (const id of ids) {
    if (out.has(id) || nodeById.value.get(id)?.locked) continue
    out.add(id)
    for (const inner of tree.value.descendants(id)) out.add(inner)
  }
  return out
}

function startDrag(g: Extract<Gesture, { kind: 'drag' }>) {
  g.started = true
  capture(g.id)
  g.group = `drag:${++dragCount}`
  const moving = carried(selection.value.nodes)
  for (const node of doc.value.nodes) {
    if (moving.has(node.id)) g.origins.set(node.id, { x: node.x, y: node.y })
  }
  g.others = doc.value.nodes.filter((node) => !moving.has(node.id)).map(rectOf)
  for (const edge of doc.value.edges) {
    const fromSource = g.origins.has(edge.source.node)
    if (fromSource === g.origins.has(edge.target.node)) continue
    const [mine, theirs] = fromSource ? [edge.source, edge.target] : [edge.target, edge.source]
    const a = anchorOf(mine, fromSource ? 'source' : 'target')
    const b = anchorOf(theirs, fromSource ? 'target' : 'source')
    if (a && b && level(a.side) === level(b.side))
      g.links.push({ from: a, to: b, axis: level(a.side) })
  }
  gesture.value = { ...g }
}

function moveDrag(g: Extract<Gesture, { kind: 'drag' }>) {
  if (!g.origins.size) return
  const p = toCanvas(g.client)
  const dx = p.x - g.start.x
  const dy = p.y - g.start.y
  const moved = boundsOf(
    [...g.origins].map(([id, o]) => {
      const rect = getNodeRect(id)!
      return { ...rect, x: o.x + dx, y: o.y + dy }
    }),
  )!
  const snap = g.snap
    ? snapBox(moved, props.guides ? g.others : [], {
        threshold: 6 / viewport.value.zoom,
        grid: props.grid,
        links: props.guides
          ? g.links.map((link) => ({ ...link, from: { x: link.from.x + dx, y: link.from.y + dy } }))
          : [],
      })
    : { dx: 0, dy: 0, guides: [] }
  const sx = dx + snap.dx
  const sy = dy + snap.dy
  transact(
    (tr) => {
      for (const [id, o] of g.origins) tr.moveNode(id, Math.round(o.x + sx), Math.round(o.y + sy))
    },
    { group: g.group },
  )
  guides.value = snap.guides
  dropTarget.value = containerAt(p, containerRects(new Set(g.origins.keys()))) ?? null
}

/** The container the dragged nodes will go into, or `null` for the canvas. */
const dropTarget = ref<string | null>(null)

/** After a drag: the moved nodes go into the container under the pointer, or out of theirs. */
function settleDrop(g: Extract<Gesture, { kind: 'drag' }>) {
  const target = dropTarget.value ?? undefined
  dropTarget.value = null
  const moved = tree.value.topmost(g.origins.keys())
  if (!moved.some((id) => tree.value.parentOf(id) !== target)) return
  reparent(moved, target, g.group)
}

/** Puts nodes into a container, or out on the canvas, and says so. */
function reparent(ids: readonly string[], target: string | undefined, group: string) {
  const changing = ids.filter((id) => tree.value.parentOf(id) !== target)
  if (!changing.length) return
  const left = target ? undefined : tree.value.parentOf(changing[0]!)
  transact(
    (tr) => {
      for (const id of changing) tr.updateNode(id, { parent: target })
    },
    { group },
  )
  const t = messages.value
  if (target) announce(format(t.joinedGroup, { group: nodeName(target) }))
  else if (left) announce(format(t.leftGroup, { group: nodeName(left) }))
}

let autoPanFrame = 0
/** Scrolls the canvas while a drag or a selection box nears its edge. */
function autoPan(client: Point) {
  cancelAnimationFrame(autoPanFrame)
  const el = root.value
  if (!el) return
  const p = local(client.x, client.y)
  const vx = edgeSpeed(p.x) - edgeSpeed(el.clientWidth - p.x)
  const vy = edgeSpeed(p.y) - edgeSpeed(el.clientHeight - p.y)
  if (!vx && !vy) return
  const step = () => {
    const g = gesture.value
    if (
      !g ||
      g.kind === 'pan' ||
      g.kind === 'bend' ||
      g.kind === 'press' ||
      g.kind === 'resize' ||
      ((g.kind === 'drag' || g.kind === 'connect') && !g.started)
    )
      return
    const { x, y, zoom } = viewport.value
    viewport.value = reachable({ x: x + vx, y: y + vy, zoom })
    if (g.kind === 'box') updateBox(g)
    else if (g.kind === 'connect') updateLink(g)
    else moveDrag(g)
    autoPanFrame = requestAnimationFrame(step)
  }
  autoPanFrame = requestAnimationFrame(step)
}

// Connecting ---------------------------------------------------------------------

/** The prop's rule, then each extension's, in priority order; the first refusal wins. */
const canConnect = computed(() => {
  const rules = [...(props.canConnect ? [props.canConnect] : []), ...resolved.value.rules]
  if (!rules.length) return undefined
  return (connection: FlowConnection, current: FlowDocument) => {
    for (const rule of rules) {
      const verdict = rule(connection, current)
      if (verdict !== true) return verdict
    }
    return true
  }
})

const connectOptions = () => ({
  portTypes: portTypes.value,
  acyclic: props.acyclic,
  canConnect: canConnect.value
    ? (connection: FlowConnection) => canConnect.value!(connection, toRaw(doc.value))
    : undefined,
})

const sameEnd = (a: FlowEndpoint, b: FlowEndpoint) => a.node === b.node && a.port === b.port

/** Resolves an omitted `port` to the node's matching side port when available. */
function resolveEndpoint(end: FlowEndpoint, role: 'source' | 'target'): FlowEndpoint {
  if (end.port != null) return end
  const node = nodeById.value.get(end.node)
  if (!node) return end
  const kind = role === 'source' ? 'output' : 'input'
  const side = role === 'source' ? 'right' : 'left'
  const ports = portsOf(specOf(node), node).filter((p) => p.kind === kind)
  const match = ports.find((p) => portSide(p) === side) ?? ports[0]
  return match ? { node: end.node, port: match.id } : end
}

/** Resolves an endpoint to a concrete port that currently exists with the matching direction. */
function resolvedPortEnd(
  end: FlowEndpoint,
  role: 'source' | 'target',
): Required<FlowEndpoint> | null {
  const next = resolveEndpoint(end, role)
  if (next.port == null) return null
  const spec = portSpec(next)
  if (!spec || spec.kind !== (role === 'source' ? 'output' : 'input')) return null
  return next as Required<FlowEndpoint>
}

/** Document view with omitted edge ports resolved to concrete side ports for join checks. */
function connectDoc(): FlowDocument {
  const raw = toRaw(doc.value)
  if (raw.edges.every((e) => e.source.port != null && e.target.port != null)) return raw
  return {
    ...raw,
    edges: raw.edges.map((e) => {
      const source = resolveEndpoint(e.source, 'source')
      const target = resolveEndpoint(e.target, 'target')
      return source === e.source && target === e.target ? e : { ...e, source, target }
    }),
  }
}

/** Picks up either end of an existing edge so it can be reconnected or disconnected. */
function linkFromEdge(edge: FlowEdge, moving: 'source' | 'target'): Link | null {
  const fixedRole = moving === 'target' ? 'source' : 'target'
  const rawFixed = edge[fixedRole]
  const rawMoving = edge[moving]
  const fixed = resolvedPortEnd(rawFixed, fixedRole)
  if (!fixed) return null
  const point = anchorOf(edgeEnd(rawMoving), moving)
  if (!point) return null
  const base: Omit<Link, 'valid'> = {
    fixed,
    fixedRaw: rawFixed.port == null ? rawFixed : undefined,
    moving,
    edge: edge.id,
    point,
    candidate: null,
  }
  const valid = validEnds(base)
  const resolvedMoving = resolveEndpoint(rawMoving, moving)
  const candidate =
    resolvedMoving.port != null && valid.get(resolvedMoving.node)?.has(resolvedMoving.port)
      ? (resolvedMoving as Required<FlowEndpoint>)
      : null
  return { ...base, candidate, valid }
}

/**
 * Starts an edge at a port. From an output, or an empty input, it draws a
 * new edge; from an input that has an edge, it picks that edge up.
 */
function linkFrom(at: Required<FlowEndpoint>): Link | null {
  const port = portSpec(at)
  if (!port) return null
  let link: Omit<Link, 'valid'>
  let taken: FlowEdge | undefined
  if (port.kind === 'input')
    for (const e of doc.value.edges)
      if (e.target.node === at.node && e.target.port === at.port) taken = e
  const fixed = taken && taken.source.port != null ? resolvedPortEnd(taken.source, 'source') : null
  if (taken && fixed) {
    link = {
      fixed,
      moving: 'target',
      edge: taken.id,
      point: anchorOf(at, 'target') ?? { x: 0, y: 0 },
      candidate: at,
    }
  } else {
    link = {
      fixed: at,
      moving: port.kind === 'output' ? 'target' : 'source',
      point: anchorOf(at, port.kind === 'output' ? 'source' : 'target') ?? { x: 0, y: 0 },
      candidate: null,
    }
  }
  return { ...link, valid: validEnds(link) }
}

const connectionOf = (
  link: { fixed: Required<FlowEndpoint>; moving: 'source' | 'target' },
  end: Required<FlowEndpoint>,
) =>
  (link.moving === 'target'
    ? { source: link.fixed, target: end }
    : { source: end, target: link.fixed }) as FlowConnection

function validEnds(link: Pick<Link, 'fixed' | 'moving' | 'edge'>) {
  const valid = new Map<string, Set<string>>()
  const fixedPort = portSpec(link.fixed)
  if (!fixedPort) return valid
  const fixed = link.fixed
  const normalized = connectDoc()
  const options = connectOptions()
  for (const node of doc.value.nodes) {
    const ids = new Set<string>()
    for (const port of portsOf(specOf(node), node)) {
      const connection = connectionOf(
        { fixed, moving: link.moving },
        { node: node.id, port: port.id },
      )
      const ports =
        link.moving === 'target'
          ? { source: fixedPort, target: port }
          : { source: port, target: fixedPort }
      if (canJoin(normalized, connection, ports, options, link.edge)) ids.add(port.id)
    }
    if (ids.size) valid.set(node.id, ids)
  }
  return valid
}

/** How close, in screen px, the pointer must come to a port to snap to it. */
const MAGNET = 24

/** The topmost non-container node under the pointer, if any. */
function nodeUnderLink(point: Point, client: Point): string | null {
  const scope = root.value?.getRootNode() as Document | ShadowRoot | undefined
  const under = scope?.elementFromPoint?.(client.x, client.y)
  const hit =
    under && root.value?.contains(under)
      ? under.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
      : undefined
  if (hit) {
    const node = nodeById.value.get(hit)
    if (node && !isContainer(node) && !hiddenIn.value.has(node.id)) return node.id
  }
  for (let i = doc.value.nodes.length - 1; i >= 0; i--) {
    const node = doc.value.nodes[i]!
    if (isContainer(node) || hiddenIn.value.has(node.id)) continue
    const r = rectOf(node)
    const rot = nodeRotation(node.id)
    const p = rot ? turn(point, { x: r.x + r.width / 2, y: r.y + r.height / 2 }, -rot) : point
    if (p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height) return node.id
  }
  return null
}

function updateLink(g: Extract<Gesture, { kind: 'connect' }>) {
  const link = g.link
  const point = toCanvas(g.client)
  const radius = (g.touch ? MAGNET * 1.5 : MAGNET) / viewport.value.zoom
  let best: { end: Required<FlowEndpoint>; d: number } | null = null
  const consider = (node: string, port: string, limit: number) => {
    const at = anchorOf({ node, port }, link.moving)
    if (!at) return
    const d = Math.hypot(at.x - point.x, at.y - point.y)
    if (d <= limit && (!best || d < best.d)) best = { end: { node, port }, d }
  }
  for (const [node, ports] of link.valid) for (const port of ports) consider(node, port, radius)
  const over = nodeUnderLink(point, g.client)
  // Dropping anywhere on a node picks its nearest free port.
  if (!best && over) {
    for (const port of link.valid.get(over) || []) consider(over, port, Infinity)
  }
  const candidate = (best as { end: Required<FlowEndpoint> } | null)?.end ?? null
  g.link = {
    ...link,
    point,
    candidate,
    over: candidate ? null : over,
    refused: candidate ? null : refusedAt(link, point, radius, over),
  }
  gesture.value = { ...g }
}

/** The nearest port within `radius` (or on the hovered node) that the link can't land on, and why. */
function refusedAt(link: Link, point: Point, radius: number, over: string | null) {
  const fixedPort = portSpec(link.fixed)
  if (!fixedPort) return null
  const fixed = link.fixed
  const wantedKind = link.moving === 'target' ? 'input' : 'output'
  let best: { end: Required<FlowEndpoint>; d: number; matchKind: boolean } | null = null
  const checkNode = (node: FlowNode, limit: number) => {
    for (const port of portsOf(specOf(node), node)) {
      if (link.valid.get(node.id)?.has(port.id)) continue
      const end = { node: node.id, port: port.id }
      if (end.node === fixed.node && end.port === fixed.port) continue
      const at = anchorOf(end, link.moving)
      const d = at ? Math.hypot(at.x - point.x, at.y - point.y) : Infinity
      if (d > limit) continue
      const matchKind = port.kind === wantedKind
      if (!best || (matchKind && !best.matchKind) || (matchKind === best.matchKind && d < best.d)) {
        best = { end, d, matchKind }
      }
    }
  }
  for (const node of doc.value.nodes) {
    if (hiddenIn.value.has(node.id)) continue
    checkNode(node, radius)
  }
  if (!best && over) {
    const node = nodeById.value.get(over)
    if (node && !isContainer(node) && !hiddenIn.value.has(node.id)) checkNode(node, Infinity)
  }
  if (!best) return null
  const { end } = best as { end: Required<FlowEndpoint> }
  const port = portSpec(end)!
  const ports =
    link.moving === 'target'
      ? { source: fixedPort, target: port }
      : { source: port, target: fixedPort }
  const refusal = joinRefusal(
    connectDoc(),
    connectionOf({ fixed, moving: link.moving }, end),
    ports,
    connectOptions(),
    link.edge,
  )
  return refusal && { end, refusal }
}

/** What screen readers hear when a link is refused. */
function refusalText(refusal: JoinRefusal) {
  if (refusal.reason === 'custom') return refusal.message ?? messages.value.refused.custom
  return messages.value.refused[refusal.reason]
}

/** Adds or updates the edge a link describes, replacing what it must. */
function finishLink(link: Link, event?: MouseEvent) {
  const { candidate } = link
  if (!candidate) {
    if (link.refused) {
      // Dropped on a port that can't take it: say why, and leave things as they were.
      announce(refusalText(link.refused.refusal))
    } else if (link.over) {
      // Dropped on a node with no port that can take it: never detach an existing edge.
      announce(
        link.over === link.fixed.node ? messages.value.refused.self : messages.value.noTarget,
      )
    } else if (link.edge) {
      // Dropping a picked-up edge on empty canvas removes it.
      const id = link.edge
      const tr = transact((t) => t.removeEdge(id))
      if (tr.changed) announce(format(messages.value.deleted, { count: 1 }))
    } else if (event) {
      const from = link.fixed
      emit('connectToCanvas', from, link.point, event)
      if (!event.defaultPrevented && paletteTypes.value.length) {
        quickAdd.value = {
          link,
          at: link.point,
          client: { x: event.clientX, y: event.clientY },
          types: typesTaking(from),
          touch: (event as PointerEvent).pointerType === 'touch',
        }
      }
    }
    return
  }
  const fixed = link.fixed
  const connection = connectionOf({ fixed, moving: link.moving }, candidate)
  const source = portSpec(connection.source)
  const target = portSpec(connection.target)
  const displaced =
    source && target ? displacedEdges(connectDoc(), connection, { source, target }, link.edge) : []
  if (link.edge) {
    const existing = doc.value.edges.find((e) => e.id === link.edge)
    if (!existing) return
    const originalSource = resolveEndpoint(existing.source, 'source')
    const originalTarget = resolveEndpoint(existing.target, 'target')
    if (sameEnd(originalSource, connection.source) && sameEnd(originalTarget, connection.target))
      return
    const patch: Partial<FlowEdge> = {
      ...(link.moving === 'source' ? { source: candidate } : { target: candidate }),
      ...(existing.points ? { points: undefined } : {}),
    }
    const tr = transact((t) => {
      for (const id of displaced) t.removeEdge(id)
      t.updateEdge(existing.id, patch)
    })
    const updated = tr.doc.edges.find((e) => e.id === existing.id)
    if (tr.changed && updated) {
      emit('connect', updated)
      announce(messages.value.connected)
    }
    return
  }
  const edge: FlowEdge = { id: createId('e'), source: connection.source, target: connection.target }
  const tr = transact((t) => {
    for (const id of displaced) t.removeEdge(id)
    t.addEdge(edge)
  })
  if (tr.changed) {
    emit('connect', edge)
    announce(messages.value.connected)
  }
}

/** What the canvas shows while an edge is being drawn, by mouse, touch or keyboard. */
const connecting = computed<Link | null>(() => {
  const g = gesture.value
  if (g?.kind === 'connect' && g.started) return g.link
  return keyLink.value
})

const previewEdge = computed(() => {
  // The dropped edge stays drawn while a node for its end is chosen.
  const link = connecting.value ?? quickAdd.value?.link
  if (!link) return null
  const fixedRole = link.moving === 'target' ? 'source' : 'target'
  const a = anchorOf(edgeEnd(link.fixedRaw ?? link.fixed), fixedRole)
  if (!a) return null
  const c = link.candidate && anchorOf(link.candidate, link.moving)
  const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const
  const b: EdgeAnchor = c ?? { ...link.point, side: opposite[a.side] }
  const existing = link.edge ? doc.value.edges.find((e) => e.id === link.edge) : undefined
  const moved = existing?.points ? { ...existing, points: undefined } : existing
  const spec = edgeTypeOf(moved?.type)
  const route = link.moving === 'target' ? spec.route(a, b, moved) : spec.route(b, a, moved)
  return {
    type: spec.type,
    route,
    style: moved ? edgeStyle(moved) : undefined,
    reconnecting: !!link.edge,
    detaching: !!link.edge && !link.candidate && !link.refused && !link.over,
    snapped: !!link.edge && !!link.candidate,
    end: { x: b.x, y: b.y },
  }
})
const previewPath = computed(() => previewEdge.value?.route.path ?? null)

/** How each port looks while connecting: by node, then port. */
const portStates = computed(() => {
  const link = connecting.value
  if (!link) return null
  const states = new Map<string, Map<string, PortState>>()
  const set = (end: Required<FlowEndpoint>, state: PortState) => {
    let ports = states.get(end.node)
    if (!ports) states.set(end.node, (ports = new Map()))
    ports.set(end.port, state)
  }
  for (const [node, ports] of link.valid) for (const port of ports) set({ node, port }, 'valid')
  set(link.fixed, 'active')
  if (link.candidate) set(link.candidate, 'candidate')
  if (link.refused) set(link.refused.end, 'refused')
  return states
})

// Connecting from the keyboard: C on a selected node, arrows pick the port.

const keyLink = shallowRef<
  (Link & { from: Required<FlowEndpoint>; options: Required<FlowEndpoint>[] }) | null
>(null)

/** A port's anchor; nodes not measured yet fall back to their corner. */
function place(end: FlowEndpoint, role: 'source' | 'target') {
  return anchorOf(end, role) ?? nodeById.value.get(end.node) ?? { x: 0, y: 0 }
}

/** Valid ends of a link, nearest first. */
function rankEnds(link: Link) {
  const at = place(link.fixed, link.moving === 'target' ? 'source' : 'target')
  const ends: { end: Required<FlowEndpoint>; d: number }[] = []
  for (const [node, ports] of link.valid)
    for (const port of ports) {
      const p = place({ node, port }, link.moving)
      ends.push({ end: { node, port }, d: Math.hypot(p.x - at.x, p.y - at.y) })
    }
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh list
  return ends.sort((a, b) => a.d - b.d).map((e) => e.end)
}

function describeEnd(end: Required<FlowEndpoint>) {
  const node = nodeById.value.get(end.node)
  const port = portSpec(end)
  const name = node ? labelOf(specOf(node), node, messages.value) : end.node
  return format(messages.value.connectTo, { node: name, port: port?.label ?? port?.id ?? '' })
}

/** Starts keyboard connecting from the next port of a node that has somewhere to go. */
function startKeyLink(nodeId: string, after?: Required<FlowEndpoint>) {
  const node = nodeById.value.get(nodeId)
  if (!node) return false
  // Outputs first: drawing a new edge is more common than moving one.
  const all = portsOf(specOf(node), node)
  const ports = [
    ...all.filter((p) => p.kind === 'output'),
    ...all.filter((p) => p.kind !== 'output'),
  ]
  const start = after ? ports.findIndex((p) => p.id === after.port) + 1 : 0
  for (let i = 0; i < ports.length; i++) {
    const port = ports[(start + i) % ports.length]!
    const link = linkFrom({ node: nodeId, port: port.id })
    if (!link) continue
    const options = rankEnds(link)
    if (!options.length) continue
    const candidate = link.edge ? link.candidate : options[0]!
    keyLink.value = { ...link, candidate, from: { node: nodeId, port: port.id }, options }
    if (candidate) {
      reveal(candidate.node)
      announce(describeEnd(candidate))
    }
    return true
  }
  announce(messages.value.noTarget)
  return false
}

function onKeyLink(event: KeyboardEvent) {
  const link = keyLink.value!
  const { options } = link
  const index = link.candidate
    ? options.findIndex((o) => o.node === link.candidate!.node && o.port === link.candidate!.port)
    : -1
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
    case 'ArrowLeft':
    case 'ArrowUp': {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1
      const candidate = options[(index + step + options.length) % options.length]!
      keyLink.value = { ...link, candidate }
      reveal(candidate.node)
      announce(describeEnd(candidate))
      break
    }
    case 'Tab':
      startKeyLink(link.from.node, link.from)
      break
    case 'Enter':
      keyLink.value = null
      finishLink(link)
      break
    case 'Escape':
      keyLink.value = null
      break
    default:
      return
  }
  event.preventDefault()
}

// Clipboard ------------------------------------------------------------------------

/** The selected nodes and the edges between them. */
/** `ids` and every node inside the containers among them. */
function withInside(ids: readonly string[]) {
  const out = new Set(ids)
  for (const id of ids) for (const inner of tree.value.descendants(id)) out.add(inner)
  return [...out]
}

function copySelection(): FlowDocument | null {
  const ids = new Set(withInside(selection.value.nodes))
  if (!ids.size) return null
  const raw = toRaw(doc.value)
  return {
    version: 1,
    nodes: raw.nodes.filter((node) => ids.has(node.id)),
    edges: raw.edges.filter((edge) => ids.has(edge.source.node) && ids.has(edge.target.node)),
  }
}

let pastes = 0

/** Adds a copy of `data` with new ids, at the pointer or next to the original. */
function paste(data: FlowDocument, at?: Point | null) {
  for (const transform of resolved.value.pasteTransforms) data = transform(data, context)
  const bounds = boundsOf(
    data.nodes.map((n) => ({ x: n.x, y: n.y, width: n.width ?? 0, height: n.height ?? 0 })),
  )
  if (!bounds) return
  const step = (props.grid || 8) * 3
  const shift = at
    ? { x: Math.round(at.x - bounds.x), y: Math.round(at.y - bounds.y) }
    : { x: step * ++pastes, y: step * pastes }
  const ids = new Map(data.nodes.map((n) => [n.id, createId()]))
  const containers = containerRects()
  // Shallow copies: documents are never changed in place.
  const nodes = data.nodes.map((n) => {
    const x = n.x + shift.x
    const y = n.y + shift.y
    // Stays in a copied container; otherwise goes into the one it lands in, if any.
    const copied = n.parent ? ids.get(n.parent) : undefined
    const m = metrics.get(n.id)
    const centre = {
      x: x + (m?.width ?? n.width ?? 0) / 2,
      y: y + (m?.height ?? n.height ?? 0) / 2,
    }
    return {
      ...n,
      data: n.data && { ...n.data },
      id: ids.get(n.id)!,
      x,
      y,
      locked: undefined,
      // a copy starts without the original's discussions
      comments: undefined,
      commentPins: undefined,
      parent: copied ?? containerAt(centre, containers),
    }
  })
  transact((tr) => {
    for (const node of nodes) tr.addNode(node)
    for (const edge of data.edges) {
      const source = ids.get(edge.source.node)
      const target = ids.get(edge.target.node)
      if (!source || !target) continue
      tr.addEdge({
        ...edge,
        points: edge.points?.map((p) => ({ x: p.x + shift.x, y: p.y + shift.y })),
        id: createId('e'),
        comments: undefined,
        source: { ...edge.source, node: source },
        target: { ...edge.target, node: target },
      })
    }
  })
  const copies = new Set(ids.values())
  setSelection({
    nodes: nodes.filter((n) => !n.parent || !copies.has(n.parent)).map((n) => n.id),
    edges: [],
  })
}

function duplicate() {
  const data = copySelection()
  if (!data || props.readonly) return
  pastes = 0
  paste(data)
}

function selectAll() {
  setSelection({
    nodes: doc.value.nodes.flatMap((n) => (hiddenIn.value.has(n.id) ? [] : [n.id])),
    edges: [],
  })
}

/** Copies the selection to the system clipboard, and keeps it for pasting from the menu. */
function copy() {
  const data = copySelection()
  if (!data) return false
  const text = writeClipboard(data)
  pastes = 0
  void navigator.clipboard?.writeText(text).catch(() => {})
  return true
}

function cut() {
  if (props.readonly || !copy()) return false
  deleteSelection()
  return true
}

/** Pastes from the system clipboard when the page may read it, or what was copied here. */
async function pasteFromClipboard(at?: Point) {
  if (props.readonly) return false
  let text: string | null = null
  try {
    text = (await navigator.clipboard?.readText()) ?? null
  } catch {
    // Reading the clipboard wasn't allowed: fall back to what was copied here.
  }
  const data = readClipboard(text) ?? readClipboard()
  if (!data) return false
  paste(data, at ?? null)
  return true
}

// Adding nodes ---------------------------------------------------------------------

const paletteTypes = computed(() => [...types.value.values()].filter((spec) => spec.palette))

/** A node of a type, not yet in the document. */
function draft(spec: NodeTypeSpec): FlowNode {
  return {
    id: createId(),
    type: spec.type,
    x: 0,
    y: 0,
    ...spec.size,
    data: spec.defaults?.() ?? {},
  }
}

/** The first port of a new node that can take an edge from `from`, if any. */
function takingPort(node: FlowNode, from: Required<FlowEndpoint>) {
  const fromPort = portSpec(from)
  if (!fromPort) return undefined
  const spec = specOf(node)
  const next = { ...doc.value, nodes: [...doc.value.nodes, node] }
  for (const port of portsOf(spec, node)) {
    if (port.kind === fromPort.kind) continue
    const end = { node: node.id, port: port.id }
    const connection: FlowConnection =
      fromPort.kind === 'output' ? { source: from, target: end } : { source: end, target: from }
    const ports =
      fromPort.kind === 'output'
        ? { source: fromPort, target: port }
        : { source: port, target: fromPort }
    if (!joinRefusal(next, connection, ports, connectOptions())) return port
  }
  return undefined
}

/** Palette types a new node of which could take an edge from `from`. */
function typesTaking(from: Required<FlowEndpoint>) {
  return paletteTypes.value.filter((spec) => takingPort(draft(spec), from))
}

function insertNode(type: string, options: FlowInsertOptions = {}) {
  const spec = types.value.get(type)
  if (!spec || props.readonly) return null
  const node = draft(spec)
  if (options.data) node.data = { ...node.data, ...options.data }
  if (options.size) Object.assign(node, options.size)
  let at = options.at
  let from = options.from
  let start = false
  const after = !at && !from ? soleSelected() : undefined
  if (after) {
    // After the one selected node, connected to it when a port can take an edge from it.
    const rect = getNodeRect(after.id)!
    const vertical = props.direction === 'vertical'
    const gap = TIDY_GAP[props.direction].rank
    for (const out of portsOf(specOf(after), after)) {
      const end = { node: after.id, port: out.id }
      if (out.kind === 'output' && takingPort(node, end)) {
        from = end
        break
      }
    }
    const fromAt = from && anchorOf(from, 'source')
    at = vertical
      ? { x: fromAt?.x ?? rect.x + rect.width / 2, y: rect.y + rect.height + gap }
      : { x: rect.x + rect.width + gap, y: fromAt?.y ?? rect.y + rect.height / 2 }
    start = true
  }
  // Without a point: the middle of the view.
  at ??= toCanvas(clientCenter())
  node.x = snapTo(at.x)
  node.y = snapTo(at.y)
  // Dropped inside a container: it goes in.
  const inside = containerAt(at, containerRects())
  if (inside) node.parent = inside
  const port = from ? takingPort(node, from) : undefined
  const group = `insert:${node.id}`
  transact(
    (tr) => {
      tr.addNode(node)
      if (from && port) {
        const end = { node: node.id, port: port.id }
        const fromPort = portSpec(from)!
        tr.addEdge({
          id: createId('e'),
          source: fromPort.kind === 'output' ? from : end,
          target: fromPort.kind === 'output' ? end : from,
        })
      }
    },
    { group },
  )
  pending.set(node.id, {
    at,
    port: port?.id,
    group,
    start,
    avoid: !options.at,
    focus: options.focus ?? true,
  })
  setSelection({ nodes: [node.id], edges: [] })
  announce(format(messages.value.added, { node: labelOf(spec, node, messages.value) }))
  return node.id
}

/** The node selected on its own, if any. */
function soleSelected() {
  const { nodes, edges } = selection.value
  return nodes.length === 1 && !edges.length ? nodeById.value.get(nodes[0]!) : undefined
}

/** The middle of the editor on screen. */
function clientCenter(): Point {
  const box = root.value!.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

// Menus and the toolbar ----------------------------------------------------------------

const menu = useTemplateRef<InstanceType<typeof FlowMenu>>('menu')
const menuItems = shallowRef<ContextMenuItem[]>([])

/** The extensions' items for a target, a separator between each extension's. */
function itemsFor(target: FlowMenuTarget) {
  const items: ContextMenuItem[] = []
  for (const fn of resolved.value.menus) {
    const list = fn(context, target)
    // a separator between extensions, never above the first item
    list.forEach((item, i) =>
      items.push({ ...item, divided: !!items.length && (i === 0 || !!item.divided) }),
    )
  }
  return items
}

const menuOpen = ref(false)
/** The last press while the menu was open, which closed it. */
let menuPress: { target: EventTarget | null; at: number } | null = null
// Listens on the window while mounted, in capture, so it sees the press
// before the menu closes on it: a listener added and removed as the menu
// opens and closes would be gone by then.
const onMenuPress = (event: PointerEvent) => {
  menuPress = menuOpen.value ? { target: event.target, at: Date.now() } : null
}
// The press counts only for the click it starts.
const onMenuClick = () => (menuPress = null)
/** The button that opened the menu, while it is open. */
const menuFrom = shallowRef<Element | null>(null)
/** The button that opened the menu last, open or not. */
let lastMenuFrom: Element | null = null
watch(menuOpen, (open) => {
  if (!open) menuFrom.value = null
})

function openMenu(target: FlowMenuTarget, client: Point, from?: Element) {
  return showMenu(itemsFor(target), client, from)
}

function showMenu(
  items: ContextMenuItem[],
  client: Point,
  from?: Element,
  options: { focusChecked?: boolean } = {},
) {
  // The press on the button that opened the menu closed it: leave it
  // closed. A press on another button opens that one's.
  const press = menuPress
  menuPress = null
  if (
    from &&
    from === lastMenuFrom &&
    press &&
    Date.now() - press.at < 500 &&
    press.target instanceof Node &&
    from.contains(press.target)
  ) {
    lastMenuFrom = null
    return false
  }
  if (!items.length) return false
  menuItems.value = items
  lastMenuFrom = from ?? null
  // Beside the button that opened it, so the menu never covers it, even
  // when it has to flip above.
  const rect = from?.getBoundingClientRect()
  if (rect)
    menu.value?.open(rect.left, rect.top - 2, {
      box: { width: rect.width, height: rect.height + 4 },
      focusChecked: options.focusChecked,
    })
  else menu.value?.open(client.x, client.y, { focusChecked: options.focusChecked })
  menuFrom.value = from ?? null
  return true
}

onMounted(() => {
  window.addEventListener('pointerdown', onTouchPress, true)
  window.addEventListener('pointerdown', onMenuPress, true)
  window.addEventListener('click', onMenuClick)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onTouchPress, true)
  window.removeEventListener('pointerdown', onMenuPress, true)
  window.removeEventListener('click', onMenuClick)
})

/** The toolbar's groups with something in; while read-only, only what is offered then too, such as comments. */
function offeredItems(lists: FlowToolbarItem[][], readonly: boolean) {
  return lists
    .map((list) => (readonly ? list.filter((item) => item.showWhenReadonly) : list))
    .filter((list) => list.length)
}

const toolbarItems = computed<FlowToolbarItem[][]>(() => {
  if (gesture.value || keyLink.value || quickAdd.value) return []
  const nodes = selection.value.nodes.flatMap((id) => nodeById.value.get(id) ?? [])
  if (nodes.length)
    return offeredItems(
      resolved.value.toolbars.map((fn) => fn(context, nodes)),
      props.readonly,
    )
  const ids = new Set(selection.value.edges)
  const edges = doc.value.edges.filter((edge) => ids.has(edge.id))
  if (!edges.length) return []
  return offeredItems(
    resolved.value.edgeToolbars.map((fn) => fn(context, edges)),
    props.readonly,
  )
})

/** Where the toolbar floats: above the selected nodes, in screen px within the editor. */
const toolbarAnchor = computed(() => {
  const { nodes, edges } = selection.value
  const bounds = boundsOf(
    nodes.length
      ? nodes.flatMap((id) => {
          const node = nodeById.value.get(id)
          if (!node) return []
          return nodeBounds(specOf(node), node, rectOf(node))
        })
      : edgeRoutes.value
          .filter((item) => edges.includes(item.edge.id))
          .flatMap((item) => pathPoints(item.route.path))
          .map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })),
  )
  if (!bounds) return null
  const { x, y, zoom } = viewport.value
  const screen = (rect: Rect) => ({
    left: rect.x * zoom + x,
    top: rect.y * zoom + y,
    right: (rect.x + rect.width) * zoom + x,
    bottom: (rect.y + rect.height) * zoom + y,
  })
  // Over edges, keep clear of the nodes around them: they are what the edges join.
  const reach = 64 / zoom
  const band = {
    x: bounds.x - reach * 4,
    y: bounds.y - reach,
    width: bounds.width + reach * 8,
    height: bounds.height + reach * 2,
  }
  const avoid = nodes.length
    ? undefined
    : shownNodes.value
        .filter((node) => !hiddenIn.value.has(node.id) && !isContainer(node))
        .map((node) => rectOf(node))
        .filter((rect) => intersects(rect, band))
        .map(screen)
  // clear of the comment markers on what is selected, which sit just above it
  const keys = new Set([...nodes.map((id) => `n:${id}`), ...edges.map((id) => `e:${id}`)])
  const marked = commentMarkers.value.filter((marker) => keys.has(marker.key))
  const top = Math.min(bounds.y * zoom + y, ...marked.map(markerTop))
  return {
    x: (bounds.x + bounds.width / 2) * zoom + x,
    top,
    bottom: (bounds.y + bounds.height) * zoom + y,
    avoid,
  }
})

// Dropping an edge on the canvas offers the node types that can take it.
const quickAdd = shallowRef<{
  link: Link
  at: Point
  client: Point
  types: NodeTypeSpec[]
  touch: boolean
} | null>(null)

function chooseQuickAdd(type: string | null) {
  const pendingAdd = quickAdd.value
  quickAdd.value = null
  if (!pendingAdd) return
  if (type && pendingAdd.link.fixed.port != null)
    insertNode(type, { at: pendingAdd.at, from: pendingAdd.link.fixed as Required<FlowEndpoint> })
  else root.value?.focus({ preventScroll: true })
}

// Dragging a new node in, from anywhere on the page --------------------------------

const insertDrag = shallowRef<{
  spec: NodeTypeSpec
  id: number
  touch: boolean
  start: Point
  client: Point
  started: boolean
  /** Whether letting go here adds the node. */
  over: boolean
} | null>(null)
let pickUpTimer: ReturnType<typeof setTimeout> | undefined
/** Keeps a finger that picked a node up from scrolling the page. */
let insertHold: ReturnType<typeof holdPointer> | undefined

/** Whether a point on screen is on the canvas itself, not on a panel over it. */
function onCanvasAt(client: Point) {
  const el = document.elementFromPoint(client.x, client.y)
  return !!root.value && !!el && root.value.contains(el) && !inPanels(el)
}

function startInsertDrag(type: string, event: PointerEvent) {
  const spec = types.value.get(type)
  if (!spec || props.readonly || event.button !== 0 || insertDrag.value) return false
  const client = { x: event.clientX, y: event.clientY }
  insertDrag.value = {
    spec,
    id: event.pointerId,
    touch: event.pointerType === 'touch',
    start: client,
    client,
    started: false,
    over: false,
  }
  // The source may be anywhere, so the pointer is followed on the window.
  window.addEventListener('pointermove', onInsertMove, true)
  window.addEventListener('pointerup', onInsertUp, true)
  window.addEventListener('pointercancel', onInsertUp, true)
  window.addEventListener('keydown', onInsertKey, true)
  window.addEventListener('contextmenu', onInsertMenu, true)
  insertHold = holdPointer(event)
  // A finger that slides at once scrolls the palette; one that rests picks the node up.
  if (event.pointerType === 'touch')
    pickUpTimer = setTimeout(() => {
      const d = insertDrag.value
      if (!d || d.started) return
      insertHold?.grab()
      insertDrag.value = { ...d, started: true, over: onCanvasAt(d.client) }
    }, PICK_UP)
  return true
}

// A long press would open the browser's menu for the source.
function onInsertMenu(event: Event) {
  event.preventDefault()
}

function onInsertMove(event: PointerEvent) {
  const d = insertDrag.value
  if (!d || d.id !== event.pointerId) return
  const client = { x: event.clientX, y: event.clientY }
  if (!d.started) {
    const moved = Math.hypot(client.x - d.start.x, client.y - d.start.y)
    if (moved < THRESHOLD[d.touch ? 'touch' : 'mouse']) return
    // a finger that moves before the node is picked up is scrolling
    if (d.touch) return stopInsertDrag()
  }
  insertDrag.value = { ...d, client, started: true, over: onCanvasAt(client) }
}

function onInsertUp(event: PointerEvent) {
  const d = insertDrag.value
  if (!d || d.id !== event.pointerId) return
  stopInsertDrag()
  if (!d.started) return
  swallowClick()
  const client = { x: event.clientX, y: event.clientY }
  if (event.type === 'pointerup' && onCanvasAt(client))
    insertNode(d.spec.type, { at: toCanvas(client) })
}

// Escape puts the node back.
function onInsertKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !insertDrag.value) return
  event.preventDefault()
  event.stopPropagation()
  if (insertDrag.value.started) swallowClick()
  stopInsertDrag()
}

function stopInsertDrag() {
  insertDrag.value = null
  clearTimeout(pickUpTimer)
  insertHold?.release()
  insertHold = undefined
  window.removeEventListener('contextmenu', onInsertMenu, true)
  window.removeEventListener('pointermove', onInsertMove, true)
  window.removeEventListener('pointerup', onInsertUp, true)
  window.removeEventListener('pointercancel', onInsertUp, true)
  window.removeEventListener('keydown', onInsertKey, true)
}

const stopEvent = (event: Event) => {
  event.stopPropagation()
  event.preventDefault()
}

/** The click that ends a drag isn't a click on the source: it doesn't add another node. */
function swallowClick() {
  window.addEventListener('click', stopEvent, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', stopEvent, true))
}

onBeforeUnmount(stopInsertDrag)

const ghostStyle = computed(() => {
  const d = insertDrag.value
  return d ? { transform: `translate(${d.client.x}px, ${d.client.y}px)` } : undefined
})

function onPointerUp(event: PointerEvent) {
  if (event.pointerType === 'touch') {
    const removed = touches.delete(event.pointerId)
    if (pinch) {
      if (removed) pinch = touches.size >= 2 ? beginPinch() : null
      return
    }
  }
  const g = gesture.value
  if (!g || g.id !== event.pointerId) return
  const cancelled = event.type === 'pointercancel'
  if (g.kind === 'press' && !cancelled) {
    g.done = true
    g.handler.end?.(toCanvas({ x: event.clientX, y: event.clientY }), event)
  }
  if (!cancelled) {
    if (g.kind === 'pan' && !g.moved) {
      if (!g.additive) setSelection(emptySelection())
      emit('canvasClick', toCanvas({ x: event.clientX, y: event.clientY }), event)
    } else if (g.kind === 'box' && g.touch && g.current === g.start) {
      // Holding the empty canvas and letting go without moving opens its menu.
      endGesture()
      menuFromPointer(
        { kind: 'canvas', point: g.start },
        { x: event.clientX, y: event.clientY },
        event,
      )
      return
    } else if (g.kind === 'connect') {
      if (g.started) finishLink(g.link, event)
      else if (g.node) setSelection({ nodes: [g.node], edges: [] })
    } else if (g.kind === 'drag' && g.started) settleDrop(g)
    else if (g.kind === 'drag' && !g.started && !g.held) {
      const node = nodeById.value.get(g.node)
      if (g.additive && g.wasSelected)
        setSelection({
          nodes: selection.value.nodes.filter((id) => id !== g.node),
          edges: selection.value.edges,
        })
      else if (!g.additive && g.wasSelected) setSelection({ nodes: [g.node], edges: [] })
      if (node) emit('nodeClick', node, event)
    }
  }
  endGesture()
}

function endGesture() {
  const g = gesture.value
  // the press didn't end with the pointer let go: cancelled, by Escape or a second finger
  if (g?.kind === 'press' && !g.done) {
    g.done = true
    g.handler.cancel?.()
  }
  clearPress()
  cancelAnimationFrame(autoPanFrame)
  if (g && root.value?.hasPointerCapture(g.id)) root.value.releasePointerCapture(g.id)
  if (((g?.kind === 'drag' || g?.kind === 'bend') && g.started) || g?.kind === 'resize') {
    if (customHistory) customHistory.close?.()
    else history.close()
  }
  gesture.value = null
  guides.value = []
  dropTarget.value = null
  panning.value = false
}

/** Puts dragged nodes back where they started. */
function cancelDrag() {
  const g = gesture.value
  if ((g?.kind !== 'drag' && g?.kind !== 'bend') || !g.started) return false
  const tr = new FlowTransaction(docOf()).setMeta({ history: false })
  if (g.kind === 'bend') tr.updateEdge(g.edge, { data: g.origin })
  else for (const [id, o] of g.origins) tr.moveNode(id, o.x, o.y)
  if (tr.changed) commit(tr)
  if (customHistory) customHistory.drop?.(g.group)
  else history.drop(g.group)
  syncHistory()
  endGesture()
  return true
}

function onWheel(event: WheelEvent) {
  const target = event.target as Element
  if (inPanels(target)) return
  if (quickAdd.value) chooseQuickAdd(null)
  if (event.ctrlKey || event.metaKey) {
    // Pinching a trackpad also arrives here, with small deltas.
    event.preventDefault()
    stopAnimation()
    const factor = canvasWheelFactor(event, root.value!.clientHeight)
    zoomAround(viewport.value.zoom * factor, local(event.clientX, event.clientY))
    return
  }
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.value!.clientHeight : 1
  let dx = event.deltaX * unit
  let dy = event.deltaY * unit
  if (!props.panOnScroll || scrollsInside(target, dx, dy)) return
  event.preventDefault()
  stopAnimation()
  if (event.shiftKey && !dx) {
    dx = dy
    dy = 0
  }
  const { x, y, zoom } = viewport.value
  setViewport({ x: x - dx, y: y - dy, zoom })
}

/** Whether something scrollable inside a node can take the scroll itself. */
function scrollsInside(target: Element, dx: number, dy: number) {
  let el: Element | null = target
  while (el && el !== root.value && !(el as HTMLElement).dataset?.nodeId) {
    const style = getComputedStyle(el)
    if (dy && /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight) {
      if (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight) return true
    }
    if (dx && /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth) {
      if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth) return true
    }
    el = el.parentElement
  }
  return false
}

function onDblclick(event: MouseEvent) {
  const target = event.target as Element
  if (target.closest('.dou-flow-editor__edge-end')) return
  const nodeEl = target.closest<HTMLElement>('[data-node-id]')
  const node = nodeEl && nodeById.value.get(nodeEl.dataset.nodeId!)
  if (node) emit('nodeDblclick', node, event)
  else {
    const edgeEl = target.closest<Element>('[data-edge-id]')
    if (edgeEl) editLabel(edgeEl.getAttribute('data-edge-id')!)
  }
}

function onContextmenu(event: MouseEvent) {
  const target = event.target as Element
  if (inPanels(target)) return
  // A long press: the editor handles holding itself.
  if ((event as PointerEvent).pointerType === 'touch' || Date.now() - lastTouch < 1000) {
    event.preventDefault()
    return
  }
  // Fields inside nodes keep the browser's own menu.
  if (isEditable(target)) return
  const nodeEl = target.closest<HTMLElement>('[data-node-id]')
  const edgeEl = target.closest<Element>('[data-edge-id]')
  // From the keyboard there is no pointer: open by the focused node, or the middle.
  const keyboard = event.button === -1 || (event.clientX === 0 && event.clientY === 0)
  let client = { x: event.clientX, y: event.clientY }
  if (keyboard) {
    const box = (nodeEl ?? root.value!).getBoundingClientRect()
    client = nodeEl ? { x: box.left, y: box.bottom } : clientCenter()
  }
  const point = toCanvas(client)
  if (nodeEl) {
    const node = nodeById.value.get(nodeEl.dataset.nodeId!)
    if (!node) return
    emit('nodeContextmenu', node, event)
    if (event.defaultPrevented) return
    if (!selection.value.nodes.includes(node.id)) setSelection({ nodes: [node.id], edges: [] })
    menuFromPointer({ kind: 'node', node, point }, client, event)
  } else if (edgeEl) {
    const edge = doc.value.edges.find((e) => e.id === edgeEl.getAttribute('data-edge-id'))
    if (!edge) return
    emit('edgeContextmenu', edge, event)
    if (event.defaultPrevented) return
    if (!selection.value.edges.includes(edge.id)) setSelection({ nodes: [], edges: [edge.id] })
    menuFromPointer({ kind: 'edge', edge, point }, client, event)
  } else {
    emit('canvasContextmenu', point, event)
    if (event.defaultPrevented) return
    menuFromPointer({ kind: 'canvas', point }, client, event)
  }
}

/** Opens the menu for a pointer event, keeping the browser's own when there's nothing to show. */
function menuFromPointer(target: FlowMenuTarget, client: Point, event: Event) {
  if (target.kind === 'canvas' && event.type !== 'contextmenu') {
    // A long press: the app may want it for its own menu.
    const menuEvent = new MouseEvent('contextmenu', {
      cancelable: true,
      clientX: client.x,
      clientY: client.y,
    })
    emit('canvasContextmenu', target.point, menuEvent)
    if (menuEvent.defaultPrevented) return
  }
  if (openMenu(target, client)) event.preventDefault()
}

// Keyboard ------------------------------------------------------------------------

const isEditable = (el: Element) =>
  !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')

const readingOrder = () => flowOrder(doc.value)
// A node outside the viewport can be revealed. A folded descendant cannot.
const keyboardOrder = () => readingOrder().filter((node) => !hiddenIn.value.has(node.id))

function focusNode(id: string) {
  // Drawn even while out of view, until it is revealed.
  focusedNode.value = id
  setSelection({ nodes: [id], edges: [] })
  reveal(id)
  void nextTick(() =>
    root.value
      ?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)
      ?.focus({ preventScroll: true }),
  )
}

/** Room around grouped nodes; more on top for the title. */
const GROUP_PAD = { side: 24, top: 56 }

/**
 * Puts nodes, the selected ones by default, into a new container of `type`
 * drawn around them, as one undo step; returns its id.
 */
function groupNodes(ids: string[] = selection.value.nodes, type = 'group') {
  const spec = types.value.get(type)
  if (props.readonly || !spec?.container) return null
  const top = tree.value.topmost(ids.filter((id) => !hiddenIn.value.has(id)))
  const bounds = boundsOf(top.flatMap((id) => getNodeRect(id) ?? []))
  if (!bounds) return null
  // A frame around nodes from different groups would cut across them.
  const parents = new Set(top.map((id) => tree.value.parentOf(id)))
  if (parents.size > 1) {
    announce(messages.value.groupMixed)
    return null
  }
  const group: FlowNode = {
    ...draft(spec),
    x: snapTo(bounds.x - GROUP_PAD.side),
    y: snapTo(bounds.y - GROUP_PAD.top),
    width: snapTo(bounds.width + GROUP_PAD.side * 2),
    height: snapTo(bounds.height + GROUP_PAD.top + GROUP_PAD.side),
    // Inside the container they shared, if any.
    parent: [...parents][0],
  }
  transact((tr) => {
    // Before the nodes, so it is under them in the document's order too.
    const order = tr.doc.nodes.map((n) => n.id)
    const index = Math.min(...top.map((id) => order.indexOf(id)))
    tr.addNode(group, index)
    for (const id of top) tr.updateNode(id, { parent: group.id })
  })
  setSelection({ nodes: [group.id], edges: [] })
  announce(format(messages.value.added, { node: nameOf(group) }))
  return group.id
}

/** Removes a container and keeps what was inside it, as one undo step. */
function ungroupNode(id: string) {
  const node = nodeById.value.get(id)
  if (props.readonly || !node || !isContainer(node)) return false
  const children = tree.value.children.get(id) ?? []
  const name = nameOf(node)
  transact((tr) => {
    for (const child of children) tr.updateNode(child, { parent: node.parent })
    tr.removeNode(id)
  })
  setSelection({ nodes: [...children], edges: [] })
  announce(format(messages.value.ungrouped, { group: name }))
  return true
}

/**
 * Takes nodes, the selected ones by default, out of the containers they
 * are in and puts them just below, as one undo step; returns how many moved.
 */
function leaveGroup(ids: string[] = selection.value.nodes) {
  if (props.readonly) return 0
  const byParent = new Map<string, string[]>()
  for (const id of tree.value.topmost(ids)) {
    const parent = tree.value.parentOf(id)
    if (parent && !nodeById.value.get(id)?.locked)
      byParent.set(parent, [...(byParent.get(parent) ?? []), id])
  }
  if (!byParent.size) return 0
  let count = 0
  transact((tr) => {
    for (const [parent, list] of byParent) {
      const frame = getNodeRect(parent)!
      const top = Math.min(...list.map((id) => nodeById.value.get(id)!.y))
      const dy = snapTo(frame.y + frame.height + GROUP_PAD.side - top)
      for (const id of list) {
        tr.updateNode(id, { parent: nodeById.value.get(parent)!.parent })
        for (const inner of [id, ...tree.value.descendants(id)]) {
          const node = tr.getNode(inner)!
          tr.moveNode(inner, node.x, node.y + dy)
        }
        count++
      }
    }
  })
  if (byParent.size === 1)
    announce(format(messages.value.leftGroup, { group: nodeName([...byParent.keys()][0]!) }))
  return count
}

function deleteSelection() {
  const { edges } = selection.value
  // A container goes with what is inside it.
  const nodes = withInside(selection.value.nodes)
  let count = 0
  transact((tr) => {
    for (const id of edges) {
      if (tr.getEdge(id)) {
        tr.removeEdge(id)
        count++
      }
    }
    for (const id of nodes) {
      const node = tr.getNode(id)
      if (node && !node.locked) {
        tr.removeNode(id)
        count++
      }
    }
  })
  if (count) {
    root.value?.focus({ preventScroll: true })
    announce(format(messages.value.deleted, { count }))
  }
}

function nudge(dx: number, dy: number) {
  const ids = selection.value.nodes
  const moving = carried(ids)
  transact(
    (tr) => {
      for (const id of moving) {
        const node = tr.getNode(id)
        if (node) tr.moveNode(id, node.x + dx, node.y + dy)
      }
    },
    { group: 'nudge' },
  )
  // As with a drag: nodes go into the container their middle is over, or out of theirs.
  const others = containerRects(moving)
  const settle = new Map<string | undefined, string[]>()
  for (const id of tree.value.topmost(moving)) {
    const rect = getNodeRect(id)
    if (!rect) continue
    const target = containerAt({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, others)
    settle.set(target, [...(settle.get(target) ?? []), id])
  }
  for (const [target, list] of settle) reparent(list, target, 'nudge')
  if (ids.length === 1) reveal(ids[0]!)
}

/** Resizes the selected resizable nodes from the keyboard. */
function resizeBy(dw: number, dh: number) {
  const nodes = selection.value.nodes.flatMap((id) => {
    const node = nodeById.value.get(id)
    return node && resizeOf(specOf(node), node) && !node.locked ? [node] : []
  })
  if (!nodes.length) return false
  const sizes = nodes.map((node) => {
    const min = resizeOf(specOf(node), node)!
    const rect = rectOf(node)
    return {
      node,
      width: Math.max(min.minWidth ?? 40, rect.width + dw),
      height: Math.max(min.minHeight ?? 40, rect.height + dh),
    }
  })
  transact(
    (tr) => {
      for (const { node, width, height } of sizes) tr.updateNode(node.id, { width, height })
    },
    { group: 'resize-keys' },
  )
  if (sizes.length === 1) {
    const { node, width, height } = sizes[0]!
    announce(format(messages.value.resized, { node: nameOf(node), width, height }))
  }
  return true
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as Element
  // The canvas uses reading order rather than DOM order. Return from the
  // first panel control to the same node that Tab would leave from.
  const panels = panelsLayer.value
  if (
    event.key === 'Tab' &&
    event.shiftKey &&
    panels?.contains(target) &&
    getTabbable(panels).find(
      (el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible',
    ) === target
  ) {
    const last = keyboardOrder().at(-1)
    if (last) {
      event.preventDefault()
      focusNode(last.id)
    }
    return
  }
  if (isEditable(target) || inPanels(target)) return
  // Keys typed into a node's own controls are theirs, Escape for their popups included.
  const nodeEl = target.closest('[data-node-id]')
  if (nodeEl && nodeEl !== target) return
  if (keyLink.value) return onKeyLink(event)
  // Escape lets go of a press an extension took over, or a connection drag, before other keys run
  if (
    event.key === 'Escape' &&
    (gesture.value?.kind === 'press' || gesture.value?.kind === 'connect')
  ) {
    event.preventDefault()
    event.stopPropagation()
    endGesture()
    return
  }
  for (const keymap of keymaps.value)
    for (const [hotkey, handler] of Object.entries(keymap))
      if (matchesHotkey(event, hotkey) && handler(event) !== false) {
        event.preventDefault()
        return
      }
  const mod = event.metaKey || event.ctrlKey
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  const onCanvas = target === root.value || !!(target as HTMLElement).dataset?.nodeId

  if (mod) {
    let handled = true
    if (key === 'z' && !props.readonly) {
      if (event.shiftKey) redo()
      else undo()
    } else if (key === 'y' && !props.readonly) redo()
    else if (key === 'a') selectAll()
    // Ctrl/⌘ + G is for groups here, so the next match is F3 only
    else if (key === 'f' && !event.altKey && props.searchable) openSearch()
    // Copy, cut and paste come as clipboard events; see onClipboard.
    else if (key === 'c' || key === 'x' || key === 'v') return
    else if (key === 'd' && !props.readonly) {
      if (!selection.value.nodes.length) return
      duplicate()
    } else if (key === '=' || key === '+') zoomIn()
    else if (key === '-') zoomOut()
    else if (key === '0') zoomTo(1)
    else handled = false
    if (handled) event.preventDefault()
    return
  }
  // Alt only goes with the arrow keys, for resizing.
  if (event.altKey && !key.startsWith('Arrow')) return

  switch (key) {
    case 'F3':
      if (!stepFound(event.shiftKey ? -1 : 1)) return
      break
    case 'Tab': {
      if (!onCanvas) return
      const order = keyboardOrder()
      if (!order.length) return
      const current = (target as HTMLElement).dataset?.nodeId
      const index = current ? order.findIndex((n) => n.id === current) : -1
      if (event.shiftKey) {
        if (index > 0) focusNode(order[index - 1]!.id)
        else if (index === 0) root.value!.focus({ preventScroll: true })
        else return
      } else if (index < order.length - 1) focusNode(order[index + 1]!.id)
      else {
        // Let native Tab continue into the panels after the nodes.
        end.value?.focus({ preventScroll: true })
        return
      }
      event.preventDefault()
      return
    }
    case 'Escape':
      if (cancelDrag() || closeSearch()) break
      if (!selection.value.nodes.length && !selection.value.edges.length) return
      setSelection(emptySelection())
      break
    case 'Enter':
    case 'F2': {
      const { nodes, edges } = selection.value
      if (props.readonly || nodes.length || edges.length !== 1) return
      editLabel(edges[0]!)
      break
    }
    case 'Delete':
    case 'Backspace':
      if (props.readonly) return
      deleteSelection()
      break
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1
      const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
      if (selection.value.nodes.length && !props.readonly) {
        const step = (props.grid || 1) * (event.shiftKey ? 4 : 1)
        // Alt: wider or narrower, taller or shorter, for nodes that can be resized.
        if (event.altKey) {
          if (!resizeBy(horizontal ? sign * step : 0, horizontal ? 0 : sign * step)) return
        } else nudge(horizontal ? sign * step : 0, horizontal ? 0 : sign * step)
      } else {
        const step = event.shiftKey ? 160 : 40
        const { x, y, zoom } = viewport.value
        setViewport(
          { x: horizontal ? x - sign * step : x, y: horizontal ? y : y - sign * step, zoom },
          true,
        )
      }
      break
    }
    case ' ':
      if (!onCanvas) return
      spaceHeld.value = true
      break
    case 'c':
      if (props.readonly || selection.value.nodes.length !== 1) return
      startKeyLink(selection.value.nodes[0]!)
      break
    case 'e':
      if (!cycleEdges(event.shiftKey ? -1 : 1)) return
      break
    default:
      return
  }
  event.preventDefault()
}

function onKeyup(event: KeyboardEvent) {
  if (event.key === ' ') spaceHeld.value = false
}

const end = useTemplateRef<HTMLElement>('end')

// Announcements for screen readers.
const live = ref('')
/** Set while a cancelled change is being told of, so what follows doesn't say it was made. */
let refusing = false
function announce(text: string) {
  if (refusing) return
  live.value = ''
  void nextTick(() => (live.value = text))
}
/** Why the last change didn't go ahead, shown for a moment over the editor. */
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(noticeTimer))
/** Says why a change didn't go ahead, once while the same one repeats, as in a drag. */
let lastRefusal = { text: '', at: 0 }
function refuse(text: string) {
  const at = Date.now()
  if (refusing || (text === lastRefusal.text && at - lastRefusal.at < 1000)) return
  lastRefusal = { text, at }
  announce(text)
  notice.value = text
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 3200)
  refusing = true
  void nextTick(() => (refusing = false))
}

// Find -----------------------------------------------------------------------------

const findOpen = ref(false)
const findQuery = ref<FlowSearchQuery>({ search: '', caseSensitive: false })
const findPanel = ref<InstanceType<typeof DouFindReplace>>()

/** The nodes whose names contain the text, in reading order. */
function findNodes({ search, caseSensitive }: FlowSearchQuery) {
  if (!search) return []
  const fold = (text: string) => (caseSensitive ? text : text.toLowerCase())
  const wanted = fold(search)
  return readingOrder()
    .filter((node) => fold(nameOf(node)).includes(wanted))
    .map((node) => node.id)
}

const found = computed(() => (findOpen.value ? findNodes(findQuery.value) : []))
/** The match that is the one node selected; `-1` when none is. */
const currentFound = computed(() => {
  const { nodes } = selection.value
  return nodes.length === 1 ? found.value.indexOf(nodes[0]!) : -1
})
/** The matches' boxes, in canvas coordinates, to mark them. */
const foundRects = computed(() =>
  found.value.flatMap((id) => {
    const rect = getNodeRect(id)
    return rect ? [{ id, rect, rotation: nodeRotation(id) }] : []
  }),
)

/** Place the selected result in the space left by the measured panels. */
function centerResult(id: string, passive = false) {
  const layer = panelsLayer.value
  const node = nodeById.value.get(id)
  if (!layer || !node || !layer.clientHeight || !layer.clientWidth) return
  const rect = nodeBounds(specOf(node), node, rectOf(node))
  const origin = layer.getBoundingClientRect()
  const gap = 4
  const panels = fixedPanels().flatMap((el) => {
    const r = (el === findBox.value ? el.firstElementChild : el)?.getBoundingClientRect()
    if (!r?.height || !r.width) return []
    return [
      {
        x: r.left - origin.left,
        y: r.top - origin.top,
        width: r.width,
        height: r.height,
      },
    ]
  })
  const view = {
    x: gap,
    y: gap,
    width: layer.clientWidth - gap * 2,
    height: layer.clientHeight - gap * 2,
  }
  // Check where the animation will land, not a still-visible intermediate frame.
  const { x, y, zoom } = passive && findAnimation?.id === id ? findAnimation.target : viewport.value
  if (passive) {
    // Preserve a manual pan unless the result is clipped or covered.
    const hit = {
      x: x + rect.x * zoom,
      y: y + rect.y * zoom,
      width: rect.width * zoom,
      height: rect.height * zoom,
    }
    if (
      hit.x >= 0 &&
      hit.y >= 0 &&
      hit.x + hit.width <= layer.clientWidth &&
      hit.y + hit.height <= layer.clientHeight &&
      !panels.some((panel) => intersects(hit, panel))
    )
      return
  }
  const padded = panels.map((p) => ({
    x: p.x - gap,
    y: p.y - gap,
    width: p.width + gap * 2,
    height: p.height + gap * 2,
  }))
  const room = resultRoom(view, padded, rect, zoom)
  setViewport(
    {
      x: room.x + room.width / 2 - (rect.x + rect.width / 2) * zoom,
      y: room.y + room.height / 2 - (rect.y + rect.height / 2) * zoom,
      zoom,
    },
    true,
    id,
  )
}

/** Selects a match and brings it to the middle of the available space. */
function goToFound(index: number) {
  const id = found.value[index]
  if (!id) return
  setSelection({ nodes: [id], edges: [] })
  void nextTick(() => {
    if (found.value[currentFound.value] === id) centerResult(id)
  })
  const node = nodeById.value.get(id)
  if (node) announce(nameOf(node))
}

function stepFound(step: 1 | -1) {
  const list = found.value
  if (!list.length) return false
  const i = currentFound.value
  goToFound(i >= 0 ? (i + step + list.length) % list.length : step > 0 ? 0 : list.length - 1)
  return true
}

/** Opens the panel, with a query put in. */
function openSearch(query?: Partial<FlowSearchQuery>) {
  if (!props.searchable) return false
  if (query) findQuery.value = { ...findQuery.value, ...query }
  findOpen.value = true
  void nextTick(() => findPanel.value?.focus())
  return true
}

function closeSearch() {
  if (!findOpen.value) return false
  findOpen.value = false
  root.value?.focus({ preventScroll: true })
  return true
}

// The panel sits top right, below whatever else is there, such as a toolbar or controls.
const panelsLayer = useTemplateRef<HTMLElement>('panelsLayer')
const findBox = useTemplateRef<HTMLElement>('findBox')
// The selection toolbar and comment layer move with content, not the viewport.
function fixedPanels() {
  return [...(panelsLayer.value?.children ?? [])].filter(
    (el) =>
      !el.matches('.dou-flow-toolbar, .dou-flow-editor__comments, .dou-flow-editor__comment-card'),
  )
}
const FIND_INSET = 12
const findTop = ref(FIND_INSET)
function placeFind() {
  const layer = panelsLayer.value
  const box = findBox.value
  const panel = box?.firstElementChild as HTMLElement | null | undefined
  if (!layer || !box || !panel) return
  const area = layer.getBoundingClientRect()
  const width = panel.offsetWidth
  const height = panel.offsetHeight
  const right = area.right - FIND_INSET
  const left = right - width
  const others = fixedPanels()
    .filter((el) => el !== box)
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height)
    // oxlint-disable-next-line unicorn/no-array-sort -- sorts the list built here
    .sort((a, b) => a.top - b.top)
  let top = area.top + FIND_INSET
  for (const r of others)
    if (r.left < right && r.right > left && r.top < top + height && r.bottom > top)
      top = r.bottom + 8
  findTop.value = Math.max(
    0,
    Math.min(Math.round(top - area.top), area.height - height - FIND_INSET),
  )
}

// typing a search selects the first match, as a preview
watch(
  () => [findQuery.value.search, findQuery.value.caseSensitive],
  () => {
    if (findOpen.value && found.value.length) {
      if (currentFound.value < 0) goToFound(0)
      else centerResult(found.value[currentFound.value]!)
    }
  },
)

// Lifecycle --------------------------------------------------------------------------

// Popups opened from inside nodes follow them: they reposition on scroll.
watch(viewport, () => root.value?.dispatchEvent(new Event('scroll')))

/**
 * Copy, cut and paste while the canvas or a node has focus. Going through the
 * clipboard events puts the nodes on the system clipboard without asking for
 * permission.
 */
function onClipboard(event: ClipboardEvent) {
  const active = document.activeElement
  if (!active || !root.value?.contains(active)) return
  if (active !== root.value && !(active as HTMLElement).dataset?.nodeId) return
  if (event.type === 'paste') {
    if (props.readonly) return
    const data = readClipboard(event.clipboardData?.getData('text/plain'))
    if (!data) return
    event.preventDefault()
    paste(data, hover ? toCanvas(hover) : null)
    return
  }
  const data = copySelection()
  if (!data) return
  event.preventDefault()
  event.clipboardData?.setData('text/plain', writeClipboard(data))
  pastes = 0
  if (event.type === 'cut' && !props.readonly) deleteSelection()
}

const clipboardEvents = ['copy', 'cut', 'paste'] as const

const pointerListeners = [
  ['pointermove', onPointerMove],
  ['pointerup', onPointerUp],
  ['pointercancel', onPointerUp],
] as const

/** Keeps the page from scrolling while a finger drags or pinches in the editor. */
function holdTouch(event: TouchEvent) {
  if ((gesture.value?.touch || pinch) && event.cancelable) event.preventDefault()
}

/** The editor's size on screen, for the minimap. */
const size = ref({ width: 0, height: 0 })
function repositionFind() {
  placeFind()
  void nextTick(() => {
    const id = found.value[currentFound.value]
    if (id) centerResult(id, true)
  })
}

// Fixed panels can mount or resize independently of the editor (e.g. when
// a read-only whiteboard becomes editable). Observe only while finding.
watch(
  findOpen,
  (open, _, onCleanup) => {
    const layer = panelsLayer.value
    if (!open || !layer) return
    const resize =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(repositionFind) : undefined
    let observed: Element[] | undefined
    const observePanels = () => {
      // The selection toolbar unmounts during a drag. Its return should
      // neither restart resize observation nor undo the user's pan.
      const panels = fixedPanels()
      // Reordering keyed panels can move them without changing their sizes.
      if (observed?.length === panels.length && observed.every((panel, i) => panel === panels[i]))
        return
      observed = panels
      resize?.disconnect()
      resize?.observe(layer)
      for (const panel of panels) resize?.observe(panel, { box: 'border-box' })
      repositionFind()
    }
    const children = new MutationObserver(observePanels)
    children.observe(layer, { childList: true })
    observePanels()
    onCleanup(() => {
      children.disconnect()
      resize?.disconnect()
    })
  },
  { flush: 'post' },
)
let sizeObserver: ResizeObserver | undefined

onMounted(() => {
  const el = root.value!
  size.value = { width: el.clientWidth, height: el.clientHeight }
  if (typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(() => {
      size.value = { width: el.clientWidth, height: el.clientHeight }
    })
    sizeObserver.observe(el)
  }
  root.value!.addEventListener('wheel', onWheel, { passive: false })
  for (const type of clipboardEvents) document.addEventListener(type, onClipboard)
  // On the window: a pressed element that is drawn again mid-gesture leaves the
  // document, and its pointer events no longer bubble up to the editor.
  for (const [type, fn] of pointerListeners) window.addEventListener(type, fn, true)
  window.addEventListener('touchmove', holdTouch, { passive: false })
})
onBeforeUnmount(() => {
  sizeObserver?.disconnect()
  cancelAnimationFrame(tweenFrame)
  for (const type of clipboardEvents) document.removeEventListener(type, onClipboard)
  root.value?.removeEventListener('wheel', onWheel)
  for (const [type, fn] of pointerListeners) window.removeEventListener(type, fn, true)
  window.removeEventListener('touchmove', holdTouch)
  stopInsertDrag()
  stopAnimation()
  endGesture()
})

// Selection box and guides, drawn in screen space so they stay 1px.
const marquee = computed<CSSProperties | null>(() => {
  const g = gesture.value
  if (g?.kind !== 'box') return null
  const { x, y, zoom } = viewport.value
  const box = rectFrom(g.start, g.current)
  return {
    transform: `translate(${box.x * zoom + x}px, ${box.y * zoom + y}px)`,
    width: `${box.width * zoom}px`,
    height: `${box.height * zoom}px`,
  }
})

/** A gesture that changes the document as it goes: moving nodes, resizing, bending an edge. */
const gesturing = computed(() => {
  const g = gesture.value
  if (g?.kind === 'resize') return true
  return (g?.kind === 'drag' || g?.kind === 'bend') && g.started
})

const dragging = computed(() => {
  const g = gesture.value
  return g?.kind === 'drag' && g.started ? new Set(g.origins.keys()) : null
})

// Drawing only what is in view ----------------------------------------------------

/** How far past the editor's edges nodes and edges are still drawn, in screen px. */
const DRAW_MARGIN = 200

/** The part of the canvas that is drawn: the view and a margin around it. */
const drawnArea = computed<Rect | null>(() => {
  const { width, height } = size.value
  if (!width || !height) return null
  const { x, y, zoom } = viewport.value
  return {
    x: (-x - DRAW_MARGIN) / zoom,
    y: (-y - DRAW_MARGIN) / zoom,
    width: (width + DRAW_MARGIN * 2) / zoom,
    height: (height + DRAW_MARGIN * 2) / zoom,
  }
})

/** The node holding focus, kept drawn when it scrolls away. */
const focusedNode = ref<string | null>(null)
function onFocusin(event: FocusEvent) {
  const nodeEl = (event.target as Element).closest<HTMLElement>('[data-node-id]')
  focusedNode.value = nodeEl?.dataset.nodeId ?? null
}

/**
 * Nodes in view. A node not measured yet is drawn wherever it is, so it gets
 * a size; selected and focused ones too, so dragging and keys keep working.
 */
const drawnNodes = computed(() => {
  const area = drawnArea.value
  if (!area) return shownNodes.value.filter((node) => !hiddenIn.value.has(node.id))
  const keep = selectedNodes.value
  const hidden = hiddenIn.value
  return shownNodes.value.filter((node) => {
    if (hidden.has(node.id)) return false
    const m = metrics.get(node.id)
    if (!m || keep.has(node.id) || node.id === focusedNode.value) return true
    const rect = { x: node.x, y: node.y, width: m.width, height: m.height }
    return intersects(nodeBounds(specOf(node), node, rect), area)
  })
})

/** Containers, drawn under the edges: outer ones first. */
const drawnContainers = computed(() =>
  drawnNodes.value
    .filter(isContainer)
    // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array
    .sort((a, b) => tree.value.depth(a.id) - tree.value.depth(b.id)),
)
/** The other nodes, lowest `z` first; equal ones in document order. */
const drawnOthers = computed(() => {
  const others = drawnNodes.value.filter((node) => !isContainer(node))
  if (!others.some((node) => node.z)) return others
  const index = new Map(others.map((node, i) => [node.id, i]))
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array
  return others.sort((a, b) => (a.z ?? 0) - (b.z ?? 0) || index.get(a.id)! - index.get(b.id)!)
})

/** Zoomed out this far, measured nodes are drawn as plain boxes. */
const simple = computed(() => viewport.value.zoom < props.simpleZoom)
/** Names below this zoom would be a few px tall: only the boxes are drawn. */
const TINY = 0.2

const classes = computed(() => ({
  'is-simple': simple.value,
  'is-tiny': simple.value && viewport.value.zoom < TINY,
  'is-readonly': props.readonly,
  'is-panning': panning.value,
  'is-space': spaceHeld.value,
  'is-dragging': !!dragging.value,
  'is-connecting': !!connecting.value,
  'is-refused':
    !!connecting.value &&
    (!!connecting.value.refused || (!connecting.value.candidate && !!connecting.value.over)),
  'is-bordered': props.bordered,
}))

const context: FlowEditorContext = {
  exportSVG,
  exportPNG,
  doc: currentDoc,
  selection,
  viewport,
  setViewport,
  readonly: computed(() => props.readonly),
  messages,
  minZoom: computed(() => props.minZoom),
  maxZoom: computed(() => props.maxZoom),
  transact,
  undo,
  redo,
  canUndo,
  canRedo,
  fit,
  zoomTo,
  zoomIn,
  zoomOut,
  portTypeOf,
  colorOf,
  getNodeRect,
  comment: (on, options) => comments.start(on, options?.focus ?? true),
  canComment: comments.writable,
  tidy,
  centerNode,
  announce,
  size,
  selectedNodes: computed(() => new Set(selection.value.nodes)),
  root,
  insertNode,
  paletteTypes,
  startInsertDrag,
  editLabel,
  groupNodes,
  ungroupNode,
  leaveGroup,
  tree,
  isContainer,
  nodeRotation,
  gesturing,
  previewNode,
  connectingPath: previewPath,
  openMenu,
  menuItems: itemsFor,
  showMenu,
  menuFrom,
  toCanvas,
  copy,
  cut,
  paste: pasteFromClipboard,
  duplicate,
  deleteSelection,
  selectAll,
}
provide(flowEditorKey, context)

// Extensions that hook into the editor's life: set up once mounted, again when the list changes.
let cleanups: (() => void)[] = []
let mounted = false
function teardownExtensions() {
  for (const cleanup of cleanups.splice(0)) cleanup()
  customHistory = null
}
let setUp = false
let setupTimes: number[] = []
let setupWarned = false
/** An extension made in the template is new on every render, and set up again each time. */
function warnRepeatedSetup() {
  if (process.env.NODE_ENV === 'production' || setupWarned) return
  const now = Date.now()
  setupTimes = [...setupTimes.filter((time) => now - time < 1000), now]
  if (setupTimes.length < 4) return
  setupWarned = true
  console.warn(
    '[@dou-ui/flow] the extensions keep being set up again, which also clears undo each time. Create them once in <script setup> instead of in the template.',
  )
}
function setupExtensions() {
  if (setUp) warnRepeatedSetup()
  setUp = true
  teardownExtensions()
  customHistory = resolved.value.history?.(context) ?? null
  for (const setup of resolved.value.setups) {
    const cleanup = setup(context)
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  syncHistory()
}
onMounted(() => {
  mounted = true
  setupExtensions()
})
// A list written inline is new on every render; set up again only when the hooks change.
watch(
  () => [resolved.value.history, ...resolved.value.setups],
  (hooks, before) => {
    if (mounted && (hooks.length !== before.length || hooks.some((hook, i) => hook !== before[i])))
      setupExtensions()
  },
)
onBeforeUnmount(teardownExtensions)

const keymaps = computed(() => resolved.value.keymaps.map((keymap) => keymap(context)))

const selectedNodes = computed(() => new Set(selection.value.nodes))

function updateData(id: string, patch: Record<string, unknown>) {
  transact((tr) => tr.updateData(id, patch), { group: `data:${id}` })
}

// Export -----------------------------------------------------------------------------

/** The flow drawn as SVG, with image addresses turned by `imageHref`. */
function drawing(options: FlowExportOptions, imageHref?: (src: string) => string | null) {
  const el = root.value
  if (!el) throw new Error('[@dou-ui/flow] the editor is not mounted')
  let keep: Set<string> | null = null
  let frame: Rect | undefined
  if (options.range === 'selection') {
    if (!selection.value.nodes.length)
      throw new Error('[@dou-ui/flow] nothing is selected to export')
    keep = new Set<string>()
    for (const id of selection.value.nodes) {
      keep.add(id)
      for (const inner of tree.value.descendants(id)) keep.add(inner)
    }
  } else if (options.range === 'view') {
    const { x, y, zoom } = viewport.value
    frame = {
      x: -x / zoom,
      y: -y / zoom,
      width: size.value.width / zoom,
      height: size.value.height / zoom,
    }
  }
  const hidden = hiddenIn.value
  const nodes = shownNodes.value.filter((node) => {
    if (hidden.has(node.id) || (keep && !keep.has(node.id))) return false
    if (!frame) return true
    return intersects(nodeBounds(specOf(node), node, rectOf(node)), frame)
  })
  const index = new Map(nodes.map((node, i) => [node.id, i]))
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array
  const ordered = nodes.sort((a, b) => {
    const ca = isContainer(a)
    const cb = isContainer(b)
    if (ca !== cb) return ca ? -1 : 1
    if (ca)
      return tree.value.depth(a.id) - tree.value.depth(b.id) || index.get(a.id)! - index.get(b.id)!
    return (a.z ?? 0) - (b.z ?? 0) || index.get(a.id)! - index.get(b.id)!
  })
  const tools = drawTools(el, messages.value, imageHref)
  const empty = new Map<string, PortAnchor>()
  try {
    const drawNodes: DrawNode[] = ordered.map((node) => ({
      node,
      spec: specOf(node),
      rect: rectOf(node),
      ports: metrics.get(node.id)?.ports ?? empty,
      container: isContainer(node),
      label: nameOf(node),
      port: (id) => drawPort(node, id, tools),
    }))
    const stale = staleEdges.value
    const edges: DrawEdge[] = []
    for (const item of edgeRoutes.value) {
      if (
        keep &&
        !(keep.has(edgeEnd(item.edge.source).node) && keep.has(edgeEnd(item.edge.target).node))
      )
        continue
      edges.push({
        edge: item.edge,
        type: edgeTypeOf(item.edge.type).type,
        route: item.route,
        style: item.style,
        stale: stale.has(item.edge.id),
      })
    }
    const out = drawFlow(
      {
        nodes: drawNodes,
        edges,
        padding: options.padding ?? 24,
        background: options.background ?? true,
        frame,
        layers: resolved.value.drawLayers.map(
          (fn) => (draw: FlowDrawContext) => fn(context, draw, ordered),
        ),
      },
      tools,
      el,
    )
    return { ...out, images: tools.images }
  } finally {
    tools.dispose()
  }
}

/** A port as `flow-port` shows it, at rest. */
function drawPort(node: FlowNode, id: string, tools: DrawTools) {
  const at = metrics.get(node.id)?.ports.get(id)
  const spec = portsOf(specOf(node), node).find((port) => port.id === id)
  if (!at || !spec) return ''
  const type = portTypeOf(spec)
  const ring = tools.color(colorOf(type) ?? 'var(--dou-flow-editor-port)')
  const fill = connected.value.get(node.id)?.has(id)
    ? ring
    : tools.color('var(--dou-flow-editor-node-bg)')
  const paint = `fill="${fill}" stroke="${ring}" stroke-width="1"`
  const x = Math.round(at.x * 100) / 100
  const y = Math.round(at.y * 100) / 100
  const shape = type?.shape ?? 'circle'
  if (shape === 'square')
    return `<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" rx="1.5" ${paint}/>`
  if (shape === 'triangle')
    return `<path d="M${x - 2.4} ${y - 2.8}L${x + 2.4} ${y}L${x - 2.4} ${y + 2.8}Z" ${paint} stroke-linejoin="round"/>`
  return `<circle cx="${x}" cy="${y}" r="3.5" ${paint}/>`
}

function exportSVG(options: FlowExportOptions = {}) {
  return drawing(options).svg
}

/** Image addresses this page couldn't read, not asked for again. */
const unreadable = new Set<string>()

const PNG_SOURCE = {
  scope: '@dou-ui/flow',
  hint: "export range 'view' or 'selection' a part at a time, or use exportSVG()",
}

async function exportPNG(options: FlowImageOptions = {}) {
  // a picture drawn from SVG can't load other files: images go in as data
  const { images, width: w, height: h } = drawing(options)
  // too big for a canvas: fail before reading the images
  fitPixelRatio(w, h, options.pixelRatio, PNG_SOURCE)
  const read = new Map<string, string | null>()
  await Promise.all(
    [...images].map(async (src) => {
      const data = unreadable.has(src) ? null : await readImage(src)
      if (data === null) unreadable.add(src)
      read.set(src, data)
    }),
  )
  const { svg, width, height } = drawing(options, (src) => read.get(src) ?? null)
  return svgToPNG(svg, { width, height, pixelRatio: options.pixelRatio, ...PNG_SOURCE })
}

// Comments over the canvas ------------------------------------------------------------

/** Half an edge label's height, in canvas px. */
const EDGE_LABEL_HALF = 10
/** How far above an edge's label its marker sits, in screen px; a finger's target adds 8 (style.css). */
const EDGE_MARKER_LIFT = 14
/** A marker's size, and how far apart two markers' middles keep, so a finger's 40px targets don't overlap. */
const MARKER_SIZE = 24
const MARKER_GAP = 32

/**
 * A marker's middle, in px within the editor: a node's sits off its top
 * right corner, a pin's bottom left corner is on its point (style.css).
 */
const markerCenter = (marker: FlowCommentMarker): Point =>
  marker.number !== undefined
    ? { x: marker.x + MARKER_SIZE / 2, y: marker.y - MARKER_SIZE / 2 }
    : 'node' in marker.anchor
      ? { x: marker.x + 6 + MARKER_SIZE / 2, y: marker.y - 6 - MARKER_SIZE / 2 }
      : { x: marker.x, y: marker.y }

/** A marker's key: one per node and edge, and one per pin (`thread`; a pin being started has none). */
const spotKey = (on: FlowCommentAnchor, thread?: string) =>
  'edge' in on ? `e:${on.edge}` : on.at ? `p:${thread ?? ''}` : `n:${on.node}`

/** The top of a marker with a finger's target around it, in px within the editor. */
const markerTop = (marker: FlowCommentMarker) =>
  markerCenter(marker).y - MARKER_SIZE / 2 - 8 - (marker.lifted ? 8 : 0)

/** Where a node or edge shows its comments: a collapsed container hiding it shows them instead. */
function commentSpotOf(on: FlowCommentAnchor): FlowCommentAnchor | null {
  const hidden = hiddenIn.value
  if ('node' in on) {
    if (!nodeById.value.has(on.node)) return null
    const outer = hidden.get(on.node)
    // a pin inside a collapsed container is counted on the container
    return outer ? { node: outer } : on
  }
  if (edgeRouteById.value.has(on.edge)) return on
  // not drawn: folded away inside a container
  const edge = doc.value.edges.find((e) => e.id === on.edge)
  const outer = edge && (hidden.get(edge.source.node) ?? hidden.get(edge.target.node))
  return outer ? { node: outer } : null
}

const edgeRouteById = computed(() => new Map(edgeRoutes.value.map((item) => [item.edge.id, item])))

/**
 * The markers, in canvas px: one at the top right of each node and on each
 * edge's middle with open threads. Worked out as the document changes; the
 * view only moves them, below.
 */
const commentSpots = computed(() => {
  if (!comments.enabled.value) return []
  const { nodes, edges, pins } = comments.openOn.value
  const spots = new Map<
    string,
    Omit<FlowCommentMarker, 'x' | 'y' | 'lifted'> & Point & { lift: number }
  >()
  const add = (
    on: FlowCommentAnchor,
    threads: string[],
    extra: { pending?: boolean; number?: number; thread?: string } = {},
  ) => {
    const spot = commentSpotOf(on)
    if (!spot) return
    const key = spotKey(spot, extra.thread)
    const had = spots.get(key)
    if (had) {
      for (const id of threads) if (!had.threads.includes(id)) had.threads.push(id)
      if (extra.pending) had.pending = true
      return
    }
    let at: Point
    let lift = 0
    if ('node' in spot && spot.at) {
      // the point on the node, turned with it
      const node = nodeById.value.get(spot.node)!
      const rect = rectOf(node)
      const point = { x: rect.x + spot.at.x * rect.width, y: rect.y + spot.at.y * rect.height }
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      at = turn(point, centre, nodeRotation(node.id))
    } else if ('node' in spot) {
      const node = nodeById.value.get(spot.node)!
      const box = nodeBounds(specOf(node), node, rectOf(node))
      at = { x: box.x + box.width, y: box.y }
    } else {
      const item = edgeRouteById.value.get(spot.edge)!
      // above the edge's label, if it has one, not over it
      at = item.route.label
      if (item.edge.label) {
        at = { x: at.x, y: at.y - EDGE_LABEL_HALF }
        lift = EDGE_MARKER_LIFT
      }
    }
    spots.set(key, {
      key,
      anchor: spot,
      threads: [...threads],
      shown: [],
      pending: !!extra.pending,
      number: 'node' in spot && spot.at ? (extra.number ?? spot.number ?? 0) : undefined,
      node: 'node' in spot ? nodeName(spot.node) : undefined,
      ...at,
      lift,
    })
  }
  for (const [id, threads] of nodes) add({ node: id }, threads)
  for (const pin of pins)
    add({ node: pin.node, at: pin.at }, [pin.thread], { number: pin.number, thread: pin.thread })
  for (const [id, threads] of edges) add({ edge: id }, threads)
  const starting = comments.pending.value
  if (starting) add(starting, [], { pending: true })
  // the card shows the open threads there, and a resolved one opened from outside
  const list = [...spots.values()]
  const active = comments.active.value
  const where = active ? commentAnchorOf(active) : null
  for (const spot of list) spot.shown = spot.threads
  if (active && where) {
    const spot = commentSpotOf(where)
    const key = spot && spotKey(spot, active)
    const there = key && spots.get(key)
    if (there && !there.threads.includes(active)) there.shown = [...there.threads, active]
    else if (!there) {
      add(where, [], { thread: active })
      const added = key && spots.get(key)
      if (added) {
        added.shown = [active]
        list.push(added)
      }
    }
  }
  return list
})

/**
 * The markers in px within the editor: only this follows the view as it
 * pans and zooms. An edge's marker that would sit on another one moves
 * aside, so each can be tapped.
 */
const commentMarkers = computed<FlowCommentMarker[]>(() => {
  const { x: vx, y: vy, zoom } = viewport.value
  const markers = commentSpots.value.map(({ x, y, lift, ...spot }) => ({
    ...spot,
    x: x * zoom + vx,
    y: y * zoom + vy - lift,
    lifted: lift > 0,
  }))
  const placed = markers.filter((marker) => 'node' in marker.anchor).map(markerCenter)
  for (const marker of markers) {
    if ('node' in marker.anchor) continue
    for (let tries = 0; tries < 8; tries++) {
      const other = placed.find(
        (p) => Math.abs(p.x - marker.x) < MARKER_GAP && Math.abs(p.y - marker.y) < MARKER_GAP,
      )
      if (!other) break
      marker.x = other.x + (marker.x < other.x ? -MARKER_GAP : MARKER_GAP)
    }
    placed.push(markerCenter(marker))
  }
  return markers
})

// A thread opened from outside, e.g. a list beside the editor: bring what it is about into view.
watch(
  () => props.activeComment,
  (id) => {
    const at = id && !comments.openedHere(id) ? commentAnchorOf(id) : null
    const on = at && commentSpotOf(at)
    if (!on) return
    if ('node' in on) return reveal(on.node)
    const label = edgeRouteById.value.get(on.edge)?.route.label
    if (label) revealRect({ x: label.x - 16, y: label.y - 16, width: 32, height: 32 })
  },
)

function restoreCommentFocus(on: FlowCommentAnchor | null) {
  const el =
    on && 'node' in on
      ? root.value?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(on.node)}"]`)
      : null
  ;(el ?? root.value)?.focus({ preventScroll: true })
}

defineExpose<FlowEditorExpose>({
  setViewport,
  openSearch,
  closeSearch,
  findNodes,
  exportSVG,
  exportPNG,
  transact,
  undo,
  redo,
  get canUndo() {
    return canUndo.value
  },
  get canRedo() {
    return canRedo.value
  },
  fit,
  zoomTo,
  zoomIn,
  zoomOut,
  centerNode,
  toCanvas,
  getNodeRect,
  tidy,
  get staleEdges() {
    return [...staleEdges.value]
  },
  removeStaleEdges,
  comment: (on, options) => comments.start(on, options?.focus ?? true),
  getCommentAnchors,
  insertNode,
  startInsertDrag,
  editLabel,
  groupNodes,
  ungroupNode,
  leaveGroup,
  get paletteTypes() {
    return paletteTypes.value
  },
})
</script>

<template>
  <div
    ref="root"
    class="dou-flow-editor"
    :class="classes"
    :style="background"
    role="application"
    :aria-label="ariaLabel"
    :aria-description="messages.canvas"
    tabindex="0"
    @pointerdown="onPointerDown"
    @pointerleave="hover = null"
    @dblclick="onDblclick"
    @selectstart="onSelectstart"
    @contextmenu="onContextmenu"
    @keydown="onKeydown"
    @keyup="onKeyup"
    @blur.capture="spaceHeld = false"
    @focusin="onFocusin"
  >
    <div class="dou-flow-editor__layer" :style="layerStyle">
      <component :is="layer" v-for="(layer, i) in resolved.below" :key="`below-${i}`" />
      <div
        v-for="mark in foundRects"
        :key="`found-${mark.id}`"
        class="dou-flow-editor__found"
        :class="{ 'is-current': found[currentFound] === mark.id }"
        :style="{
          translate: `${mark.rect.x}px ${mark.rect.y}px`,
          rotate: mark.rotation ? `${mark.rotation}deg` : undefined,
          width: `${mark.rect.width}px`,
          height: `${mark.rect.height}px`,
        }"
        aria-hidden="true"
      />
      <!-- Containers sit under the edges. -->
      <template v-for="node in drawnContainers" :key="node.id">
        <div
          v-if="simple && metrics.has(node.id)"
          class="dou-flow-editor__simple"
          :class="{
            'is-selected': selectedNodes.has(node.id),
            'is-drop-target': dropTarget === node.id,
          }"
          :style="{
            transform: `translate(${node.x}px, ${node.y}px)`,
            width: `${metrics.get(node.id)!.width}px`,
            height: `${metrics.get(node.id)!.height}px`,
          }"
          :data-node-id="node.id"
          role="group"
          :aria-roledescription="roleOf(node)"
          :aria-label="nameOf(node)"
          tabindex="-1"
        >
          <slot name="simple" :node="node">
            <span v-if="viewport.zoom >= TINY" class="dou-flow-editor__simple-label">{{
              labelOf(specOf(node), node, messages)
            }}</span>
          </slot>
        </div>
        <NodeView
          v-else
          :node="node"
          :spec="specOf(node)"
          :selected="selectedNodes.has(node.id)"
          :readonly="readonly"
          :dragging="!!dragging?.has(node.id)"
          :connected="connected.get(node.id) ?? none"
          :port-states="portStates ? (portStates.get(node.id) ?? noStates) : null"
          :role-description="roleOf(node)"
          :label="nameOf(node)"
          :description="describe(node)"
          :drop-target="dropTarget === node.id"
          @measure="onMeasure"
          @update="updateData"
        />
      </template>
      <svg class="dou-flow-editor__edges" aria-hidden="true">
        <g
          v-for="item in edgePaths"
          :key="item.edge.id"
          :data-edge-id="item.edge.id"
          :data-edge-type="edgeTypeOf(item.edge.type).type"
        >
          <path class="dou-flow-editor__edge-hit" :d="item.route.path" />
          <path
            class="dou-flow-editor__edge"
            :style="item.style"
            :class="{
              'is-selected': item.selected,
              'is-stale': item.stale,
              'is-animated': item.edge.animated,
            }"
            :d="item.route.path"
          />
          <path
            v-if="item.route.marks"
            class="dou-flow-editor__edge is-mark"
            :style="item.style"
            :class="{ 'is-selected': item.selected, 'is-stale': item.stale }"
            :d="item.route.marks"
          />
        </g>
        <g v-if="previewEdge" :data-edge-type="previewEdge.type">
          <path
            class="dou-flow-editor__edge is-preview"
            :class="{
              'is-detaching': previewEdge.detaching,
              'is-snapped': previewEdge.snapped,
            }"
            :style="previewEdge.snapped ? previewEdge.style : undefined"
            :d="previewEdge.route.path"
          />
          <path
            v-if="previewEdge.route.marks"
            class="dou-flow-editor__edge is-preview is-mark"
            :class="{
              'is-detaching': previewEdge.detaching,
              'is-snapped': previewEdge.snapped,
            }"
            :style="previewEdge.snapped ? previewEdge.style : undefined"
            :d="previewEdge.route.marks"
          />
        </g>
      </svg>
      <div
        v-for="item in edgeLabels"
        :key="item.edge.id"
        class="dou-flow-editor__label"
        :class="[
          bend?.edge.id === item.edge.id && `is-bend is-${bend.handle.axis}`,
          { 'is-selected': item.selected, 'is-editing': item.edge.id === editingLabel },
        ]"
        :style="{ transform: `translate(${item.route.label.x}px, ${item.route.label.y}px)` }"
        :data-edge-id="item.edge.id"
        :data-value="item.edge.id === editingLabel ? labelDraft || ' ' : undefined"
      >
        <input
          v-if="item.edge.id === editingLabel"
          v-model="labelDraft"
          class="dou-flow-editor__label-input"
          :aria-label="messages.label"
          @keydown="onLabelKeydown"
          @blur="finishLabel(true)"
        />
        <template v-else>{{ item.edge.label }}</template>
      </div>
      <div
        v-if="bend && !bend.edge.label && editingLabel !== bend.edge.id"
        class="dou-flow-editor__bend"
        :class="`is-${bend.handle.axis}`"
        :style="{
          translate: `calc(${bend.handle.at.x}px - 50%) calc(${bend.handle.at.y}px - 50%)`,
        }"
        aria-hidden="true"
      />
      <template v-for="node in drawnOthers" :key="node.id">
        <div
          v-if="simple && metrics.has(node.id)"
          class="dou-flow-editor__simple"
          :class="{
            'is-selected': selectedNodes.has(node.id),
            'is-drop-target': dropTarget === node.id,
          }"
          :style="{
            transform: `translate(${node.x}px, ${node.y}px)`,
            width: `${metrics.get(node.id)!.width}px`,
            height: `${metrics.get(node.id)!.height}px`,
          }"
          :data-node-id="node.id"
          role="group"
          :aria-roledescription="roleOf(node)"
          :aria-label="nameOf(node)"
          tabindex="-1"
        >
          <slot name="simple" :node="node">
            <span v-if="viewport.zoom >= TINY" class="dou-flow-editor__simple-label">{{
              labelOf(specOf(node), node, messages)
            }}</span>
          </slot>
        </div>
        <NodeView
          v-else
          :node="node"
          :spec="specOf(node)"
          :selected="selectedNodes.has(node.id)"
          :readonly="readonly"
          :dragging="!!dragging?.has(node.id)"
          :connected="connected.get(node.id) ?? none"
          :port-states="portStates ? (portStates.get(node.id) ?? noStates) : null"
          :role-description="roleOf(node)"
          :label="nameOf(node)"
          :description="describe(node)"
          :drop-target="dropTarget === node.id"
          @measure="onMeasure"
          @update="updateData"
        />
      </template>
      <template v-if="edgeHandles">
        <div
          v-for="item in edgeHandles.ends"
          :key="`${edgeHandles.edge.id}-${item.end}`"
          class="dou-flow-editor__edge-end"
          :class="`is-${item.end}`"
          :style="{
            translate: `calc(${item.at.x}px - 50%) calc(${item.at.y}px - 50%)`,
          }"
          :data-edge-id="edgeHandles.edge.id"
          :data-edge-end="item.end"
          data-flow-handle
          aria-hidden="true"
        />
      </template>
      <div
        v-if="previewEdge?.reconnecting && !previewEdge.snapped"
        class="dou-flow-editor__edge-end is-dragging"
        :class="{ 'is-detaching': previewEdge.detaching }"
        :style="{
          translate: `calc(${previewEdge.end.x}px - 50%) calc(${previewEdge.end.y}px - 50%)`,
        }"
        aria-hidden="true"
      />
      <component :is="layer" v-for="(layer, i) in resolved.above" :key="`above-${i}`" />
      <svg v-if="guides.length" class="dou-flow-editor__guides" aria-hidden="true">
        <line
          v-for="(guide, i) in guides"
          :key="i"
          :x1="guide.axis === 'x' ? guide.at : guide.from"
          :y1="guide.axis === 'x' ? guide.from : guide.at"
          :x2="guide.axis === 'x' ? guide.at : guide.to"
          :y2="guide.axis === 'x' ? guide.to : guide.at"
        />
      </svg>
    </div>
    <div v-if="marquee" class="dou-flow-editor__marquee" :style="marquee" />
    <span ref="end" class="dou-flow-editor__end" tabindex="-1" />
    <div ref="panelsLayer" class="dou-flow-editor__panels">
      <slot />
      <component :is="overlay" v-for="(overlay, i) in resolved.overlays" :key="i" />
      <FlowComments
        v-if="comments.enabled.value"
        :comments="comments"
        :markers="commentMarkers"
        :messages="messages"
        :restore="restoreCommentFocus"
      />
      <FlowToolbar
        v-if="toolbarItems.length && toolbarAnchor"
        :groups="toolbarItems"
        :anchor="toolbarAnchor"
        :size="size"
      />
      <div
        v-if="findOpen"
        ref="findBox"
        class="dou-flow-editor__find dou-canvas-find"
        :style="{ top: `${findTop}px` }"
      >
        <DouFindReplace
          ref="findPanel"
          :search="findQuery.search"
          :count="found.length"
          :current="currentFound"
          readonly
          @update:search="findQuery = { ...findQuery, search: $event }"
          @next="stepFound(1)"
          @previous="stepFound(-1)"
          @close="closeSearch"
        >
          <template #options>
            <DouTooltip :content="common('findReplace.caseSensitive')">
              <DouToggle
                :pressed="findQuery.caseSensitive"
                size="sm"
                :aria-label="common('findReplace.caseSensitive')"
                @update:pressed="findQuery = { ...findQuery, caseSensitive: $event }"
              >
                <LetterCaseIcon />
              </DouToggle>
            </DouTooltip>
          </template>
        </DouFindReplace>
      </div>
    </div>
    <FlowMenu ref="menu" v-model:open="menuOpen" :items="menuItems" />
    <FlowQuickAdd :state="quickAdd" @choose="chooseQuickAdd">
      <template v-if="$slots.quickAdd" #default="scope">
        <slot name="quickAdd" v-bind="scope" />
      </template>
    </FlowQuickAdd>
    <Teleport to="body">
      <div
        v-if="insertDrag?.started"
        class="dou-flow-editor__ghost"
        :class="{ 'is-outside': !insertDrag.over }"
        :style="ghostStyle"
        aria-hidden="true"
      >
        <slot name="ghost" :spec="insertDrag.spec" :over="insertDrag.over">
          <span class="dou-flow-editor__ghost-card">
            <span v-if="insertDrag.spec.palette?.icon" class="dou-flow-editor__ghost-icon">
              <component :is="insertDrag.spec.palette.icon" />
            </span>
            {{ insertDrag.spec.palette?.label ?? insertDrag.spec.type }}
          </span>
        </slot>
      </div>
    </Teleport>
    <div class="dou-flow-editor__live" aria-live="polite">{{ live }}</div>
    <div v-if="notice" class="dou-flow-editor__notice" aria-hidden="true">{{ notice }}</div>
  </div>
</template>

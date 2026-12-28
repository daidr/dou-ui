import type { MindMapLayout, MindMapNode } from './layout'

export interface MindMapMessages {
  controls: string
  search: string
  previous: string
  next: string
  zoomIn: string
  zoomOut: string
  zoomLevel: string
  zoomReset: string
  fit: string
  expand: string
  collapse: string
}

export interface MindMapToolbarOptions {
  search?: boolean
  zoom?: boolean
}

export interface MindMapProps {
  data: MindMapNode
  layout?: MindMapLayout
  collapsedKeys?: readonly string[]
  toolbar?: boolean | MindMapToolbarOptions
  messages?: Partial<MindMapMessages>
}

export interface MindMapEmits {
  'update:collapsedKeys': [keys: string[]]
  'node-click': [node: MindMapNode]
}

export interface MindMapExpose {
  readonly query: string
  readonly currentResult: number
  readonly resultCount: number
  readonly scale: number
  search(query: string): void
  nextResult(): void
  previousResult(): void
  zoomIn(): void
  zoomOut(): void
  fitView(): void
  focusNode(id: string): Promise<boolean>
}

export interface MindMapSlots {
  toolbar?(props: MindMapExpose): unknown
}

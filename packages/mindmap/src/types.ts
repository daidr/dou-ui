import type { MindMapLayout, MindMapNode } from './layout'

export interface MindMapMessages {
  search: string
  previous: string
  next: string
  zoomIn: string
  zoomOut: string
  fit: string
  expand: string
  collapse: string
}

export interface MindMapProps {
  data: MindMapNode
  layout?: MindMapLayout
  collapsedKeys?: readonly string[]
  toolbar?: boolean
  messages?: Partial<MindMapMessages>
}

export interface MindMapEmits {
  'update:collapsedKeys': [keys: string[]]
  'node-click': [node: MindMapNode]
}

export interface MindMapExpose {
  fitView(): void
  focusNode(id: string): Promise<boolean>
}

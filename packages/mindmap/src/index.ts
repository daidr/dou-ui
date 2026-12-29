import { withInstall } from 'dou-ui'
import MindMap from './mind-map.vue'

export const DouMindMap = withInstall(MindMap)
export default DouMindMap
export type { MindMapNode, MindMapLayout } from './layout'
export type {
  MindMapProps,
  MindMapEmits,
  MindMapExpose,
  MindMapMessages,
  MindMapSlots,
  MindMapToolbarOptions,
} from './types'

declare module 'vue' {
  export interface GlobalComponents {
    DouMindMap: typeof DouMindMap
  }
}

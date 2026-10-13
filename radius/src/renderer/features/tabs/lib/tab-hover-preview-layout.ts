import type { TabSlotNode } from './tab-slots'
import type { TabHoverPreviewPane } from '@shared/tab-hover-card/contracts'

/** Presentation-only projection; never changes native split order or weights. */
export function tabHoverPreviewLayout(root: TabSlotNode): Array<Pick<TabHoverPreviewPane, 'tabId' | 'rect'>> {
  const result: Array<Pick<TabHoverPreviewPane, 'tabId' | 'rect'>> = []
  const visit = (node: TabSlotNode, rect: TabHoverPreviewPane['rect']): void => {
    if (node.kind === 'leaf') { result.push({ tabId: node.tabId, rect }); return }
    const weights = node.children.map((_, index) => {
      const size = node.sizes?.[index]
      return typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 1
    })
    const maximum = Math.max(1, ...weights)
    const normalized = weights.map(size => size / maximum)
    const total = normalized.reduce((sum, size) => sum + size, 0)
    let offset = 0
    node.children.forEach((child, index) => {
      const fraction = normalized[index] / total
      visit(child, node.axis === 'horizontal'
        ? { x: rect.x + offset * rect.width, y: rect.y, width: fraction * rect.width, height: rect.height }
        : { x: rect.x, y: rect.y + offset * rect.height, width: rect.width, height: fraction * rect.height })
      offset += fraction
    })
  }
  visit(root, { x: 0, y: 0, width: 1, height: 1 })
  return result
}

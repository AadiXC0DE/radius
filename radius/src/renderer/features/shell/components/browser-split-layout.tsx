import * as React from 'react'

import type { TabSlotNode } from '@renderer/features/tabs/lib/tab-slots'
import { BrowserSplitBranch } from '@renderer/features/shell/components/browser-split-branch'
import { BrowserSplitCell } from '@renderer/features/shell/components/browser-split-cell'

interface BrowserSplitLayoutProps {
  node: TabSlotNode
}

/**
 * Recursion entry point for the split tree. Picks the leaf vs branch
 * renderer based on the node kind. All shared frame state is read
 * from `BrowserShellFrameContext` by the leaves; the recursion only
 * threads the node down.
 */
export const BrowserSplitLayout = React.memo(function BrowserSplitLayout({
  node,
}: BrowserSplitLayoutProps) {
  if (node.kind === 'leaf') {
    return <BrowserSplitCell leaf={node} />
  }
  return <BrowserSplitBranch node={node} />
})

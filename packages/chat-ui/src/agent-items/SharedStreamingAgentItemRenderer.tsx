import * as React from 'react'
import type { AgentEventItem, ExploreItem, ToolItem } from '@inspector/chat-core'
import type { RadiusRendererRegistry } from '../radius'

import { SharedInterleavedExploreView } from './SharedInterleavedExploreView'
import { SharedThinkingView } from './SharedThinkingView'

export interface SharedToolRenderOptions {
  nestedInSharedHeading?: boolean
}

export interface SharedStreamingAgentItemRendererProps {
  item: AgentEventItem
  isStreaming: boolean
  isLastItem?: boolean
  renderTool: (item: ToolItem, isStreaming: boolean, options?: SharedToolRenderOptions) => React.ReactNode
  renderExplore?: (item: ExploreItem, isStreaming: boolean) => React.ReactNode
  renderFallback?: (item: AgentEventItem, isStreaming: boolean) => React.ReactNode
  radiusRendererRegistry?: RadiusRendererRegistry
}

export function SharedStreamingAgentItemRenderer({
  item,
  isStreaming,
  isLastItem,
  renderTool,
  renderExplore,
  renderFallback,
  radiusRendererRegistry,
}: SharedStreamingAgentItemRendererProps) {
  const renderDefault = (): React.ReactNode => {
    if (item.kind === 'thinking') {
      const isActive = !item.isComplete && isStreaming
      return (
        <SharedThinkingView
          text={item.text}
          isActive={isActive}
          startedAtMs={item.startedAtMs}
          completedAtMs={item.completedAtMs}
          runId={item.runId}
          children={item.children}
          isLastItem={isLastItem}
          isGlobalStreaming={isStreaming}
          renderTool={renderTool}
          renderExplore={renderExplore}
        />
      )
    }

    if (item.kind === 'interleaved-explore') {
      return (
        <SharedInterleavedExploreView
          item={item}
          isStreaming={isStreaming}
          renderTool={renderTool}
        />
      )
    }

    return renderFallback ? <>{renderFallback(item, isStreaming)}</> : null
  }

  const extensionRendered = radiusRendererRegistry?.render(item, {
    isStreaming,
    isLastItem,
    renderDefault,
  })
  if (extensionRendered !== undefined) return <>{extensionRendered}</>

  return <>{renderDefault()}</>
}

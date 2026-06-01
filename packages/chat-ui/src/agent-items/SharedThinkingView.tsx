import * as React from 'react'
import type { ExploreItem, ThinkingChildItem, ToolItem } from '@inspector/chat-core'

import { MarkdownMessage } from '../markdown/MarkdownMessage'
import { shimmerTextStyles } from '../styles/shimmerStyles'
import type { SharedToolRenderOptions } from './SharedStreamingAgentItemRenderer'
import { thinkingMarkdownComponents } from '../markdown/thinkingMarkdownComponents'
import {
  preprocessThinkingText,
} from '../helpers/streamingTextUtils'
import { useStreamingDrain } from '../hooks/useStreamingDrain'

// Pipeline (top -> bottom):
//   text  ->  preprocessThinkingText  ->  useStreamingDrain  ->  MarkdownMessage
//   (raw)     (drop fences, etc.)         (merge + rate-equalize)  (rehype + CSS fade)

export interface SharedThinkingViewProps {
  text?: string
  isActive: boolean
  startedAtMs?: number
  completedAtMs?: number
  durationLabel?: string
  runId?: string
  children?: ThinkingChildItem[]
  isLastItem?: boolean
  isGlobalStreaming?: boolean
  renderTool: (item: ToolItem, isStreaming: boolean, options?: SharedToolRenderOptions) => React.ReactNode
  renderExplore?: (item: ExploreItem, isStreaming: boolean) => React.ReactNode
}

function ThinkingChildRenderer({
  item,
  isActive,
  toolRenderer,
  exploreRenderer,
}: {
  item: ThinkingChildItem
  isActive: boolean
  toolRenderer: (item: ToolItem, isStreaming: boolean, options?: SharedToolRenderOptions) => React.ReactNode
  exploreRenderer?: (item: ExploreItem, isStreaming: boolean) => React.ReactNode
}) {
  if (item.kind === 'tool') {
    return <>{toolRenderer(item, isActive, { nestedInSharedHeading: true })}</>
  }
  if (item.kind === 'explore' && exploreRenderer) return <>{exploreRenderer(item, isActive)}</>
  return null
}

export function SharedThinkingView({
  text,
  isActive,
  runId,
  children: childItems,
  isLastItem,
  isGlobalStreaming = false,
  renderTool,
  renderExplore,
}: SharedThinkingViewProps) {
  // `preprocessThinkingText` is monotonic on monotonically-growing input
  // (it strips known noise patterns); we apply it to the raw upstream text
  // BEFORE handing to the drain so the drain's merge sees a clean source.
  const resolvedText = preprocessThinkingText(text ?? '')
  const { displayText: renderText } = useStreamingDrain({
    text: resolvedText,
    isFinal: !isActive,
    segmentKey: runId,
  })
  const hasChildren = childItems && childItems.length > 0

  if (!resolvedText && !hasChildren) return null

  return (
    <div
      data-streaming-style-part="thinking-inline"
      className="space-y-1 text-sm leading-6 text-(--chat-message-text)"
      style={isLastItem && isGlobalStreaming ? shimmerTextStyles : undefined}
    >
      {hasChildren && childItems.map((childItem) => (
        <ThinkingChildRenderer
          key={childItem.key}
          item={childItem}
          isActive={isActive}
          toolRenderer={renderTool}
          exploreRenderer={renderExplore}
        />
      ))}
      {renderText && (
        <div
          data-streaming-style-part="thinking-markdown-wrapper"
          className="text-sm leading-6 text-(--chat-message-text)"
        >
          <div data-streaming-style-part="thinking-markdown">
            <MarkdownMessage
              text={renderText}
              variant="thinking"
              components={thinkingMarkdownComponents}
              isStreaming={isActive}
              className="text-sm leading-6"
            />
          </div>
        </div>
      )}
    </div>
  )
}

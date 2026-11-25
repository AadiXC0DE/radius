import * as React from 'react'
import type { Components } from 'react-markdown'
import { Streamdown } from 'streamdown'
import remarkGfm from 'remark-gfm'

import { cn } from '@inspector/ui'
import { normalizeCodeFences, type MarkdownMessageVariant } from './MarkdownMessage'
import { rehypeStreamingTokens } from './rehypeStreamingTokens'
import { VisualizationMarkdown } from '../visualization/VisualizationMarkdown'
import { remarkFileCitations } from './remarkFileCitations'

const remarkPlugins = [remarkGfm, remarkFileCitations]
// Pre-built plugin tuples avoid identity churn across renders.
const streamingRehypePlugins: Array<unknown> = [
  [rehypeStreamingTokens, { enabled: true }],
]
const settledRehypePlugins: Array<unknown> = []

type MemoizedMarkdownMessageProps = {
  text: string
  id: string
  visualizationSourceId?: string
  variant?: MarkdownMessageVariant
  className?: string
  components?: Partial<Components>
  isStreaming?: boolean
  containerRef?: React.RefObject<HTMLDivElement | null>
}

export const MemoizedMarkdownMessage = React.memo(
  function MemoizedMarkdownMessage({
    text,
    id,
    visualizationSourceId,
    variant = 'assistant',
    className,
    components,
    isStreaming = false,
    containerRef,
  }: MemoizedMarkdownMessageProps) {
    const normalizedText = React.useMemo(
      () => normalizeCodeFences(text),
      [text],
    )

    const mergedComponents = React.useMemo(
      () => components ?? {},
      [components],
    )

    if (!normalizedText) return null

    return (
      <div
        ref={containerRef}
        data-streaming={isStreaming ? 'streaming' : 'settled'}
        className={cn(
          // Break long unbreakable tokens (e.g. bare URLs) so they wrap
          // instead of overflowing the transcript horizontally.
          'break-words',
          variant === 'thinking'
            ? 'text-sm leading-relaxed text-(--chat-message-text)'
            : variant === 'compact'
              ? 'text-xs leading-relaxed text-neutral-800 dark:text-neutral-200'
              : 'text-sm leading-relaxed text-neutral-900 dark:text-neutral-100',
          className,
        )}
      >
        <VisualizationMarkdown text={normalizedText} sourceId={visualizationSourceId ?? id} isStreaming={isStreaming} enabled={variant === 'assistant'}>
          {markdown => <Streamdown
            mode="streaming"
            components={mergedComponents as never}
            remarkPlugins={remarkPlugins}
            rehypePlugins={(isStreaming ? streamingRehypePlugins : settledRehypePlugins) as never}
            isAnimating={isStreaming}
            parseIncompleteMarkdown={isStreaming}
            controls={false}
          >
            {markdown}
          </Streamdown>}
        </VisualizationMarkdown>
      </div>
    )
  },
)

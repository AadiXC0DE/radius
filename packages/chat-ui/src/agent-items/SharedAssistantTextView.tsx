import * as React from 'react'
import type { Components } from 'react-markdown'
import type { AgentMemoryCitation } from '@inspector/chat-core'

import { MemoizedMarkdownMessage } from '../markdown/MemoizedMarkdownMessage'
import { createAssistantMarkdownComponents } from '../markdown/assistantMarkdownComponents'
import { useStreamingDrain } from '../hooks/useStreamingDrain'
import { useSettleStreamingTokenFades } from '../hooks/useSettleStreamingTokenFades'
import { MemoryCitationsView } from './MemoryCitationsView'
import { useToolHostContext } from '../tools/ToolHostContext'
import { TranscriptPlaybackContext } from '../contexts/TranscriptPlaybackContext'

// Pipeline (top → bottom):
//   incomingText  →  useStreamingDrain (merge + rate-equalize)  →  MemoizedMarkdownMessage
//   (raw delta)      (monotonic prefix, smooth advance)              (rehype + CSS fade)

export interface SharedAssistantTextViewProps {
  text: string
  segmentId?: string
  runId?: string
  isFinal?: boolean
  memoryCitation?: AgentMemoryCitation
  components?: Partial<Components>
}

const defaultAssistantMarkdownComponents = createAssistantMarkdownComponents()

const StreamingAssistantMarkdown = React.memo(
  function StreamingAssistantMarkdown({
    text,
    segmentId,
    visualizationSourceId,
    isStreaming,
    components,
    containerRef,
  }: {
    text: string
    segmentId: string
    visualizationSourceId?: string
    isStreaming: boolean
    components: Partial<Components>
    containerRef?: React.RefObject<HTMLDivElement | null>
  }) {
    if (!text) return null

    return (
      <MemoizedMarkdownMessage
        text={text}
        id={segmentId}
        visualizationSourceId={visualizationSourceId}
        isStreaming={isStreaming}
        className="text-neutral-900 dark:text-neutral-100"
        components={components}
        containerRef={containerRef}
      />
    )
  },
  (prev, next) =>
    prev.text === next.text
    && prev.segmentId === next.segmentId
    && prev.visualizationSourceId === next.visualizationSourceId
    && prev.isStreaming === next.isStreaming
    && prev.components === next.components
    && prev.containerRef === next.containerRef,
)

/**
 * Host-agnostic assistant text renderer.
 *
 * The streaming reveal animation is declarative end-to-end: the drain hook
 * smooths the source text into a monotonic prefix; the rehype plugin wired
 * into `MemoizedMarkdownMessage` wraps each new word in a span; a CSS
 * keyframe fades each span in on first paint. This component owns no
 * streaming state — all of that lives in `useStreamingDrain`.
 */
export function SharedAssistantTextView({
  text,
  segmentId: segmentIdProp,
  runId,
  isFinal = false,
  memoryCitation,
  components,
}: SharedAssistantTextViewProps) {
  const playbackControlled = React.useContext(TranscriptPlaybackContext)?.textIsPlaybackControlled === true
  const { fileLinkFromMarkdownHref, normalizeMarkdownHref, openMarkdownFileHref } = useToolHostContext()
  const markdownComponents = React.useMemo(
    () => components ?? (
      normalizeMarkdownHref || fileLinkFromMarkdownHref || openMarkdownFileHref
        ? createAssistantMarkdownComponents({
            normalizeHref: normalizeMarkdownHref,
            fileLinkFromHref: fileLinkFromMarkdownHref,
            openFileHref: openMarkdownFileHref,
          })
        : defaultAssistantMarkdownComponents
    ),
    [components, fileLinkFromMarkdownHref, normalizeMarkdownHref, openMarkdownFileHref],
  )
  const { displayText, segmentKey, settledVersion } = useStreamingDrain({
    text: text ?? '',
    isFinal,
    segmentKey: segmentIdProp ?? runId,
  })
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  useSettleStreamingTokenFades(containerRef, settledVersion, !playbackControlled && Boolean(text) && !isFinal)

  if (!displayText) return null

  return (
    <>
      <StreamingAssistantMarkdown
        text={displayText}
        segmentId={segmentKey}
        visualizationSourceId={runId ?? segmentIdProp}
        isStreaming={!isFinal}
        components={markdownComponents}
        containerRef={containerRef}
      />
      <MemoryCitationsView citation={memoryCitation} />
    </>
  )
}

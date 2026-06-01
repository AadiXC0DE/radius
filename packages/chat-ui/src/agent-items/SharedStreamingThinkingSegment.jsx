import * as React from 'react';
import { MarkdownMessage } from '../markdown/MarkdownMessage';
import { thinkingMarkdownComponentsCompact } from '../markdown/thinkingMarkdownComponents';
import { useStreamingDrain } from '../hooks/useStreamingDrain';
/**
 * Rate-equalized thinking-segment renderer. Owns no streaming state — the
 * drain hook handles merge + reveal; the rehype plugin + CSS keyframes
 * inside `MarkdownMessage` handle the per-word fade-in.
 */
export function SharedStreamingThinkingSegment({ id, text, isStreaming, }) {
    const { displayText } = useStreamingDrain({
        text,
        isFinal: !isStreaming,
        segmentKey: id,
    });
    if (!displayText)
        return null;
    return (<div data-thinking-segment-id={id} data-streaming-style-part="thinking-segment" className="text-sm leading-6 text-(--chat-message-text)">
      <div data-streaming-style-part="thinking-segment-markdown">
        <MarkdownMessage text={displayText} variant="thinking" components={thinkingMarkdownComponentsCompact} isStreaming={isStreaming} className="text-sm leading-6"/>
      </div>
    </div>);
}

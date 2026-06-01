import * as React from 'react';
import { MarkdownMessage } from '../markdown/MarkdownMessage';
import { shimmerTextStyles } from '../styles/shimmerStyles';
import { thinkingMarkdownComponents } from '../markdown/thinkingMarkdownComponents';
import { preprocessThinkingText, } from '../helpers/streamingTextUtils';
import { useStreamingDrain } from '../hooks/useStreamingDrain';
function ThinkingChildRenderer({ item, isActive, toolRenderer, exploreRenderer, }) {
    if (item.kind === 'tool') {
        return <>{toolRenderer(item, isActive, { nestedInSharedHeading: true })}</>;
    }
    if (item.kind === 'explore' && exploreRenderer)
        return <>{exploreRenderer(item, isActive)}</>;
    return null;
}
export function SharedThinkingView({ text, isActive, runId, children: childItems, isLastItem, isGlobalStreaming = false, renderTool, renderExplore, }) {
    // `preprocessThinkingText` is monotonic on monotonically-growing input
    // (it strips known noise patterns); we apply it to the raw upstream text
    // BEFORE handing to the drain so the drain's merge sees a clean source.
    const resolvedText = preprocessThinkingText(text ?? '');
    const { displayText: renderText } = useStreamingDrain({
        text: resolvedText,
        isFinal: !isActive,
        segmentKey: runId,
    });
    const hasChildren = childItems && childItems.length > 0;
    if (!resolvedText && !hasChildren)
        return null;
    return (<div data-streaming-style-part="thinking-inline" className="space-y-1 text-sm leading-6 text-(--chat-message-text)" style={isLastItem && isGlobalStreaming ? shimmerTextStyles : undefined}>
      {hasChildren && childItems.map((childItem) => (<ThinkingChildRenderer key={childItem.key} item={childItem} isActive={isActive} toolRenderer={renderTool} exploreRenderer={renderExplore}/>))}
      {renderText && (<div data-streaming-style-part="thinking-markdown-wrapper" className="text-sm leading-6 text-(--chat-message-text)">
          <div data-streaming-style-part="thinking-markdown">
            <MarkdownMessage text={renderText} variant="thinking" components={thinkingMarkdownComponents} isStreaming={isActive} className="text-sm leading-6"/>
          </div>
        </div>)}
    </div>);
}

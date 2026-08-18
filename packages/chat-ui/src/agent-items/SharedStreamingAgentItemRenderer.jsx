import * as React from 'react';
import { SharedInterleavedExploreView } from './SharedInterleavedExploreView';
import { SharedThinkingView } from './SharedThinkingView';
export function SharedStreamingAgentItemRenderer({ item, isStreaming, isLastItem, renderTool, renderExplore, renderFallback, radiusRendererRegistry, }) {
    const renderDefault = () => {
        if (item.kind === 'thinking') {
            const isActive = !item.isComplete && isStreaming;
            return (<SharedThinkingView text={item.text} isActive={isActive} startedAtMs={item.startedAtMs} completedAtMs={item.completedAtMs} runId={item.runId} children={item.children} isLastItem={isLastItem} isGlobalStreaming={isStreaming} renderTool={renderTool} renderExplore={renderExplore}/>);
        }
        if (item.kind === 'interleaved-explore') {
            return (<SharedInterleavedExploreView item={item} isStreaming={isStreaming} renderTool={renderTool}/>);
        }
        return renderFallback ? <>{renderFallback(item, isStreaming)}</> : null;
    };
    const extensionRendered = radiusRendererRegistry?.render(item, {
        isStreaming,
        isLastItem,
        renderDefault,
    });
    if (extensionRendered !== undefined)
        return <>{extensionRendered}</>;
    return <>{renderDefault()}</>;
}

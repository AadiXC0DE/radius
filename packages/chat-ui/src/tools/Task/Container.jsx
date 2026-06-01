import * as React from 'react';
import { TaskToolPresentation } from './Presentation';
import { useToolHostContext } from '../ToolHostContext';
function extractDescription(payload) {
    if (!payload || typeof payload !== 'object')
        return 'Running task';
    const p = payload;
    const args = p.args;
    return args?.description || 'Running task';
}
export const TaskTool = ({ item, payload }) => {
    const description = extractDescription(payload);
    const { isGlobalStreaming, compactMarkdownComponents, shimmerStyle } = useToolHostContext();
    const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming;
    const wasCancelled = item.status === 'cancelled' ||
        ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming);
    const activityText = active
        ? (item.streamingContent || 'Generating...')
        : wasCancelled
            ? 'Canceled'
            : (item.streamingContent || 'Completed');
    return (<TaskToolPresentation description={description} active={active} wasCancelled={wasCancelled} activityText={activityText} contentHistory={item.contentHistory} shimmerStyle={shimmerStyle} markdownComponents={compactMarkdownComponents}/>);
};

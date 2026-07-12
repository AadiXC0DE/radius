function isRunningBackgroundTool(item) {
    if (!item.tool?.background)
        return false;
    if (item.status !== 'started' && item.status !== 'streaming')
        return false;
    // The trailing background-wait row is hold presentation, not a task.
    const args = item.payload?.args;
    if (args && typeof args === 'object' && 'backgroundWait' in args)
        return false;
    return true;
}
/**
 * Background command rows are not standalone items: the processor absorbs
 * Bash rows into explore/interleaved batches (only Agent rows escape), so the
 * walk must recurse into container items — same traversal as
 * collectFileChangeTools in ChatScrollableTranscript.
 */
function visitTools(item, onTool) {
    if (item.kind === 'tool') {
        onTool(item);
        return;
    }
    if (item.kind === 'thinking') {
        for (const child of item.children ?? [])
            visitTools(child, onTool);
        return;
    }
    if (item.kind === 'explore') {
        for (const child of item.items)
            visitTools(child, onTool);
        return;
    }
    if (item.kind === 'interleaved-explore') {
        for (const child of item.items) {
            if (child.kind === 'tool')
                visitTools(child, onTool);
        }
    }
}
/** Still-running background tasks across every run in the session. */
export function collectRunningBackgroundTasks(runs) {
    const entries = [];
    const seen = new Set();
    for (const run of runs) {
        for (const item of run.items) {
            visitTools(item, (tool) => {
                if (!isRunningBackgroundTool(tool))
                    return;
                if (seen.has(tool.callId))
                    return;
                seen.add(tool.callId);
                const args = tool.payload?.args;
                const detail = typeof args?.command === 'string' && args.command.trim()
                    ? args.command.trim()
                    : typeof args?.prompt === 'string' && args.prompt.trim() ? args.prompt.trim() : undefined;
                const taskId = typeof args?.backgroundTaskId === 'string' && args.backgroundTaskId
                    ? args.backgroundTaskId
                    : undefined;
                entries.push({
                    key: tool.key,
                    label: tool.label,
                    ...(detail ? { detail } : {}),
                    ...(taskId ? { taskId } : {}),
                    isSubagent: tool.toolName === 'Agent' || tool.toolName === 'Task',
                });
            });
        }
    }
    return entries;
}

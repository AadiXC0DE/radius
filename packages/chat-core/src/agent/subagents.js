export function subagentDisplayName(path) {
    const leaf = path.split('/').filter(Boolean).pop() || 'Subagent';
    const words = leaf.replace(/[_-]+/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}
export function codexSubagentActivity(item) {
    if (item.toolName !== 'CodexSubagentActivity')
        return null;
    const args = item.payload?.args;
    if (!args || typeof args.agentThreadId !== 'string' || !args.agentThreadId)
        return null;
    const path = typeof args.agentPath === 'string' ? args.agentPath : args.agentThreadId;
    const activity = typeof args.activity === 'string' ? args.activity : 'started';
    return {
        threadId: args.agentThreadId, agentPath: path, name: subagentDisplayName(path), activity,
        status: activity === 'completed' ? 'completed' : activity === 'interrupted' ? 'interrupted' : 'running',
        model: typeof args.resolvedModel === 'string' ? args.resolvedModel : undefined,
        reasoningEffort: typeof args.resolvedReasoningEffort === 'string' ? args.resolvedReasoningEffort : undefined,
        updatedAt: item.completedAtMs ?? item.startedAtMs ?? 0,
    };
}
/** Fold receipts across turns; a message to a finished agent does not restart it. */
export function collectCodexSubagents(runs) {
    const agents = new Map();
    const visit = (item) => {
        if (item.kind === 'thinking') {
            item.children?.forEach(visit);
            return;
        }
        if (item.kind === 'explore') {
            item.items.forEach(visit);
            return;
        }
        if (item.kind === 'interleaved-explore') {
            item.items.forEach(child => { if (child.kind === 'tool')
                visit(child); });
            return;
        }
        if (item.kind !== 'tool')
            return;
        const next = codexSubagentActivity(item);
        if (!next)
            return;
        const old = agents.get(next.threadId);
        agents.set(next.threadId, { ...old, ...next,
            status: next.activity === 'interacted' && old ? old.status : next.status,
            model: next.model ?? old?.model, reasoningEffort: next.reasoningEffort ?? old?.reasoningEffort,
        });
    };
    runs.forEach(run => run.items.forEach(visit));
    return [...agents.values()];
}

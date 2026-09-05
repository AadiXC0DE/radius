import * as React from 'react';
const MAX_SETTLED_ITEMS = 20_000;
function itemIdentity(item) {
    const nestedCallId = item.items?.find(child => child.callId)?.callId;
    return `${item.kind}:${item.segmentId ?? item.callId ?? nestedCallId ?? item.key ?? ''}`;
}
export function createAgentItemAnimationState() {
    const settledItems = new Set();
    let suspended;
    const remember = (item) => {
        if (settledItems.size < MAX_SETTLED_ITEMS)
            settledItems.add(itemIdentity(item));
    };
    const settle = (items) => {
        for (const item of items) {
            remember(item);
            if (item.items)
                settle(item.items);
        }
    };
    return {
        update(runs, nextSuspended, expandItem = item => [item]) {
            if (suspended === undefined || suspended !== nextSuspended) {
                for (const run of runs) {
                    for (const item of run.items) {
                        settle([item, ...expandItem(item)]);
                    }
                }
            }
            suspended = nextSuspended;
        },
        shouldAnimate(item) {
            return suspended === false && settledItems.size < MAX_SETTLED_ITEMS && !settledItems.has(itemIdentity(item));
        },
        remember,
    };
}
export function useAgentItemAnimationState(runs, suspended, expandItem) {
    const [state] = React.useState(createAgentItemAnimationState);
    state.update(runs, suspended, expandItem);
    return state;
}

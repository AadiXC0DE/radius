import * as React from 'react';
const STREAMING_TOKEN_ANIMATION_NAME = 'streaming-token-in';
// Streamdown commits the re-parsed block inside a React transition, so the
// spans for a settled backlog mount a frame or two after the drain state
// update that revealed them. Keep finishing fades for this long after a
// settle; genuine live deltas rarely land inside the same window and, if one
// does, it merely skips its 150 ms fade.
const SETTLE_WATCH_MS = 250;
function finishStreamingTokenFades(container) {
    if (typeof container.getAnimations !== 'function')
        return;
    for (const animation of container.getAnimations({ subtree: true })) {
        if (animation.animationName === STREAMING_TOKEN_ANIMATION_NAME) {
            animation.finish();
        }
    }
}
/**
 * When `useStreamingDrain` reveals a hidden-tab backlog in one step, every
 * word in that backlog mounts as a fresh `.streaming-token` span and would
 * run the 150 ms fade together, so a paragraph the model finished while the
 * tab was in the background still visibly re-animates on return. Jump those
 * fades straight to their end state, both for spans already in the DOM and
 * for the ones the markdown renderer commits a moment later. Tokens that
 * arrive after the watch window are new mounts and animate normally.
 */
export function useSettleStreamingTokenFades(containerRef, settledVersion, hasInitialText = false) {
    const [settleInitialText] = React.useState(hasInitialText);
    React.useLayoutEffect(() => {
        if (settledVersion === 0 && !settleInitialText)
            return undefined;
        const container = containerRef.current;
        if (!container)
            return undefined;
        finishStreamingTokenFades(container);
        if (typeof MutationObserver === 'undefined')
            return undefined;
        const observer = new MutationObserver(() => finishStreamingTokenFades(container));
        observer.observe(container, { childList: true, subtree: true });
        const timer = window.setTimeout(() => observer.disconnect(), SETTLE_WATCH_MS);
        return () => {
            window.clearTimeout(timer);
            observer.disconnect();
        };
    }, [containerRef, settledVersion, settleInitialText]);
}

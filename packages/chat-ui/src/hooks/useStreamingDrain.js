import * as React from 'react';
import { mergeStreamingText } from '../helpers/streamingTextUtils';
import { nextDisplayLen, } from '../helpers/streamingDrainController';
// Cap a single tick's `dt` so a backgrounded tab returning after seconds of
// suspension doesn't fast-forward the entire message in one frame.
const MAX_TICK_MS = 1000;
// How much of a still-streaming segment stays buffered when a hidden tab
// returns. Measured live: Claude lands ~130-char bursts every ~700 ms and the
// drain reveals up to 300 chars/s, so ~120 chars covers one inter-burst gap.
const LIVE_TAIL_CHARS_AFTER_RETURN = 120;
export function useStreamingDrain({ text, isFinal, segmentKey, opts, }) {
    const fallbackKey = React.useId();
    const resolvedKey = segmentKey ?? fallbackKey;
    // Monotonically-merged source text. Lives in a ref so we can mutate it
    // during render without triggering an extra setState — `mergeStreamingText`
    // is idempotent so React 18 strict-mode double-render is safe.
    const mergedTextRef = React.useRef(text);
    // On first mount, initialize `displayLen` to whatever the source already
    // contains. Brand-new messages render with `text=""` so this is 0 and the
    // streaming animation runs as designed. Already-complete messages (e.g.
    // history rendered after a tab remount) start at `text.length` so we DON'T
    // re-animate content the user has already seen. Mid-stream remounts skip
    // the prior history and animate only future growth.
    const displayLenRef = React.useRef(text.length);
    const [displayLen, setDisplayLen] = React.useState(text.length);
    const [settledVersion, setSettledVersion] = React.useState(0);
    const lastTickAtRef = React.useRef(null);
    const rafIdRef = React.useRef(null);
    const lastSegmentKeyRef = React.useRef(resolvedKey);
    // Segment reset: derived-state-from-props pattern (React 18). When the
    // consumer hands us a new segmentKey, drop the previous merged buffer and
    // the in-flight reveal. The `setDisplayLen(0)` during render is the
    // documented pattern for resetting state in response to a prop change —
    // React detects the same-component setState, discards this render's
    // output, and restarts with the new state, so the next paint sees a
    // freshly-zeroed displayLen against the fresh mergedTextRef.
    if (lastSegmentKeyRef.current !== resolvedKey) {
        lastSegmentKeyRef.current = resolvedKey;
        mergedTextRef.current = text;
        displayLenRef.current = 0;
        lastTickAtRef.current = null;
        if (displayLen !== 0) {
            setDisplayLen(0);
        }
    }
    else {
        const nextMerged = mergeStreamingText(mergedTextRef.current, text);
        if (nextMerged !== mergedTextRef.current) {
            mergedTextRef.current = nextMerged;
        }
    }
    const sourceLen = mergedTextRef.current.length;
    // Mirror inputs into refs so the RAF closure reads the latest values
    // without restarting on every render.
    const sourceLenRef = React.useRef(sourceLen);
    const isFinalRef = React.useRef(isFinal);
    const optsRef = React.useRef(opts);
    sourceLenRef.current = sourceLen;
    isFinalRef.current = isFinal;
    optsRef.current = opts;
    // A hidden document runs no animation frames, so text that arrives while
    // the tab is in the background piles up undrained. Replaying that backlog
    // as a typewriter when the tab returns makes paragraphs the model finished
    // long ago look like they are streaming again. Settle to the source the
    // moment the document is visible and only animate text that lands while
    // the user is actually looking.
    React.useEffect(() => {
        if (typeof document === 'undefined')
            return undefined;
        const settleAfterHidden = () => {
            if (document.visibilityState !== 'visible')
                return;
            lastTickAtRef.current = null;
            const sourceLen = sourceLenRef.current;
            // A finished segment settles completely. A segment that is still
            // streaming keeps a short tail buffered: while visible the drain always
            // runs 30-200 chars behind the source, and that buffer is what hides
            // the gaps between the model's bursts. Draining to zero here would make
            // the next gap read as a dead stop followed by a restart.
            const target = isFinalRef.current
                ? sourceLen
                : Math.max(displayLenRef.current, sourceLen - LIVE_TAIL_CHARS_AFTER_RETURN);
            if (target <= displayLenRef.current)
                return;
            displayLenRef.current = target;
            setDisplayLen(target);
            setSettledVersion((version) => version + 1);
        };
        document.addEventListener('visibilitychange', settleAfterHidden);
        return () => document.removeEventListener('visibilitychange', settleAfterHidden);
    }, []);
    React.useEffect(() => {
        if (isFinalRef.current && sourceLenRef.current <= displayLenRef.current) {
            rafIdRef.current = null;
            lastTickAtRef.current = null;
            return undefined;
        }
        const tick = (now) => {
            const lastAt = lastTickAtRef.current;
            const rawDt = lastAt == null ? 0 : now - lastAt;
            const dtMs = Math.min(rawDt, MAX_TICK_MS);
            lastTickAtRef.current = now;
            const sLen = sourceLenRef.current;
            const dLen = displayLenRef.current;
            const bufferDepth = sLen - dLen;
            const finished = bufferDepth <= 0 && isFinalRef.current;
            if (bufferDepth > 0 && dtMs > 0) {
                const { nextLen } = nextDisplayLen({
                    displayLen: dLen,
                    sourceLen: sLen,
                    isFinal: isFinalRef.current,
                    dtMs,
                    opts: optsRef.current,
                });
                if (nextLen > dLen) {
                    displayLenRef.current = nextLen;
                    setDisplayLen(nextLen);
                }
            }
            if (finished) {
                rafIdRef.current = null;
                lastTickAtRef.current = null;
                return;
            }
            rafIdRef.current = requestAnimationFrame(tick);
        };
        if (rafIdRef.current == null) {
            rafIdRef.current = requestAnimationFrame(tick);
        }
        return () => {
            if (rafIdRef.current != null) {
                cancelAnimationFrame(rafIdRef.current);
                rafIdRef.current = null;
            }
            lastTickAtRef.current = null;
        };
        // Re-arm the loop on segment change OR when the source has new bytes to
        // drain (covers the case where the loop stopped after isFinal then a
        // brand-new segment arrives).
    }, [resolvedKey, sourceLen, isFinal]);
    const merged = mergedTextRef.current;
    const displayText = merged.slice(0, Math.min(displayLen, merged.length));
    return { displayText, segmentKey: resolvedKey, settledVersion };
}

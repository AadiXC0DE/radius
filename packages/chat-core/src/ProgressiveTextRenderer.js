/**
 * ProgressiveTextRenderer - Word-rate based progressive rendering
 *
 * Implements VSCode-style progressive text rendering for smooth streaming.
 * Instead of rendering text as it arrives (which can be choppy), this
 * calculates an optimal word rate and renders text progressively.
 *
 * Key concepts from VSCode's implementation:
 * - Track `impliedWordLoadRate` based on streaming timing
 * - Render N words per tick based on calculated rate (5-2000 words/s range)
 * - Smooths out choppy streaming into fluid UI updates
 */
// ============================================================================
// Constants (matching VSCode's values)
// ============================================================================
const MIN_RATE = 30; // Minimum words per second (was 5 — too slow for bursty delivery)
const MAX_RATE = 2000; // Maximum words per second
const MIN_AFTER_COMPLETE = 400; // Minimum rate after streaming completes — fast catch-up, still animated
const DEFAULT_RATE = 150; // Default rate when no data available (was 8 — far too slow)
// ============================================================================
// Progressive Render State
// ============================================================================
/**
 * Create initial progressive render state
 */
export function createProgressiveState() {
    return {
        renderedWordCount: 0,
        lastRenderTime: 0,
        totalTime: 0,
        impliedWordLoadRate: DEFAULT_RATE,
        lastWordCount: 0,
    };
}
/**
 * Reset progressive render state (e.g., for new streaming session)
 */
export function resetProgressiveState(_state) {
    return createProgressiveState();
}
// ============================================================================
// Word Rate Calculation
// ============================================================================
/**
 * Calculate the progressive render rate based on current state
 * Matches VSCode's getProgressiveRenderRate logic
 */
export function getProgressiveRenderRate(state, isComplete) {
    const rate = state.impliedWordLoadRate;
    if (isComplete) {
        // After completion, use higher minimum rate for faster catch-up
        if (typeof rate === 'number') {
            return clamp(rate, MIN_AFTER_COMPLETE, MAX_RATE);
        }
        return MIN_AFTER_COMPLETE;
    }
    // During streaming, use the calculated rate
    if (typeof rate === 'number') {
        return clamp(rate, MIN_RATE, MAX_RATE);
    }
    return DEFAULT_RATE;
}
function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}
// ============================================================================
// Progressive Text Rendering
// ============================================================================
/**
 * Get the next chunk of text to render progressively
 *
 * @param fullText - The complete text available
 * @param state - Current progressive render state
 * @param isComplete - Whether streaming is complete
 * @returns Object with text to render, availability flag, and updated state
 */
export function getProgressiveText(fullText, state, isComplete) {
    const words = splitWords(fullText);
    const totalWordCount = words.length;
    // If no words or state indicates we've caught up, return full text
    if (totalWordCount === 0) {
        return {
            text: '',
            moreAvailable: false,
            wordCount: 0,
            state,
        };
    }
    // Calculate how many words to render this tick
    const now = Date.now();
    const rate = getProgressiveRenderRate(state, isComplete);
    const data = calculateWordsToRender(state, totalWordCount, rate, now);
    // Get the text chunk
    const wordsToShow = words.slice(0, data.numWordsToRender);
    const text = joinWords(wordsToShow);
    const renderedWordCount = wordsToShow.length;
    const moreAvailable = renderedWordCount < totalWordCount;
    // Update state
    const newState = updateProgressiveState(state, totalWordCount, renderedWordCount, now);
    return {
        text,
        moreAvailable,
        wordCount: renderedWordCount,
        state: newState,
    };
}
/**
 * Calculate how many words to render based on elapsed time and rate
 */
function calculateWordsToRender(state, totalWordCount, rate, now) {
    // If first render, show at least 1 word
    if (state.lastRenderTime === 0) {
        return { numWordsToRender: 1, rate };
    }
    // Calculate words to render based on elapsed time
    const elapsedMs = now - state.lastRenderTime;
    const elapsedSec = elapsedMs / 1000;
    const additionalWords = Math.floor(elapsedSec * rate);
    const numWordsToRender = Math.min(state.renderedWordCount + additionalWords, totalWordCount);
    return { numWordsToRender, rate };
}
/**
 * Update progressive state after a render tick
 */
function updateProgressiveState(state, totalWordCount, renderedWordCount, now) {
    // If no change in word count, don't update timing
    if (renderedWordCount === state.renderedWordCount) {
        return {
            ...state,
            lastWordCount: totalWordCount,
        };
    }
    // Calculate timing
    const timeDiff = state.lastRenderTime > 0
        ? Math.min(now - state.lastRenderTime, 500) // Cap at 500ms to avoid huge jumps
        : 0;
    const newTotalTime = state.lastRenderTime === 0 ? 250 : state.totalTime + timeDiff;
    // Calculate implied word load rate
    const impliedWordLoadRate = newTotalTime > 0 ? (totalWordCount / newTotalTime) * 1000 : DEFAULT_RATE;
    return {
        renderedWordCount,
        lastRenderTime: now,
        totalTime: newTotalTime,
        impliedWordLoadRate,
        lastWordCount: totalWordCount,
    };
}
// ============================================================================
// Word Utilities
// ============================================================================
/**
 * Split text into words while preserving whitespace structure
 */
function splitWords(text) {
    if (!text)
        return [];
    // Split on whitespace but keep empty strings for multiple spaces
    return text.split(/(\s+)/).filter(Boolean);
}
/**
 * Join words back into text
 */
function joinWords(words) {
    return words.join('');
}
/**
 * Count words in text (for rate calculations)
 */
export function countWords(text) {
    if (!text)
        return 0;
    return text.split(/\s+/).filter(Boolean).length;
}
// ============================================================================
// React Integration Helpers
// ============================================================================
/**
 * Create a progressive text renderer instance for use in components
 */
export function createProgressiveRenderer() {
    let state = createProgressiveState();
    let intervalId = null;
    let onUpdate = null;
    return {
        /**
         * Start progressive rendering of text
         */
        start(getText, getIsComplete, callback, tickMs = 50) {
            this.stop();
            onUpdate = callback;
            state = createProgressiveState();
            const tick = () => {
                const fullText = getText();
                const isComplete = getIsComplete();
                const result = getProgressiveText(fullText, state, isComplete);
                state = result.state;
                if (onUpdate) {
                    onUpdate(result.text, !result.moreAvailable && isComplete);
                }
                // Stop if fully rendered and complete
                if (!result.moreAvailable && isComplete) {
                    this.stop();
                }
            };
            // Run first tick immediately
            tick();
            // Schedule subsequent ticks
            intervalId = setInterval(tick, tickMs);
        },
        /**
         * Stop progressive rendering
         */
        stop() {
            if (intervalId !== null) {
                clearInterval(intervalId);
                intervalId = null;
            }
            onUpdate = null;
        },
        /**
         * Get current state
         */
        getState() {
            return { ...state };
        },
        /**
         * Reset state
         */
        reset() {
            state = createProgressiveState();
        },
    };
}

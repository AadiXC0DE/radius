export function isReplayDebugEnabled() {
    return typeof window !== 'undefined' && window.__BROWSER_SHELL_REPLAY_DEBUG_ENABLED__ === true;
}
